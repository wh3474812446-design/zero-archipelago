// 终局进度（方案 §4.1）：知存在 + 登陆；里程碑；赛季结束与排名。
import { SEAT_IDS, type SeatId } from '../../shared/types.ts';
import { addGrievance, ensureContact } from './act.ts';
import { milestoneOnce } from './act-home.ts';
import { addEvent, bearingBetween, controlled, people, privateNote, seatChar, seatLabel, type Ctx } from './state.ts';

export function confirmIsland(ctx: Ctx, seat: SeatId, islandId: string, source: string): boolean {
  const s = ctx.s;
  const st = s.seats[seat];
  const k = st.knowledge[islandId];
  if (!k) return false;
  const isl = ctx.islands.get(islandId)!;
  if (k.falseFrom && k.level < 3) {
    const liar = k.falseFrom;
    k.falseFrom = undefined;
    addGrievance(ctx, seat, liar, `伪造「${isl.name}」的星图`, 20);
    privateNote(ctx, seat, `「${isl.name}」的真实方位和 ${s.seats[liar].label} 给你的星图对不上——那张图是假的。`, { kind: 'deceit', drama: 3 });
  }
  if (k.level >= 3) return false;
  k.level = 3;
  k.confirmedTurn = s.turn;
  const home = ctx.islands.get(seatChar(s, seat).islandId)!;
  k.bearing = bearingBetween(home.center, isl.center);
  k.heardTurn ??= s.turn;
  k.sources.push(source);
  return true;
}

export function creditLanding(ctx: Ctx, seat: SeatId, islandId: string, personal: boolean): boolean {
  const s = ctx.s;
  const st = s.seats[seat];
  const k = st.knowledge[islandId];
  if (!k || k.landed) return false;
  if (ctx.cfg.landingRule === 'personal' && !personal) return false;
  k.landed = true;
  k.landedTurn = s.turn;
  return true;
}

export function contactOneWay(ctx: Ctx, seat: SeatId, other: SeatId, how: string): void {
  const s = ctx.s;
  if (seat === other) return;
  if (s.seats[other].contacts[seat] && !s.seats[seat].contacts[other]) {
    // 对方早已知道我们，这次轮到我们知道对方——双方都有了
    ensureContact(ctx, seat, other, how);
    return;
  }
  if (!s.seats[seat].contacts[other]) s.seats[seat].contacts[other] = { since: s.turn, how };
}

/** 同区域相遇、在已探明区域里看到他席聚落 → 接触 */
export function detectContacts(ctx: Ctx): void {
  const s = ctx.s;
  for (const a of SEAT_IDS) {
    const ca = seatChar(s, a);
    if (!ca?.alive || ca.away) continue;
    for (const b of SEAT_IDS) {
      if (a >= b) continue;
      const cb = seatChar(s, b);
      if (!cb?.alive || cb.away) continue;
      if (ca.regionId === cb.regionId) ensureContact(ctx, a, b, `${ctx.map.regions[ca.regionId].name}相遇`);
    }
    const explored = new Set(s.seats[a].explored);
    for (const b of SEAT_IDS) {
      if (a === b || s.seats[a].contacts[b]) continue;
      const fb = s.factions[s.seats[b].factionId];
      if (controlled(s, fb.id).some((x) => explored.has(x.regionId) && x.islandId === ca.islandId)) contactOneWay(ctx, a, b, '见到对方的聚落');
    }
  }
}

export function seatProgress(ctx: Ctx, seat: SeatId): { known: number; landed: number } {
  const st = ctx.s.seats[seat];
  const others = ctx.map.islands.filter((i) => i.kind === 'main' && i.id !== st.homeIslandId);
  return {
    known: others.filter((i) => (st.knowledge[i.id]?.level ?? 0) >= 3).length,
    landed: others.filter((i) => st.knowledge[i.id]?.landed && (st.knowledge[i.id]?.level ?? 0) >= 3).length,
  };
}

export function checkProgress(ctx: Ctx): void {
  const s = ctx.s;
  for (const seat of SEAT_IDS) {
    const st = s.seats[seat];
    const p = seatProgress(ctx, seat);
    if (p.landed >= 2) milestoneOnce(ctx, 'half_progress', seat, `${seatLabel(s, seat)}（${st.label}）已登陆两座外岛——四岛进度过半`);
    if (p.landed >= 1) milestoneOnce(ctx, 'first_landing', seat, `${seatLabel(s, seat)}（${st.label}）完成群岛第一次被承认的外岛登陆`);
    if (!st.finishedTurn && p.known >= 4 && p.landed >= 4) {
      st.finishedTurn = s.turn;
      const c = seatChar(s, seat);
      addEvent(ctx, {
        kind: 'finish',
        text: `${seatLabel(s, seat)}（${st.label}）确认并登陆了另外四座主岛——达成本季终局！`,
        vis: { scope: 'public' },
        seats: [seat],
        pos: c ? (c.settlementId ? s.settlements[c.settlementId]?.pos : ctx.map.regions[c.regionId].center) : undefined,
        drama: 3,
        fx: { kind: 'stamp', label: '终局', color: st.color },
        milestone: 'finish',
      });
      milestoneOnce(ctx, 'first_finish', seat, `${seatLabel(s, seat)}（${st.label}）第一个达成终局：四岛皆知、四岛皆登`);
    }
  }
}

export function ranking(ctx: Ctx): SeatId[] {
  const s = ctx.s;
  return [...SEAT_IDS].sort((a, b) => {
    const fa = s.seats[a].finishedTurn ?? Infinity;
    const fb = s.seats[b].finishedTurn ?? Infinity;
    if (fa !== fb) return fa - fb;
    const pa = seatProgress(ctx, a);
    const pb = seatProgress(ctx, b);
    if (pa.landed !== pb.landed) return pb.landed - pa.landed;
    if (pa.known !== pb.known) return pb.known - pa.known;
    return people(s, s.factions[s.seats[b].factionId]) - people(s, s.factions[s.seats[a].factionId]);
  });
}

export function checkSeasonEnd(ctx: Ctx): boolean {
  const s = ctx.s;
  const allDone = SEAT_IDS.every((x) => s.seats[x].finishedTurn);
  if (!allDone && s.turn < s.maxTurns) return false;
  const rank = ranking(ctx);
  s.ended = { turn: s.turn, reason: allDone ? '五家全部达成终局' : `已到第 ${s.maxTurns} 年（回合上限）`, ranking: rank };
  addEvent(ctx, {
    kind: 'season_end',
    text: `本季结束（${s.ended.reason}）。名次：${rank.map((x, i) => `${i + 1}. ${s.seats[x].label}`).join('　')}`,
    vis: { scope: 'public' },
    seats: rank,
    drama: 3,
    milestone: 'season_end',
  });
  return true;
}
