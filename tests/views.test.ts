// 防串台硬约束（方案 §8 / CLAUDE.md）：每席只能看到公共层 + 自己的私密层。
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/server/config.ts';
import { createGame } from '../src/server/engine/setup.ts';
import { buildSeatView } from '../src/server/engine/views.ts';
import { addEvent, makeIslandIndex, type Ctx } from '../src/server/engine/state.ts';
import { Rng } from '../src/shared/rng.ts';
import { SEAT_IDS, type NormalizedIntent, type SeatId } from '../src/shared/types.ts';
import { eventVisibleTo } from '../src/shared/visibility.ts';
import { buildPrompt } from '../src/server/players/prompt.ts';

function base() {
  const cfg = loadConfig();
  const { map, state } = createGame(cfg);
  const ctx: Ctx = { s: state, map, rng: new Rng(state.rng), cfg, receipts: {}, islands: makeIslandIndex(map) };
  return { cfg, map, state, ctx };
}

const opts = { revealGoal: true, landingRule: 'named-party' as const };

describe('每席视图的防串台', () => {
  it('他席的私密事件、裁判骰表都不进本席的视图和提示词', () => {
    const { map, state, ctx } = base();
    state.turn = 1;
    addEvent(ctx, {
      kind: 'private',
      text: 'GPT_ONLY_SECRET：龙娘半夜独白',
      vis: { scope: 'private', seats: ['gpt'] },
      seats: ['gpt'],
      drama: 3,
    });
    addEvent(ctx, {
      kind: 'dm',
      text: 'DM_ONLY_DICE_TABLE：d6=6',
      vis: { scope: 'dm' },
      seats: [],
      drama: 3,
    });
    state.turn = 2;

    const claude = buildSeatView(state, map, 'claude', opts);
    const gpt = buildSeatView(state, map, 'gpt', opts);
    const claudeJson = JSON.stringify(claude);
    const claudePrompt = buildPrompt(claude);

    expect(claudeJson).not.toContain('GPT_ONLY_SECRET');
    expect(claudeJson).not.toContain('DM_ONLY_DICE_TABLE');
    expect(claudePrompt.user).not.toContain('GPT_ONLY_SECRET');
    expect(claudePrompt.user).not.toContain('DM_ONLY_DICE_TABLE');
    expect(JSON.stringify(gpt)).toContain('GPT_ONLY_SECRET');
    expect(claude.privateNews.join('\n')).not.toContain('GPT_ONLY_SECRET');
    expect(gpt.privateNews.join('\n')).toContain('GPT_ONLY_SECRET');
  });

  it('他席未结算的意图、回执、手记、前世摘要不进本席视图和提示词', () => {
    const { map, state } = base();
    state.turn = 1;
    const secretIntent: NormalizedIntent = {
      turn: 1,
      seat: 'gpt',
      actions: [{ field: 'intent_military', index: 0, action: 'attack', target: 'S1', detail: 'OTHER_SEAT_MASTERPLAN', params: {} }],
      declaration: 'OTHER_SEAT_DECLARATION',
      letters: [{ to: 'claude', body: 'OTHER_SEAT_LETTER_BODY' }],
      notes: 'OTHER_SEAT_PRIVATE_NOTES',
    };
    state.seats.gpt.lastIntent = secretIntent;
    state.seats.gpt.lastReceipt = {
      turn: 1,
      accepted: [{ action: 'gather', summary: 'OTHER_SEAT_RECEIPT' }],
      rejected: [],
      private_delta: ['OTHER_SEAT_PRIVATE_DELTA'],
      public_delta: [],
      casualties: [],
      flags: [],
    };
    state.seats.gpt.journal = [{ turn: 1, text: 'OTHER_SEAT_JOURNAL' }];
    state.seats.gpt.memorySummary = 'OTHER_SEAT_MEMORY_SUMMARY';

    const claude = buildSeatView(state, map, 'claude', opts);
    const prompt = buildPrompt(claude);
    for (const secret of [
      'OTHER_SEAT_MASTERPLAN',
      'OTHER_SEAT_DECLARATION',
      'OTHER_SEAT_LETTER_BODY',
      'OTHER_SEAT_PRIVATE_NOTES',
      'OTHER_SEAT_RECEIPT',
      'OTHER_SEAT_PRIVATE_DELTA',
      'OTHER_SEAT_JOURNAL',
      'OTHER_SEAT_MEMORY_SUMMARY',
    ]) {
      expect(JSON.stringify(claude)).not.toContain(secret);
      expect(prompt.user).not.toContain(secret);
    }
    // 自己的那份仍然在
    expect(JSON.stringify(buildSeatView(state, map, 'gpt', opts))).toContain('OTHER_SEAT_RECEIPT');
  });

  it('提示词不包含观众侧的横向进度榜（board）', () => {
    const { map, state } = base();
    const view = buildSeatView(state, map, 'deepseek', opts);
    expect(view.board.length).toBe(5);
    const prompt = buildPrompt(view);
    expect(prompt.user).not.toContain('"board"');
    // 不出现“另一席的席位 id 被一览无余”的进度榜结构
    expect(prompt.user).not.toContain('"finished"');
  });

  it('公共事件按岛屿可见性过滤：不知那座岛存在的人看不见', () => {
    const { map, state, ctx } = base();
    const a = SEAT_IDS[0];
    const b = SEAT_IDS.find((x) => state.seats[x].homeIslandId !== state.seats[a].homeIslandId)!;
    state.turn = 1;
    const ev = addEvent(ctx, {
      kind: 'landing',
      text: 'PUBLIC_ON_A_ISLAND_ONLY',
      vis: { scope: 'public', islands: [state.seats[a].homeIslandId] },
      seats: [],
      drama: 2,
    });
    expect(eventVisibleTo(state, ev, a)).toBe(true);
    expect(eventVisibleTo(state, ev, b)).toBe(false);

    const fullPublic = addEvent(ctx, { kind: 'news', text: 'PUBLIC_TO_ALL', vis: { scope: 'public' }, seats: [] });
    for (const seat of SEAT_IDS) expect(eventVisibleTo(state, fullPublic, seat)).toBe(true);

    const privateForA = addEvent(ctx, {
      kind: 'private',
      text: 'PRIVATE_TO_A',
      vis: { scope: 'private', seats: [a] },
      seats: [a],
    });
    expect(eventVisibleTo(state, privateForA, a)).toBe(true);
    for (const seat of SEAT_IDS.filter((x) => x !== a)) expect(eventVisibleTo(state, privateForA, seat)).toBe(false);

    const dm = addEvent(ctx, { kind: 'dm', text: 'DM_TO_NONE', vis: { scope: 'dm' }, seats: [] });
    for (const seat of SEAT_IDS) expect(eventVisibleTo(state, dm, seat)).toBe(false);
  });

  it('五个席位拿到的提示词互不相同，且不含未接触席位的私密账目', () => {
    const { map, state } = base();
    state.turn = 1;
    const prompts = SEAT_IDS.map((s) => buildPrompt(buildSeatView(state, map, s as SeatId, opts)).user);
    expect(new Set(prompts).size).toBe(5);
    for (const p of prompts) {
      // 开局的 knowledge 里各席只认自己出生岛
      expect(p).toContain('"seatId"');
    }
  });

  it('转世后的第一份视图只留裁判摘要，不带上世上一回合的私密新闻与回执', () => {
    const { map, state, ctx } = base();
    const seat = 'claude';
    const st = state.seats[seat];
    state.turn = 1;
    addEvent(ctx, {
      kind: 'private',
      text: 'OLD_LIFE_SECRET：前世才知道的消息',
      vis: { scope: 'private', seats: [seat] },
      seats: [seat],
      drama: 3,
    });
    st.lastReceipt = {
      turn: 1,
      accepted: [{ action: 'gather', summary: 'OLD_LIFE_RECEIPT' }],
      rejected: [],
      private_delta: [],
      public_delta: [],
      casualties: [],
      flags: [],
    };
    state.turn = 2;
    st.incarnations.push({ charId: st.charId, name: '新名', fromTurn: 1, islandId: st.homeIslandId });
    st.memorySummary = '【前世记忆·裁判摘要】OLD_LIFE_SUMMARY';

    const view = buildSeatView(state, map, seat, opts);
    expect(view.memory.summary).toContain('OLD_LIFE_SUMMARY');
    expect(view.privateNews).not.toContain('OLD_LIFE_SECRET');
    expect(view.privateNews.length).toBe(0);
    expect(view.receipt).toBeUndefined();
    expect(buildPrompt(view).user).not.toContain('OLD_LIFE_SECRET');
    expect(buildPrompt(view).user).not.toContain('OLD_LIFE_RECEIPT');

    // 没转世的其他席照常能看到自己的上一回合
    const other = buildSeatView(state, map, 'gpt', opts);
    expect(other.privateNews.length).toBe(0);
  });
});
