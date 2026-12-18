// 结算通用件：回执、在场判定、战力、约定/怨恨/接触/战争。
import { PACT_LABEL, actionLabel } from '../../shared/catalog.ts';
import type { NormalizedAction, PactKind, SeatId, Settlement } from '../../shared/types.ts';
import { RULES } from './rules.ts';
import {
  addEvent,
  controlled,
  hasPresence,
  hasTech,
  newId,
  receipt,
  seatChar,
  seatFaction,
  seatLabel,
  type Ctx,
} from './state.ts';

export function accept(ctx: Ctx, seat: SeatId, a: NormalizedAction, summary: string): void {
  receipt(ctx, seat).accepted.push({ action: a.action, summary });
  ctx.s.seats[seat].stats.accepted++;
}

export function reject(ctx: Ctx, seat: SeatId, a: NormalizedAction, reason: string): void {
  receipt(ctx, seat).rejected.push({ field: a.field, index: a.index, action: a.action, reason });
  ctx.s.seats[seat].stats.rejected++;
}

/** 模型的自由描述，截短后放进事件文字里当剧情素材 */
export function flavor(a: NormalizedAction, max = 40): string {
  const d = a.detail.replace(/\s+/g, ' ').trim();
  if (!d) return '';
  return `（${d.length > max ? `${d.slice(0, max)}…` : d}）`;
}

export function label(a: NormalizedAction): string {
  return actionLabel(a.action);
}

export function seatIslands(ctx: Ctx, seat: SeatId): Set<string> {
  const out = new Set<string>();
  for (const isl of ctx.map.islands) if (hasPresence(ctx.s, seat, isl.id)) out.add(isl.id);
  return out;
}

export function settlementDefense(ctx: Ctx, st: Settlement): number {
  const s = ctx.s;
  let d = st.pop * RULES.combat.popWeight;
  if (st.factionId) {
    const f = s.factions[st.factionId];
    if (f && f.islandId === st.islandId) d += f.soldiers * (hasTech(f, 'bronze') ? RULES.combat.bronze : 1) * 0.6;
  }
  if (st.buildings.includes('wall')) d *= RULES.combat.wall;
  if (st.buildings.includes('watchtower')) d *= RULES.combat.watchtower;
  if (st.fortifiedTurn === s.turn) d *= RULES.combat.fortify;
  return Math.max(3, d);
}

/** 进攻方在某岛上能动用的兵力：本势力在该岛就用兵+部众；否则用停在该岛的船队船员 */
export function attackStrength(ctx: Ctx, seat: SeatId, islandId: string): { a: number; viaExpedition?: string } {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const bronze = hasTech(f, 'bronze') ? RULES.combat.bronze : 1;
  const home = f.islandId === islandId || controlled(s, f.id).some((x) => x.islandId === islandId);
  if (home) return { a: f.soldiers * bronze + f.band * RULES.combat.bandWeight };
  const e = Object.values(s.expeditions).find(
    (x) => x.seat === seat && x.islandId === islandId && (x.status === 'landed' || x.status === 'resident') && !x.detained,
  );
  if (e) return { a: e.crew * 0.6 * bronze, viaExpedition: e.id };
  return { a: 0 };
}

export function ensureContact(ctx: Ctx, a: SeatId, b: SeatId, how: string): boolean {
  if (a === b) return false;
  const s = ctx.s;
  let fresh = false;
  if (!s.seats[a].contacts[b]) {
    s.seats[a].contacts[b] = { since: s.turn, how };
    fresh = true;
  }
  if (!s.seats[b].contacts[a]) {
    s.seats[b].contacts[a] = { since: s.turn, how };
    fresh = true;
  }
  if (fresh) {
    addEvent(ctx, {
      kind: 'contact',
      text: `${seatLabel(s, a)}（${s.seats[a].label}）与 ${seatLabel(s, b)}（${s.seats[b].label}）第一次有了往来：${how}。`,
      vis: { scope: 'private', seats: [a, b] },
      seats: [a, b],
      drama: 2,
      tags: ['first_contact'],
    });
  }
  return fresh;
}

export function addGrievance(ctx: Ctx, victim: SeatId, against: SeatId, reason: string, weight: number): void {
  if (victim === against) return;
  const g = { id: newId(ctx.s, 'G'), victim, against, reason, weight, turn: ctx.s.turn, resolved: false };
  ctx.s.grievances[g.id] = g;
  addEvent(ctx, {
    kind: 'grievance',
    text: `${ctx.s.seats[victim].label} 对 ${ctx.s.seats[against].label} 记下一笔怨恨：${reason}（分量 ${weight}）。`,
    vis: { scope: 'private', seats: [victim] },
    seats: [victim, against],
    drama: 1,
  });
}

export function grievanceSum(ctx: Ctx, victim: SeatId, against: SeatId): number {
  return Object.values(ctx.s.grievances)
    .filter((g) => g.victim === victim && g.against === against && !g.resolved)
    .reduce((sum, g) => sum + g.weight, 0);
}

