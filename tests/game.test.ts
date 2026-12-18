// 回合主循环、存档、控制接口与“出错也要留痕”的端到端测试（全部使用免费模拟玩家）。
import { afterEach, describe, expect, it } from 'vitest';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig, type GameConfig } from '../src/server/config.ts';
import { Game } from '../src/server/game.ts';
import { Storage } from '../src/server/storage.ts';
import { SEAT_IDS, type ServerMsg } from '../src/shared/types.ts';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function testCfg(patch: Partial<GameConfig> = {}): GameConfig {
  const cfg = loadConfig();
  cfg.pacing = { ...cfg.pacing, speed: 1, simTypingCps: 1e9, minThinkMs: 0, betweenTurnsMs: 0 };
  cfg.maxTurns = 3;
  cfg.review.enabled = false;
  return Object.assign(cfg, patch);
}

function tempStorage(): { dir: string; storage: Storage } {
  const dir = mkdtempSync(join(tmpdir(), 'za-test-'));
  dirs.push(dir);
  return { dir, storage: new Storage(dir) };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor(cond: () => boolean, ms = 3000): Promise<void> {
  const until = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > until) throw new Error('waitFor 超时');
    await sleep(5);
  }
}

describe('回合主循环', () => {
  it('五家意图都封缄后才进入结算；留下回执、旁白和可检查的逐回合日志', async () => {
    const cfg = testCfg();
    const { dir, storage } = tempStorage();
    const trail: string[] = [];
    const msgs: ServerMsg[] = [];
    const g = Game.boot(cfg, storage, (m) => {
      msgs.push(m);
      if (m.t === 'phase') trail.push(`phase:${m.phase}`);
      if (m.t === 'seat') trail.push(`seat:${m.seat}:${m.rt.status}`);
      if (m.t === 'toast') trail.push(`toast:${m.level}`);
    });
    expect(g.state.turn).toBe(0);
    expect(g.state.phase).toBe('setup');

    await g.takeTurn();
    const s = g.state;
    expect(s.turn).toBe(1);
    expect(s.year).toBe(2);
    expect(s.phase).toBe('between');
    expect(s.running).toBe(false);
    expect(s.chronicle.length).toBe(1);
    expect(s.chronicle[0].status).toBe('done');
    expect(s.chronicle[0].turn).toBe(1);
    expect(s.events.some((e) => e.turn === 1)).toBe(true);

    for (const seat of SEAT_IDS) {
      expect(s.seats[seat].lastIntent?.turn).toBe(1);
      expect(s.seats[seat].lastReceipt?.turn).toBe(1);
      expect(s.seats[seat].lastIntent?.actions.length).toBeGreaterThan(0);
      expect(s.seats[seat].stats.accepted + s.seats[seat].stats.rejected).toBeGreaterThan(0);
    }

    // 是否在收齐五家之前就偷跑了结算？看事件流：resolving 之前每家都要先 submitted
    const ip = trail.indexOf('phase:resolving');
    expect(ip).toBeGreaterThan(0);
    for (const seat of SEAT_IDS) {
      expect(trail.slice(0, ip)).toContain(`seat:${seat}:submitted`);
    }
    expect(trail).toContain('phase:collecting');
    expect(trail).toContain('phase:narrating');
    expect(trail).toContain('phase:between');
    // 没有错误级 toast
    expect(trail.some((x) => x.startsWith('toast:error'))).toBe(false);
    // 有广播过 state
    expect(msgs.some((m) => m.t === 'state')).toBe(true);
    expect(msgs.some((m) => m.t === 'delta')).toBe(true);
    expect(msgs.some((m) => m.t === 'narration')).toBe(true);

    // 日志落盘：5 席各自的 system/prompt/raw/parsed/receipt 都在
    const logPath = join(dir, 'saves', s.id, 'turns', 'T0001.json');
    expect(existsSync(logPath)).toBe(true);
    const log = JSON.parse(readFileSync(logPath, 'utf8')) as {
      turn: number;
      seats: Record<string, { prompt: string; system?: string; raw: string; attempts: number; parsed?: unknown; receipt?: unknown }>;
      events: unknown[];
    };
    expect(log.turn).toBe(1);
    expect(Object.keys(log.seats).sort()).toEqual([...SEAT_IDS].sort());
    for (const seat of SEAT_IDS) {
      const l = log.seats[seat];
      expect(l.system).toContain('醒者须知');
      expect(l.prompt).toContain('下面是你此刻所知道的全部');
      expect(l.raw.length).toBeGreaterThan(20);
      expect(l.attempts).toBe(1);
      expect(l.parsed).toBeTruthy();
      expect(l.receipt).toBeTruthy();
    }
    expect(log.events.length).toBeGreaterThan(0);
  });

  it('整季跑到上限：触发终局、生成复盘、然后可以读档接着看（不再自动跑）', async () => {
    const cfg = testCfg({ review: { enabled: true, targets: 'all' } });
    cfg.maxTurns = 2;
    const { storage } = tempStorage();
    const g = Game.boot(cfg, storage, () => {});

    await g.takeTurn();
    expect(g.state.phase).toBe('between');
    await g.takeTurn();
    const s = g.state;
    expect(s.turn).toBe(2);
    expect(s.ended).toBeTruthy();
    expect(s.ended?.ranking.length).toBe(5);
    expect(s.phase).toBe('ended');
    expect(s.review?.status).toBe('done');
    expect(s.review?.rounds.length).toBe(5);
    for (const round of s.review!.rounds) {
      expect(round.comments.length).toBe(4);
      for (const c of round.comments) {
        expect(c.by).not.toBe(round.target);
        expect(c.status).toBe('done');
        expect(c.praise.length).toBeGreaterThan(0);
        expect(c.blunder.length).toBeGreaterThan(0);
        expect(c.comment.length).toBeGreaterThan(0);
      }
    }
    expect(s.chronicle.length).toBe(2);
    expect(g.exportChronicle()).toContain('# 零号群岛 · 编年');
    expect(g.exportChronicle()).toContain('终局：');

    await expect(g.takeTurn()).rejects.toThrow('已终局');
    await expect(g.control('start', {})).rejects.toThrow('已终局');

    // 重启用同一存档：读到同一局、同一阶段，运行态被复位（不会自动跑）
    const g2 = Game.boot(cfg, storage, () => {});
    expect(g2.state.id).toBe(s.id);
    expect(g2.state.turn).toBe(2);
    expect(g2.state.phase).toBe('ended');
    expect(g2.state.running).toBe(false);
    expect(g2.state.ended?.reason).toBe(s.ended?.reason);
  });

  it('读档续跑：第二回合接得上一回合的存档', async () => {
    const cfg = testCfg();
    const { storage } = tempStorage();
    const g = Game.boot(cfg, storage, () => {});
    await g.takeTurn();
    expect(g.state.turn).toBe(1);

    const g2 = Game.boot(cfg, storage, () => {});
    expect(g2.state.id).toBe(g.state.id);
    expect(g2.state.turn).toBe(1);
    expect(g2.state.phase).toBe('between');
    await g2.takeTurn();
    expect(g2.state.turn).toBe(2);
  });

  it('控制面：start 会自动跑并可在回合间暂停，step 只走一回合，speed 可改', async () => {
    const cfg = testCfg();
    cfg.maxTurns = 4;
    cfg.pacing.betweenTurnsMs = 100_000; // 跑完第一回合后停在长间隔里，方便测 pause
    const { storage } = tempStorage();
    const g = Game.boot(cfg, storage, () => {});

    const r = await g.control('start', {});
    expect(r.running).toBe(true);
    await waitFor(() => g.state.turn === 1 && g.state.phase === 'between');
    expect(g.state.running).toBe(true);
    await g.control('pause', {});
    expect(g.state.running).toBe(false);
    await sleep(30);
    expect(g.state.turn).toBe(1); // 暂停清掉了下一个回合的定时器

    await g.control('step', {});
    await waitFor(() => g.state.turn === 2 && g.state.phase === 'between');
    expect(g.state.running).toBe(false);

    await g.control('speed', { speed: 8 });
    expect(g.state.speed).toBe(8);
    await expect(g.control('speed', { speed: -1 })).rejects.toThrow('速度');
    await expect(g.control('nonsense', {})).rejects.toThrow('暂不支持');

    g.stopForShutdown();
  });

  it('某家模型调用失败：不拖垮其他四家，状态/回执/日志都写明原因', async () => {
    const cfg = testCfg();
    cfg.providers.broken = { type: 'openai', baseUrl: 'http://127.0.0.1:1/v1', model: 'x', apiKeyEnv: 'ZA_TEST_NO_SUCH_ENV_VAR' };
    cfg.seats.gpt = { player: 'broken' };
    const { storage } = tempStorage();
    const g = Game.boot(cfg, storage, () => {});
    await g.takeTurn();
    const s = g.state;
    expect(s.turn).toBe(1);
    expect(s.phase).toBe('between');
    expect(s.seats.gpt.rt.status).toBe('error');
    expect(s.seats.gpt.rt.error).toContain('ZA_TEST_NO_SUCH_ENV_VAR');
    expect(s.seats.gpt.lastIntent).toBeUndefined();
    const rc = s.seats.gpt.lastReceipt;
    expect(rc?.rejected.some((r) => r.reason.includes('没有可用的意图'))).toBe(true);
    // 其余四家照常提交并结算
    for (const seat of SEAT_IDS.filter((x) => x !== 'gpt')) {
      expect(s.seats[seat].rt.status).toBe('submitted');
      expect(s.seats[seat].lastIntent?.actions.length).toBeGreaterThan(0);
    }
    expect(s.chronicle.length).toBe(1);
  });

  it('new 会换一局（可选种子），旧局不串进新局，之后还能继续推进', async () => {
    const cfg = testCfg();
    const { storage } = tempStorage();
    const g = Game.boot(cfg, storage, () => {});
    await g.takeTurn();
    const oldId = g.state.id;
    expect(g.state.turn).toBe(1);

    const res = await g.control('new', { seed: 42424242 });
    expect(g.state.id).not.toBe(oldId);
    expect(g.state.seed).toBe(42424242);
    expect(g.state.turn).toBe(0);
    expect(g.state.phase).toBe('setup');
    expect(g.state.running).toBe(false);
    expect(g.state.chronicle.length).toBe(0);
    expect(res.seed).toBe(42424242);

    await g.takeTurn();
    expect(g.state.turn).toBe(1);
    expect(g.state.chronicle.length).toBe(1);
    expect(g.state.id).not.toBe(oldId);
  });

  it('自动推进中点 new：旧回合立刻作废，不能在稍后写回新局', async () => {
    const cfg = testCfg();
    cfg.maxTurns = 5;
    cfg.pacing = { ...cfg.pacing, speed: 1, simTypingCps: 30, minThinkMs: 500, betweenTurnsMs: 60_000 };
    const { storage } = tempStorage();
    const g = Game.boot(cfg, storage, () => {});
    await g.control('start', {});
    await waitFor(() => g.state.phase === 'collecting', 3000);

    const r = await g.control('new', { seed: 777 });
    expect(r.seed).toBe(777);
    expect(g.state.seed).toBe(777);
    expect(g.state.turn).toBe(0);
    expect(g.state.phase).toBe('setup');
    expect(g.state.running).toBe(false);

    // 等旧的模拟打字/计时器醒过来，它不能往新局里写东西
    await sleep(800);
    expect(g.state.turn).toBe(0);
    expect(g.state.phase).toBe('setup');
    expect(g.state.chronicle.length).toBe(0);

    cfg.pacing.simTypingCps = 1e9;
    cfg.pacing.minThinkMs = 0;
    cfg.pacing.betweenTurnsMs = 0;
    await g.takeTurn();
    expect(g.state.seed).toBe(777);
    expect(g.state.turn).toBe(1);
    expect(g.state.phase).toBe('between');
  });
});
