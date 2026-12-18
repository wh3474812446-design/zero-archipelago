// 一回合的统一结算：五家意图都收集完以后才调用这里。
// 负责：应用动作 -> 同时提议握手 -> 清剿合兵 -> 送信/宣言 -> 远航/回报 -> 世界年度推进
// -> 接触/进度/终局 -> 回执与手记。这里只依赖真实状态，不读玩家原始回复。
import { Rng } from '../../shared/rng.ts';
import {
  SEAT_IDS,
  type GameState,
  type Letter,
  type NormalizedAction,
  type NormalizedIntent,
  type Rejection,
  type SeatId,
} from '../../shared/types.ts';
import { RULES } from './rules.ts';
import { accept, reject } from './act.ts';
import {
  doBefriend,
  doBuild,
  doDesignateHeir,
  doFoundPolity,
  doGather,
  doGovern,
  doMarry,
  doMentor,
  doRecruit,
  doResearch,
  doRest,
  doTravel,
} from './act-home.ts';
import {
  doBreakTreaty,
  doDemand,
  doExpel,
  doNegotiate,
  doPropose,
  doRespond,
  doShareMap,
  doTrade,
  resolveHandshakes,
} from './act-diplomacy.ts';
import {
  doAssassinate,
  doAttack,
  doDeclareWar,
  doFortify,
  doIncite,
  doRaid,
  doSpy,
  doTrain,
  resolveSuppress,
} from './act-military.ts';
import { doBuildBoat, doExcavate, doObserve, doRecall, doScout, doVoyage } from './act-explore.ts';
import { advanceExpeditions, deliverReports } from './voyage.ts';
import { worldTick } from './world.ts';
import { checkProgress, checkSeasonEnd, detectContacts } from './progress.ts';
import { emptyReceipt, hasTech, newId, receipt, seatChar, type Ctx } from './state.ts';

export const ACTION_HANDLERS: Record<string, (ctx: Ctx, seat: SeatId, a: NormalizedAction) => void> = {
  travel: doTravel,
  befriend: doBefriend,
  marry: doMarry,
  mentor: doMentor,
  designate_heir: doDesignateHeir,
  rest: doRest,
  gather: doGather,
  build: doBuild,
  recruit: doRecruit,
  research: doResearch,
  govern: doGovern,
  found_polity: doFoundPolity,
  negotiate: doNegotiate,
  trade: doTrade,
  propose: doPropose,
  respond: doRespond,
  break_treaty: doBreakTreaty,
  demand: doDemand,
  share_map: doShareMap,
  expel: doExpel,
  train: doTrain,
  fortify: doFortify,
  raid: doRaid,
  attack: doAttack,
  declare_war: doDeclareWar,
  spy: doSpy,
  assassinate: doAssassinate,
  incite: doIncite,
  scout: doScout,
  observe: doObserve,
  excavate: doExcavate,
  build_boat: doBuildBoat,
  voyage: doVoyage,
  recall: doRecall,
};

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export interface SettleInput {
  /** 通过校验的意图；失败或没提交的席位可以缺省。 */
  intents: Partial<Record<SeatId, NormalizedIntent>>;
  /** 意图校验阶段驳回的条目（字段/序号/原因）。 */
  rejected?: Partial<Record<SeatId, Rejection[]>>;
  /** 没有拿到可读意图的席位 -> 原因。会写进该席的裁判回执。 */
  failures?: Partial<Record<SeatId, string>>;
}

/** 回合开始前：把上一回合在途的信件送达或遗失。用 state.rng 并写回，保证可复现。 */
export function deliverDueLetters(s: GameState): void {
  const rng = new Rng(s.rng);
  for (const l of Object.values(s.letters)) {
    if (l.status !== 'in_transit' || l.deliverTurn > s.turn) continue;
    const f = s.factions[s.seats[l.from].factionId];
    const lose = hasTech(f, 'writing') ? RULES.letters.loseWriting : RULES.letters.loseNoEnvoy;
    l.status = rng.chance(lose) ? 'lost' : 'delivered';
  }
  s.rng = rng.state;
}

function declare(ctx: Ctx, intents: Partial<Record<SeatId, NormalizedIntent>>): void {
  const s = ctx.s;
  for (const seat of SEAT_IDS) {
    const it = intents[seat];
    if (!it) continue;
    if (it.publicName) s.seats[seat].publicName = it.publicName;
    if (it.declaration) {
      const c = seatChar(s, seat);
      s.declarations.push({ turn: s.turn, seat, text: it.declaration, islandId: c?.islandId ?? '' });
    }
  }
}

