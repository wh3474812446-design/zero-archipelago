// 赛后观众席：终局后其余四家轮流点评一家。只喂公开战报，不喂任何私密事件。
import { SEAT_META } from '../../shared/catalog.ts';
import { SEAT_IDS, type GameState, type ReviewComment, type ReviewState, type SeatId } from '../../shared/types.ts';
import type { GameConfig } from '../config.ts';
import { callProvider } from '../players/index.ts';
import { parseJsonObject } from '../players/prompt.ts';

export function reviewTargets(cfg: GameConfig): SeatId[] {
  const t = cfg.review.targets;
  if (t === 'all') return [...SEAT_IDS];
  return SEAT_IDS.filter((x) => t.includes(x));
}

/** 生成待点评的骨架（所有评论 pending）。review 关闭时返回 null。 */
export function initReview(s: GameState, cfg: GameConfig): ReviewState | null {
  if (!cfg.review.enabled) return null;
  const targets = reviewTargets(cfg);
  return {
    status: 'running',
    rounds: targets.map((target) => ({
      target,
      comments: SEAT_IDS.filter((by) => by !== target).map((by) => ({
        by,
        praise: '',
        blunder: '',
        comment: '',
        status: 'pending' as const,
      })),
    })),
  };
}

function progressOf(s: GameState, seat: SeatId): { known: number; landed: number } {
  const st = s.seats[seat];
  // 五座主岛各自是五家的出生岛；其余是零星小岛
  const mains = [...new Set(SEAT_IDS.map((x) => s.seats[x].homeIslandId))].filter((id) => id !== st.homeIslandId);
  return {
    known: mains.filter((id) => (st.knowledge[id]?.level ?? 0) >= 3).length,
    landed: mains.filter((id) => st.knowledge[id]?.level >= 3 && st.knowledge[id]?.landed).length,
  };
}

function digest(s: GameState): string[] {
  const out: string[] = [];
  for (const n of s.chronicle.slice(-12)) {
    out.push(`第${n.turn}年·${n.headline}：${n.text}`);
  }
  return out;
}

function simComment(s: GameState, target: SeatId): Pick<ReviewComment, 'praise' | 'blunder' | 'comment'> {
  const st = s.seats[target];
  const p = progressOf(s, target);
  const deaths = st.stats.deaths;
  const label = st.label;
  const praise =
    st.finishedTurn !== undefined
      ? `第 ${st.finishedTurn} 年走完了四座外岛，是这一季最早抵达终局的醒者之一。`
      : p.landed >= 1
        ? `这一季真的把船送下了海，前后登上 ${p.landed} 座外岛。`
        : p.known >= 1
          ? `没有急着出海，先把 ${p.known} 座外岛的方位摸清了。`
          : `守着自己岛上的日子，安安稳稳活到了这一季收尾。`;
  const blunder =
    deaths > 0
      ? `几度身死，前后换了 ${deaths} 副身体，前尘一断又要重新认路。`
      : p.landed === 0
        ? `到终局也没能登上任何一座外岛（${p.landed}/4），脚步还是慢了些。`
        : p.landed < 4
          ? `最后停在 ${p.landed}/4 座外岛，海那边的路还没走完。`
          : `没有留下明显的败笔。`;
  const comment = `从公开战报看，${label}这一季确认 ${p.known}/4、登陆 ${p.landed}/4。${praise}${blunder}`;
  return { praise: praise.slice(0, 120), blunder: blunder.slice(0, 120), comment: comment.slice(0, 200) };
}

function reviewPrompt(s: GameState, target: SeatId, by: SeatId): { system: string; prompt: string } {
  const p = progressOf(s, target);
  const system = [
    '你是《零号群岛》第一季赛后观众席的评委。',
    '只可以依据下面给出的公开战报和公开成绩点评，不得引用任何私密信息，不得编造。',
    '只输出一个 JSON 对象：{"praise":"一句最亮眼的功劳","blunder":"一句最明显的失误","comment":"一句总评"}。每个字段 80 字以内，简体中文。',
  ].join('\n');
  const prompt = [
    `被评：${SEAT_META[target].label}（${stName(s, target)}）`,
    `公开成绩：确认 ${p.known}/4 座外岛，登陆 ${p.landed}/4 座；${stName(s, target)}这一季第 ${s.seats[target].incarnations.length} 世；终局年：${s.seats[target].finishedTurn ?? '未达成'}。`,
    '公开战报：',
    ...digest(s).map((x) => `- ${x}`),
    '',
    `你是 ${SEAT_META[by].label}，请点评 ${SEAT_META[target].label}。`,
  ].join('\n');
  return { system, prompt };
}

function stName(s: GameState, target: SeatId): string {
  return s.seats[target].publicName || s.chars[s.seats[target].charId]?.name || s.seats[target].label;
}

export interface RunReviewOptions {
  signal?: AbortSignal;
  onChange?: () => void;
}

/** 逐个生成所有评论；失败只把该条标成 error，不影响其它评论。 */
export async function runReview(s: GameState, cfg: GameConfig, opts: RunReviewOptions = {}): Promise<void> {
  const rv = s.review;
  if (!rv || rv.status !== 'running') return;
  const jobs: Promise<void>[] = [];
  for (const round of rv.rounds) {
    for (const c of round.comments) {
      jobs.push(serveComment(s, cfg, round.target, c, opts));
    }
  }
  await Promise.all(jobs);
  rv.status = 'done';
  opts.onChange?.();
}

async function serveComment(
  s: GameState,
  cfg: GameConfig,
  target: SeatId,
  c: ReviewComment,
  opts: RunReviewOptions,
): Promise<void> {
  if (c.status !== 'pending') return;
  const cfgSeat = cfg.seats[c.by];
  const provider = cfg.providers[cfgSeat.player];
  if (provider.type === 'sim') {
    Object.assign(c, simComment(s, target));
    c.status = 'done';
    opts.onChange?.();
    return;
  }
  c.status = 'streaming';
  opts.onChange?.();
  try {
    const { system, prompt } = reviewPrompt(s, target, c.by);
    const reply = await callProvider(provider, {
      system,
      prompt,
      timeoutMs: cfg.llm.timeoutMs,
      temperature: cfg.llm.temperature,
      maxTokens: Math.min(cfg.llm.maxTokens, 500),
      signal: opts.signal,
    });
    const o = parseJsonObject(reply.text) as { praise?: unknown; blunder?: unknown; comment?: unknown };
    const praise = typeof o?.praise === 'string' ? o.praise.trim() : '';
    const blunder = typeof o?.blunder === 'string' ? o.blunder.trim() : '';
    const comment = typeof o?.comment === 'string' ? o.comment.trim() : '';
    if (!praise || !blunder || !comment) throw new Error('点评 JSON 缺少 praise / blunder / comment');
    c.praise = praise.slice(0, 300);
    c.blunder = blunder.slice(0, 300);
    c.comment = comment.slice(0, 500);
    c.status = 'done';
  } catch (e) {
    c.status = 'error';
    c.error = (e as Error).message.slice(0, 500);
  }
  opts.onChange?.();
}
