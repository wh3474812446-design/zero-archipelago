// 一局游戏的内存运行时：回合主循环、玩家调用、旁白/复盘、存档与 SSE 推送。
import { Rng } from '../shared/rng.ts';
import {
  SEAT_IDS,
  type GameState,
  type NormalizedIntent,
  type Rejection,
  type SeatId,
  type ServerMsg,
  type WorldMap,
} from '../shared/types.ts';
import type { GameConfig } from './config.ts';
import { createGame, playerLabelOf } from './engine/setup.ts';
import { buildSeatView, type SeatView } from './engine/views.ts';
import { normalizeIntent } from './engine/validate.ts';
import { deliverDueLetters, settleTurn } from './engine/settle.ts';
import { makeIslandIndex, type Ctx } from './engine/state.ts';
import { narrate } from './narrator/index.ts';
import type { NarrateResult } from './narrator/index.ts';
import { initReview, runReview } from './review/index.ts';
import { buildPrompt, parseJsonObject } from './players/prompt.ts';
import { simAnswer } from './players/sim.ts';
import { callProvider } from './players/index.ts';
import type { Storage, TurnLog } from './storage.ts';

/** 新开一局或关闭时，正在跑的旧调用会收到这个错误。对外不显示。 */
class StaleGeneration extends Error {}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

interface CollectedSeat {
  seat: SeatId;
  system: string;
  prompt: string;
  raw: string;
  thinking: string;
  attempts: number;
  intent?: NormalizedIntent;
  rejected: Rejection[];
  error?: string;
  ms: number;
}

export class Game {
  map: WorldMap;
  state: GameState;

  private busy = false;
  private generation = 0;
  private timer: NodeJS.Timeout | null = null;
  private turnAbort: AbortController | null = null;

  private constructor(
    private cfg: GameConfig,
    private storage: Storage,
    private emit: (m: ServerMsg) => void,
    map: WorldMap,
    state: GameState,
  ) {
    this.map = map;
    this.state = state;
  }

  /** 启动：有存档就续上最近一局；没有才新开。重启会强制暂停，不自动跑。 */
  static boot(cfg: GameConfig, storage: Storage, emit: (m: ServerMsg) => void): Game {
    const loaded = storage.loadLatest();
    if (loaded) {
      const s = loaded.state;
      s.running = false;
      for (const seat of SEAT_IDS) {
        const info = playerLabelOf(cfg, seat);
        s.seats[seat].playerKind = info.kind;
        s.seats[seat].playerLabel = info.label;
        s.seats[seat].rt = { status: 'idle', since: Date.now(), text: '', thinking: '', attempt: 0 };
      }
      // 断电时可能停在回合中段。回到上一个完整边界；已终局的就停在终局。
      if (s.phase !== 'setup' && s.phase !== 'between' && s.phase !== 'ended') {
        s.phase = s.ended ? 'ended' : s.turn === 0 ? 'setup' : 'between';
      }
      storage.saveState(s);
      return new Game(cfg, storage, emit, loaded.map, s);
    }
    const g = createGame(cfg);
    storage.saveMap(g.state.id, g.map);
    storage.saveState(g.state);
    return new Game(cfg, storage, emit, g.map, g.state);
  }

  snapshotMessages(): ServerMsg[] {
    return [{ t: 'state', state: this.state }];
  }

  async control(action: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
    switch (action) {
      case 'start':
        return this.start();
      case 'pause':
        return this.pause();
      case 'step':
        return this.step();
      case 'speed':
        return this.setSpeed(body.speed);
      case 'new':
        return this.newGame(body.seed);
      default:
        throw new Error(`暂不支持的操作：${action}`);
    }
  }

  // ───────────────────────── 控制 ─────────────────────────

  private start(): Record<string, unknown> {
    if (this.state.phase === 'ended' || this.state.phase === 'reviewing') throw new Error('本局已终局，不能再继续');
    if (this.state.running) return { running: true };
    if (this.busy) throw new Error('上一回合还在结算，稍等片刻');
    if (this.state.phase !== 'setup' && this.state.phase !== 'between') throw new Error(`当前阶段不能开始回合：${this.state.phase}`);
    this.state.running = true;
    this.pushState();
    this.scheduleAuto(this.generation, 0);
    return { running: true };
  }