function sendLetters(ctx: Ctx, intents: Partial<Record<SeatId, NormalizedIntent>>): void {
  const s = ctx.s;
  for (const seat of SEAT_IDS) {
    const it = intents[seat];
    if (!it) continue;
    for (const letter of it.letters) {
      const l: Letter = {
        id: newId(s, 'L'),
        turn: s.turn,
        from: seat,
        to: letter.to,
        body: letter.body,
        via: '信使',
        status: 'in_transit',
        deliverTurn: s.turn + 1,
      };
      s.letters[l.id] = l;
      s.seats[seat].stats.letters += 1;
      accept(
        ctx,
        seat,
        { field: 'intent_diplomacy', index: 0, action: 'letter', detail: '', params: {} },
        `致 ${s.seats[letter.to].label} 的密信已托人送出（一回合后送达）`,
      );
    }
  }
}

function applyActions(ctx: Ctx, intents: Partial<Record<SeatId, NormalizedIntent>>): void {
  const suppressList: { seat: SeatId; a: NormalizedAction }[] = [];
  for (const seat of SEAT_IDS) {
    const it = intents[seat];
    if (!it) continue;
    for (const a of it.actions) {
      if (a.action === 'suppress') {
        // 同回合多家打同一威胁要合兵计算，等所有普通动作都执行完再统一处理
        suppressList.push({ seat, a });
        continue;
      }
      const fn = ACTION_HANDLERS[a.action];
      if (!fn) {
        reject(ctx, seat, a, `没有对应的结算规则：${a.action}`);
        continue;
      }
      try {
        fn(ctx, seat, a);
      } catch (e) {
        // 单个动作结算抛错不应拖垮整回合；但必须写进该席回执，不能吞掉
        reject(ctx, seat, a, `裁定失败：${errText(e)}`);
        console.error(`[settle] ${seat} 的 ${a.action} 抛出异常`, e);
      }
    }
  }
  if (suppressList.length) {
    try {
      resolveSuppress(ctx, suppressList);
    } catch (e) {
      for (const { seat, a } of suppressList) reject(ctx, seat, a, `清剿裁定失败：${errText(e)}`);
      console.error('[settle] resolveSuppress 抛出异常', e);
    }
  }
}

/**
 * 应用已收齐的意图，推进这一年。调用方负责设置 phase=resolving / ctx.receipts 等。
 * 返回本回合内发生过转世的席位。
 */
export function settleTurn(ctx: Ctx, input: SettleInput): { reincarnated: SeatId[] } {
  const s = ctx.s;
  const beforeChar = new Map<SeatId, string>(SEAT_IDS.map((x) => [x, s.seats[x].charId]));
  const { intents, rejected = {}, failures = {} } = input;

  // 先建回执：意图校验阶段的驳回、没提交可读意图的原因，都要留痕
  for (const seat of SEAT_IDS) {
    const rc = receipt(ctx, seat);
    const rej = rejected[seat];
    if (rej?.length) {
      rc.rejected.push(...rej);
      s.seats[seat].stats.rejected += rej.length;
    }
    if (failures[seat]) {
      rc.rejected.push({
        field: 'intent_domestic',
        index: 0,
        action: '（未提交）',
        reason: `没有可用的意图：${failures[seat]}`.slice(0, 500),
      });
      s.seats[seat].stats.rejected += 1;
    }
    if (intents[seat]) s.seats[seat].lastIntent = intents[seat];
    else s.seats[seat].lastIntent = undefined;
  }

  declare(ctx, intents);
  applyActions(ctx, intents);
  sendLetters(ctx, intents);

  resolveHandshakes(ctx);
  advanceExpeditions(ctx);
  deliverReports(ctx);
  worldTick(ctx);
  detectContacts(ctx);
  checkProgress(ctx);
  checkSeasonEnd(ctx);

  const reincarnated: SeatId[] = [];
  for (const seat of SEAT_IDS) {
    const rc = ctx.receipts[seat] ?? emptyReceipt(s.turn);
    const st = s.seats[seat];
    if (beforeChar.get(seat) !== st.charId) {
      // 这个人这一回合换了身体：前世的意图和回执不再留给他，只留裁判写的 memorySummary
      reincarnated.push(seat);
      st.lastReceipt = undefined;
      st.lastIntent = undefined;
      st.journal = [];
      continue;
    }
    st.lastReceipt = rc;
    if (rc.accepted.length || rc.private_delta.length) {
      const bits = [...rc.accepted.slice(0, 2).map((x) => x.summary), ...rc.private_delta.slice(0, 2)];
      const text = bits.join('；').slice(0, 300);
      if (text) st.journal.push({ turn: s.turn, text });
      if (st.journal.length > 24) st.journal = st.journal.slice(-24);
    }
  }
  s.rng = ctx.rng.state;
  return { reincarnated };
}