export function activeTreaty(ctx: Ctx, a: SeatId, b: SeatId, kinds: PactKind[]) {
  return Object.values(ctx.s.treaties).find(
    (t) => t.status === 'active' && t.parties.includes(a) && t.parties.includes(b) && kinds.includes(t.kind),
  );
}

export function breakTreatyBy(ctx: Ctx, treatyId: string, breaker: SeatId, why: string): void {
  const s = ctx.s;
  const t = s.treaties[treatyId];
  if (!t || t.status !== 'active') return;
  t.status = 'broken';
  t.brokenBy = breaker;
  t.brokenTurn = s.turn;
  const victim = t.parties[0] === breaker ? t.parties[1] : t.parties[0];
  s.seats[breaker].reputation += RULES.rep.breakTreaty;
  addGrievance(ctx, victim, breaker, `撕毁「${PACT_LABEL[t.kind]}」${why}`, t.kind === 'marriage' || t.kind === 'hostage' ? 30 : 20);
  addEvent(ctx, {
    kind: 'treaty_broken',
    text: `${seatLabel(s, breaker)} 撕毁了与 ${seatLabel(s, victim)} 的「${PACT_LABEL[t.kind]}」${why}。`,
    vis: t.public ? { scope: 'public', islands: [islandOfSeat(ctx, breaker), islandOfSeat(ctx, victim)] } : { scope: 'private', seats: [breaker, victim] },
    seats: [breaker, victim],
    drama: 3,
    pos: seatPos(ctx, victim),
    fx: { kind: 'stamp', label: '毁约', color: s.seats[breaker].color },
    tags: ['betrayal'],
  });
}

export function atWar(ctx: Ctx, a: SeatId, b: SeatId): boolean {
  return Object.values(ctx.s.wars).some((w) => w.status === 'active' && ((w.a === a && w.b === b) || (w.a === b && w.b === a)));
}

export function startWar(ctx: Ctx, attacker: SeatId, defender: SeatId, how: string): void {
  const s = ctx.s;
  if (atWar(ctx, attacker, defender)) return;
  const justified = grievanceSum(ctx, attacker, defender) >= RULES.war.casusBelli;
  for (const t of Object.values(s.treaties)) {
    if (t.status === 'active' && t.parties.includes(attacker) && t.parties.includes(defender) && (t.kind === 'non_aggression' || t.kind === 'alliance' || t.kind === 'peace')) {
      breakTreatyBy(ctx, t.id, attacker, '（兵戎相见）');
    }
  }
  if (!justified) {
    s.seats[attacker].reputation += RULES.war.unjustRep;
    addGrievance(ctx, defender, attacker, '无端兴兵', RULES.war.unjustGrievance);
  }
  const w = { id: newId(s, 'W'), a: attacker, b: defender, startTurn: s.turn, justified, status: 'active' as const };
  s.wars[w.id] = w;
  ensureContact(ctx, attacker, defender, '兵戎相见');
  addEvent(ctx, {
    kind: 'war',
    text: `${seatLabel(s, attacker)}（${s.seats[attacker].label}）${how}，与 ${seatLabel(s, defender)}（${s.seats[defender].label}）进入战争状态${justified ? '——此前积怨已深，师出有名' : '——并无足够前怨，群岛视之为不义之战'}。`,
    vis: { scope: 'public', islands: [islandOfSeat(ctx, attacker), islandOfSeat(ctx, defender)] },
    seats: [attacker, defender],
    drama: 3,
    pos: seatPos(ctx, defender),
    fx: { kind: 'stamp', label: '宣战', color: '#c23b22' },
    tags: justified ? ['war_justified'] : ['war_unjust'],
  });
  for (const ally of Object.values(s.treaties)) {
    if (ally.status === 'active' && ally.kind === 'alliance' && ally.parties.includes(defender)) {
      const other = ally.parties[0] === defender ? ally.parties[1] : ally.parties[0];
      if (other !== attacker)
        addEvent(ctx, {
          kind: 'alliance_call',
          text: `盟友 ${seatLabel(s, defender)} 遭 ${seatLabel(s, attacker)} 兴兵，按「防御同盟」之约向你求援。`,
          vis: { scope: 'private', seats: [other] },
          seats: [other, defender, attacker],
          drama: 2,
        });
    }
  }
}

export function islandOfSeat(ctx: Ctx, seat: SeatId): string {
  return seatChar(ctx.s, seat)?.islandId ?? ctx.s.seats[seat].homeIslandId;
}

export function seatPos(ctx: Ctx, seat: SeatId) {
  const c = seatChar(ctx.s, seat);
  if (!c) return undefined;
  if (c.settlementId && ctx.s.settlements[c.settlementId]) return ctx.s.settlements[c.settlementId].pos;
  return ctx.map.regions[c.regionId]?.center;
}

/** 势力在某岛上拥有的聚落（含都城） */
export function ownedOnIsland(ctx: Ctx, factionId: string, islandId: string): Settlement[] {
  return controlled(ctx.s, factionId).filter((x) => x.islandId === islandId);
}