  private pause(): Record<string, unknown> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    if (this.state.running) {
      this.state.running = false;
      this.pushState();
    }
    return { running: false };
  }

  private step(): Record<string, unknown> {
    if (this.state.phase === 'ended' || this.state.phase === 'reviewing') throw new Error('本局已终局，不能再单步');
    if (this.state.running) throw new Error('自动推进中，请先暂停再单步');
    if (this.busy) throw new Error('上一回合还在结算，稍等片刻');
    void this.takeTurn().catch((e) => this.reportTurnError(e));
    return { started: true };
  }

  private setSpeed(raw: unknown): Record<string, unknown> {
    const speed = Number(raw);
    if (!Number.isFinite(speed) || speed <= 0 || speed > 1000) throw new Error('速度必须是大于 0 的数字');
    this.state.speed = speed;
    this.pushState();
    return { speed };
  }

  private newGame(rawSeed: unknown): Record<string, unknown> {
    let seed: number;
    if (rawSeed === undefined || rawSeed === null || rawSeed === '') {
      seed = Math.floor(Math.random() * 0x7fffffff) + 1;
    } else {
      seed = Number(rawSeed);
      if (!Number.isInteger(seed) || seed < 0) throw new Error('seed 必须是非负整数');
    }
    const g = createGame(this.cfg, seed);
    this.generation += 1;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.turnAbort?.abort();
    this.turnAbort = null;
    this.busy = false;
    this.map = g.map;
    this.state = g.state;
    this.storage.saveMap(g.state.id, g.map);
    this.storage.saveState(g.state);
    this.pushState();
    return { id: g.state.id, seed };
  }

  /** 无界面脚本/测试用：推进正好一个回合，等它完整结束（含赛季末复盘）。 */
  async takeTurn(): Promise<void> {
    if (this.busy) throw new Error('上一回合还在进行中');
    if (this.state.running) throw new Error('自动推进中，请先暂停');
    if (this.state.phase === 'ended' || this.state.phase === 'reviewing') throw new Error('本局已终局');
    await this.playOneTurn();
  }

  private scheduleAuto(gen: number, delayMs: number): void {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const speed = Math.max(0.01, this.state.speed || 1);
    const wait = Math.max(0, Math.round(delayMs / speed));
    this.timer = setTimeout(() => {
      this.timer = null;
      if (gen !== this.generation) return;
      void this.autoTick(gen);
    }, wait);
    this.timer.unref?.();
  }

  private async autoTick(gen: number): Promise<void> {
    if (gen !== this.generation) return;
    if (!this.state.running) return;
    if (this.state.phase === 'ended' || this.state.phase === 'reviewing') return;
    if (this.busy) {
      this.scheduleAuto(gen, 200);
      return;
    }
    try {
      await this.playOneTurn();
    } catch (e) {
      if (e instanceof StaleGeneration) return;
      this.reportTurnError(e);
      return;
    }
    if (gen !== this.generation) return;
    if (this.state.running && !this.isFinishedPhase()) {
      this.scheduleAuto(gen, this.cfg.pacing.betweenTurnsMs);
    }
  }

  private isFinishedPhase(): boolean {
    return this.state.phase === 'ended' || this.state.phase === 'reviewing';
  }

  private reportTurnError(e: unknown): void {
    const msg = e instanceof Error ? e.message : String(e);
    console.error('[game] 回合失败：', e);
    if (this.state.running) {
      this.state.running = false;
      this.pushState();
    }
    this.emit({ t: 'toast', level: 'error', text: `回合失败：${msg}` });
  }

  // ───────────────────────── 一个回合 ─────────────────────────

  private async playOneTurn(): Promise<void> {
    if (this.busy) throw new Error('上一回合还在进行中');
    const gen = this.generation;
    const s = this.state;
    if (s.phase !== 'setup' && s.phase !== 'between') throw new Error(`当前阶段不能开始回合：${s.phase}`);
    const backup = JSON.stringify(s);
    const abort = new AbortController();
    this.turnAbort = abort;
    this.busy = true;
    try {
      // ① 新回合开始：五家先看各自的视图，再同时动笔
      s.turn += 1;
      s.year = s.turn + 1;
      s.phase = 'collecting';
      for (const seat of SEAT_IDS) {
        s.seats[seat].rt = { status: 'waiting', since: Date.now(), text: '', thinking: '', attempt: 0 };
      }
      deliverDueLetters(s);
      this.emitPhase();
      for (const seat of SEAT_IDS) this.emitSeat(seat);

      const views = new Map<SeatId, SeatView>();
      for (const seat of SEAT_IDS) {
        views.set(
          seat,
          buildSeatView(s, this.map, seat, { revealGoal: this.cfg.revealGoal, landingRule: this.cfg.landingRule }),
        );
      }
      const collected = await Promise.all(
        SEAT_IDS.map((seat) => this.collectSeat(seat, views.get(seat)!, gen, abort.signal)),
      );
      if (gen !== this.generation) throw new StaleGeneration();

      // 收齐五家意图后才统一结算
      const intents: Partial<Record<SeatId, NormalizedIntent>> = {};
      const rejected: Partial<Record<SeatId, Rejection[]>> = {};
      const failures: Partial<Record<SeatId, string>> = {};
      for (const c of collected) {
        if (c.intent) {
          intents[c.seat] = c.intent;
          rejected[c.seat] = c.rejected;
          s.seats[c.seat].lastIntent = c.intent;
        } else {
          failures[c.seat] = c.error ?? '没有提交可用意图';
        }
      }
      this.pushState();
      s.phase = 'resolving';
      this.emitPhase();

      const ctx: Ctx = {
        s,
        map: this.map,
        rng: new Rng(s.rng),
        cfg: this.cfg,
        receipts: {},
        islands: makeIslandIndex(this.map),
      };
      const beforeChar = new Map<SeatId, string>(SEAT_IDS.map((x) => [x, s.seats[x].charId]));
      settleTurn(ctx, { intents, rejected, failures });

      // 发生过转世的席位，这一年的旧回执和意图不再留给下一世
      const reincarnated = SEAT_IDS.filter((x) => beforeChar.get(x) !== s.seats[x].charId);
      for (const x of reincarnated) {
        s.seats[x].lastIntent = undefined;
        s.seats[x].lastReceipt = undefined;
      }
      this.pushState();

      // ② 旁白：只读公开战报，不改判定
      s.phase = 'narrating';
      this.emitPhase();
      const nr = await narrate(s, this.cfg, abort.signal);
      if (gen !== this.generation) throw new StaleGeneration();
      s.chronicle.push(nr.n);
      this.emit({ t: 'narration', n: nr.n });

      // ③ 公布 / 终局 / 复盘
      if (s.ended) {
        s.running = false;
        if (this.cfg.review.enabled) {
          s.phase = 'reviewing';
          this.emitPhase();
          s.review = initReview(s, this.cfg) ?? undefined;
          if (s.review) {
            this.emit({ t: 'review', review: s.review });
            this.pushState();
            await runReview(s, this.cfg, {
              signal: abort.signal,
              onChange: () => {
                if (gen === this.generation && s.review) this.emit({ t: 'review', review: s.review });
              },
            });
            if (gen !== this.generation) throw new StaleGeneration();
            s.review.status = 'done';
            this.emit({ t: 'review', review: s.review });
          }
        }
        s.phase = 'ended';
        this.emitPhase();
      } else {
        s.phase = 'between';
        this.emitPhase();
      }

      this.saveTurn(collected, nr);
      this.storage.saveState(s);
      this.pushState();
    } catch (e) {
      if (gen !== this.generation) throw new StaleGeneration();
      // 回合中途抛错：还原到这个回合开始前的完整状态（本回合作废，不半途落盘）
      this.state = JSON.parse(backup) as GameState;
      this.emitPhase();
      this.pushState();
      throw e;
    } finally {
      if (gen === this.generation) {
        this.busy = false;
        if (this.turnAbort === abort) this.turnAbort = null;
      }
    }
  }

  // ───────────────────────── 五家收集意图 ─────────────────────────

  private async collectSeat(seat: SeatId, view: SeatView, gen: number, signal: AbortSignal): Promise<CollectedSeat> {
    const s = this.state;
    const st = s.seats[seat];
    const providerName = this.cfg.seats[seat].player;
    const provider = this.cfg.providers[providerName];
    const prompt = buildPrompt(view);
    const started = Date.now();
    const rt = st.rt;
    let attempt = 0;
    let raw = '';
    let thinking = '';
    let lastErr = '';

    if (!provider) {
      rt.status = 'error';
      rt.error = `找不到玩家 provider：${providerName}`;
      this.emitSeat(seat);
      return {
        seat,
        system: prompt.system,
        prompt: prompt.user,
        raw: '',
        thinking: '',
        attempts: 0,
        rejected: [],
        error: rt.error,
        ms: 0,
      };
    }

    while (attempt <= this.cfg.llm.maxRetries) {
      attempt += 1;
      if (attempt > 1) {
        rt.status = 'waiting';
        this.emitSeat(seat);
      }
      rt.status = 'thinking';
      rt.since = Date.now();
      rt.text = '';
      rt.thinking = '';
      rt.error = undefined;
      rt.attempt = attempt;
      this.emitSeat(seat);
      try {
        let reply: { text: string; thinking?: string };
        if (provider.type === 'sim') {
          const ans = simAnswer(view);
          reply = { text: JSON.stringify(ans.answer), thinking: ans.thinking };
          const thinkMs = Math.round(this.cfg.pacing.minThinkMs / Math.max(0.01, this.state.speed || 1));
          if (thinkMs > 0) await this.sleepOrStale(thinkMs, gen);
          await this.streamChars(seat, 'thinking', reply.thinking ?? '', gen);
          await this.streamChars(seat, 'text', reply.text, gen);
        } else {
          const user = attempt === 1 ? prompt.user : this.withRetryHint(prompt.user, lastErr);
          reply = await callProvider(provider, {
            system: prompt.system,
            prompt: user,
            timeoutMs: this.cfg.llm.timeoutMs,
            temperature: this.cfg.llm.temperature,
            maxTokens: this.cfg.llm.maxTokens,
            signal,
            onDelta: (ch, d) => {
              if (gen !== this.generation) return;
              rt[ch] += d;
              this.emit({ t: 'delta', who: seat, ch, d });
            },
          });
        }
        if (gen !== this.generation) throw new StaleGeneration();
        raw = reply.text;
        thinking = reply.thinking ?? rt.thinking;
        let parsed: unknown;
        try {
          parsed = parseJsonObject(raw);
        } catch (e) {
          throw new Error(`回复不是合法 JSON：${(e as Error).message}`);
        }
        let validated;
        try {
          validated = normalizeIntent(parsed, view);
        } catch (e) {
          throw new Error(`意图不符合格式：${(e as Error).message}`);
        }
        rt.status = 'submitted';
        rt.text = raw;
        rt.thinking = thinking;
        rt.ms = Date.now() - started;
        rt.error = undefined;
        this.emitSeat(seat);
        return {
          seat,
          system: prompt.system,
          prompt: prompt.user,
          raw,
          thinking,
          attempts: attempt,
          intent: validated.intent,
          rejected: validated.rejected,
          ms: Date.now() - started,
        };
      } catch (e) {
        if (e instanceof StaleGeneration || gen !== this.generation) throw new StaleGeneration();
        lastErr = e instanceof Error ? e.message : String(e);
        console.error(`[game] ${seat} 第 ${attempt} 次作答失败：${lastErr}`);
      }
    }

    rt.status = 'error';
    rt.error = lastErr || '没有拿到可用的回复';
    rt.text = raw;
    rt.thinking = thinking;
    rt.ms = Date.now() - started;
    this.emitSeat(seat);
    return {
      seat,
      system: prompt.system,
      prompt: prompt.user,
      raw,
      thinking,
      attempts: attempt,
      rejected: [],
      error: rt.error,
      ms: Date.now() - started,
    };
  }

  private withRetryHint(user: string, lastErr: string): string {
    return `${user}\n\n【上一份回复的问题】${lastErr}\n请只重新输出一个符合要求的 JSON 对象（以 { 开头、以 } 结尾），不要解释。`;
  }

  private async sleepOrStale(ms: number, gen: number): Promise<void> {
    if (ms <= 0) return;
    await sleep(ms);
    if (gen !== this.generation) throw new StaleGeneration();
  }

  private async streamChars(seat: SeatId, ch: 'text' | 'thinking', text: string, gen: number): Promise<void> {
    if (!text) return;
    const rt = this.state.seats[seat].rt;
    const cps = Math.max(1, this.cfg.pacing.simTypingCps);
    const speed = Math.max(0.01, this.state.speed || 1);
    const msPerChar = 1000 / (cps * speed);
    if (msPerChar < 0.5) {
      rt[ch] += text;
      this.emit({ t: 'delta', who: seat, ch, d: text });
      return;
    }
    for (let i = 0; i < text.length; i++) {
      if (gen !== this.generation) throw new StaleGeneration();
      rt[ch] += text[i];
      this.emit({ t: 'delta', who: seat, ch, d: text[i] });
      if (i < text.length - 1) {
        await sleep(msPerChar);
        if (gen !== this.generation) throw new StaleGeneration();
      }
    }
  }

  // ───────────────────────── 推送与落盘 ─────────────────────────

  private emitSeat(seat: SeatId): void {
    this.emit({ t: 'seat', seat, rt: this.state.seats[seat].rt });
  }

  private emitPhase(): void {
    const s = this.state;
    this.emit({ t: 'phase', turn: s.turn, phase: s.phase });
  }

  private pushState(): void {
    this.emit({ t: 'state', state: this.state });
  }

  private saveTurn(collected: CollectedSeat[], nr: NarrateResult): void {
    const s = this.state;
    const seats: TurnLog['seats'] = {};
    for (const c of collected) {
      seats[c.seat] = {
        player: this.cfg.seats[c.seat].player,
        system: c.system,
        prompt: c.prompt,
        raw: c.raw,
        thinking: c.thinking || undefined,
        attempts: c.attempts,
        error: c.error,
        parsed: c.intent,
        receipt: s.seats[c.seat].lastReceipt,
        ms: c.ms,
      };
    }
    const log: TurnLog = {
      turn: s.turn,
      year: s.year,
      seats,
      narrator: nr.prompt || nr.raw ? { prompt: nr.prompt, raw: nr.raw, error: nr.n.status === 'error' ? nr.n.error : undefined } : undefined,
      events: s.events.filter((e) => e.turn === s.turn),
    };
    this.storage.saveTurnLog(s.id, log);
  }

  // ───────────────────────── 导出/关闭 ─────────────────────────

  exportChronicle(): string {
    const s = this.state;
    const lines: string[] = ['# 零号群岛 · 编年', ''];
    lines.push(`- 种子：${s.seed}`);
    lines.push(`- 进度：第 ${s.turn} / ${s.maxTurns} 年`);
    if (s.ended) {
      lines.push(`- 终局：${s.ended.reason}`);
      lines.push(
        `- 名次：${s.ended.ranking.map((x, i) => `${i + 1}. ${s.seats[x].label}`).join('，')}`,
      );
    }
    lines.push('');
    if (!s.chronicle.length) lines.push('（尚未开局）', '');
    for (const n of s.chronicle) {
      lines.push(`## 第 ${n.turn} 年 · ${n.headline}`);
      lines.push('');
      lines.push(n.text || (n.status === 'error' ? `（旁白出错：${n.error ?? ''}）` : '（无正文）'));
      lines.push('');
      const ms = s.milestones.filter((m) => m.turn === n.turn);
      if (ms.length) {
        lines.push(...ms.map((m) => `- ${m.text}`));
        lines.push('');
      }
    }
    return `${lines.join('\n').trimEnd()}\n`;
  }

  stopForShutdown(): void {
    this.generation += 1;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.turnAbort?.abort();
    this.turnAbort = null;
    this.state.running = false;
  }
}
