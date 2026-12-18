// 引擎通用工具：上下文、id、事件、资源、人物与势力查询。
import { dirFromVec, dist, pointInPoly } from '../../shared/geom.ts';
import type { Rng } from '../../shared/rng.ts';
import {
  RES_KEYS,
  type Character,
  type Dir8,
  type Faction,
  type GameEvent,
  type GameState,
  type IslandStatic,
  type Receipt,
  type RegionStatic,
  type Res,
  type ResKey,
  type SeatId,
  type Settlement,
  type Vec2,
  type WorldMap,
} from '../../shared/types.ts';
import type { GameConfig } from '../config.ts';

export interface Ctx {
  s: GameState;
  map: WorldMap;
  rng: Rng;
  cfg: GameConfig;
  receipts: Partial<Record<SeatId, Receipt>>;
  islands: Map<string, IslandStatic>;
}

export function makeIslandIndex(map: WorldMap): Map<string, IslandStatic> {
  return new Map(map.islands.map((i) => [i.id, i]));
}

export function newId(s: GameState, prefix: string): string {
  s.nextId += 1;
  return `${prefix}${s.nextId}`;
}

export function emptyReceipt(turn: number): Receipt {
  return { turn, accepted: [], rejected: [], private_delta: [], public_delta: [], casualties: [], flags: [] };
}

export function receipt(ctx: Ctx, seat: SeatId): Receipt {
  return (ctx.receipts[seat] ??= emptyReceipt(ctx.s.turn));
}

export function addEvent(ctx: Ctx, e: Omit<GameEvent, 'id' | 'turn' | 'year' | 'drama'> & { drama?: number }): GameEvent {
  const ev: GameEvent = { id: newId(ctx.s, 'V'), turn: ctx.s.turn, year: ctx.s.year, drama: e.drama ?? 0, ...e };
  ctx.s.events.push(ev);
  return ev;
}

/** 给某席私密回执写一句结果，同时记为私密事件（只该席可见） */
export function privateNote(
  ctx: Ctx,
  seat: SeatId,
  text: string,
  extra: Partial<Omit<GameEvent, 'id' | 'turn' | 'year' | 'text' | 'vis'>> = {},
): void {
  receipt(ctx, seat).private_delta.push(text);
  addEvent(ctx, { kind: extra.kind ?? 'private', text, vis: { scope: 'private', seats: [seat] }, seats: [seat], ...extra });
}

// ───────────── 资源 ─────────────

export function zeroRes(): Res {
  return { food: 0, wood: 0, stone: 0, ore: 0, shells: 0 };
}

export function canAfford(have: Res, cost: Partial<Res>): boolean {
  return RES_KEYS.every((k) => (cost[k] ?? 0) <= have[k] + 1e-9);
}

export function pay(have: Res, cost: Partial<Res>): void {
  for (const k of RES_KEYS) have[k] -= cost[k] ?? 0;
}

export function gain(have: Res, g: Partial<Res>, mul = 1): void {
  for (const k of RES_KEYS) have[k] += (g[k] ?? 0) * mul;
}

export function shortfall(have: Res, cost: Partial<Res>): string {
  const lack: string[] = [];
  const label: Record<ResKey, string> = { food: '粮', wood: '木', stone: '石', ore: '矿', shells: '贝' };
  for (const k of RES_KEYS) {
    const need = cost[k] ?? 0;
    if (need > have[k] + 1e-9) lack.push(`${label[k]}差${Math.ceil(need - have[k])}`);
  }
  return lack.join('、');
}

/** 资源估值（用于 NPC 交易、赠礼） */
export const RES_VALUE: Record<ResKey, number> = { food: 1, wood: 1.2, stone: 1.5, ore: 3, shells: 2.5 };

export function resValue(r: Partial<Res>): number {
  return RES_KEYS.reduce((sum, k) => sum + (r[k] ?? 0) * RES_VALUE[k], 0);
}

export function sanitizeRes(raw: unknown): Partial<Res> | null {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const out: Partial<Res> = {};
  const alias: Record<string, ResKey> = {
    food: 'food',
    粮: 'food',
    粮食: 'food',
    fish: 'food',
    wood: 'wood',
    木: 'wood',
    木材: 'wood',
    stone: 'stone',
    石: 'stone',
    石料: 'stone',
    ore: 'ore',
    矿: 'ore',
    矿石: 'ore',
    铜: 'ore',
    shells: 'shells',
    shell: 'shells',
    贝: 'shells',
    贝壳: 'shells',
  };
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = alias[k];
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    if (!key || !Number.isFinite(n) || n < 0) continue;
    out[key] = (out[key] ?? 0) + Math.min(5000, Math.floor(n));
  }
  return out;
}

// ───────────── 人物 / 势力 ─────────────

export function age(s: GameState, c: Character): number {
  return s.year - c.born;
}

export function seatChar(s: GameState, seat: SeatId): Character {
  return s.chars[s.seats[seat].charId];
}

export function seatFaction(s: GameState, seat: SeatId): Faction {
  return s.factions[s.seats[seat].factionId];
}

export function controlled(s: GameState, factionId: string): Settlement[] {
  return Object.values(s.settlements).filter((x) => x.factionId === factionId);
}

export function people(s: GameState, f: Faction): number {
  return f.band + controlled(s, f.id).reduce((sum, x) => sum + x.pop, 0);
}

export function factionMembers(s: GameState, factionId: string): Character[] {
  return Object.values(s.chars).filter((c) => c.alive && c.factionId === factionId);
}

export function bond(a: Character, b: Character): number {
  return a.bonds[b.id] ?? 0;
}

export function addBond(a: Character, b: Character, delta: number): void {
  a.bonds[b.id] = Math.max(-100, Math.min(100, (a.bonds[b.id] ?? 0) + delta));
  b.bonds[a.id] = Math.max(-100, Math.min(100, (b.bonds[a.id] ?? 0) + delta));
}

export function attitude(st: Settlement, seat: SeatId): number {
  return st.attitude[seat] ?? 0;
}

export function addAttitude(st: Settlement, seat: SeatId, delta: number): void {
  st.attitude[seat] = Math.max(-100, Math.min(100, Math.round((st.attitude[seat] ?? 0) + delta)));
}

export function hasTech(f: Faction, t: Faction['techs'][number]): boolean {
  return f.techs.includes(t);
}

export function factionHasBuilding(s: GameState, f: Faction, b: Settlement['buildings'][number]): boolean {
  return controlled(s, f.id).some((x) => x.buildings.includes(b));
}

/** 势力兵力（进攻用） */
export function strength(s: GameState, f: Faction): number {
  const bronze = hasTech(f, 'bronze') ? 1.5 : 1;
  return (f.soldiers * bronze + f.band * 0.2) | 0;
}

// ───────────── 地图 ─────────────

export function region(map: WorldMap, id: string): RegionStatic {
  const r = map.regions[id];
  if (!r) throw new Error(`未知区域 ${id}`);
  return r;
}

export function islandOf(ctx: Ctx, id: string): IslandStatic {
  const isl = ctx.islands.get(id);
  if (!isl) throw new Error(`未知岛屿 ${id}`);
  return isl;
}

export function bearingBetween(a: Vec2, b: Vec2): Dir8 {
  return dirFromVec(b.x - a.x, b.y - a.y);
}

export function isOnLand(isl: IslandStatic, p: Vec2): boolean {
  return isl.coast.some((ring) => pointInPoly(p.x, p.y, ring));
}

/** 从岛心沿方向向外找海上一点（停船、商船靠港用） */
export function offshorePoint(isl: IslandStatic, toward: Vec2, margin = 26): Vec2 {
  const dx = toward.x - isl.center.x;
  const dy = toward.y - isl.center.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  for (let d = 0; d < isl.radius * 2.2; d += 6) {
    const p = { x: toward.x + ux * d, y: toward.y + uy * d };
    if (!isOnLand(isl, p)) return { x: p.x + ux * margin, y: p.y + uy * margin };
  }
  return { x: isl.center.x + ux * isl.radius * 1.3, y: isl.center.y + uy * isl.radius * 1.3 };
}

/** 选岛上面向某点的沿海区域（登陆点） */
export function landingRegion(ctx: Ctx, islandId: string, from: Vec2): RegionStatic {
  const isl = islandOf(ctx, islandId);
  const regs = isl.regionIds.map((id) => ctx.map.regions[id]);
  const coastal = regs.filter((r) => r.coastal);
  const pool = coastal.length ? coastal : regs;
  let best = pool[0];
  let bd = Infinity;
  for (const r of pool) {
    const d = dist(r.center, from);
    if (d < bd) {
      bd = d;
      best = r;
    }
  }
  return best;
}

export function settlementInRegion(s: GameState, regionId: string): Settlement | undefined {
  return Object.values(s.settlements).find((x) => x.regionId === regionId);
}

export function charPos(s: GameState, map: WorldMap, c: Character): Vec2 {
  if (c.away) {
    const e = s.expeditions[c.away];
    if (e) return e.pos;
  }
  if (c.settlementId && s.settlements[c.settlementId]) return s.settlements[c.settlementId].pos;
  return map.regions[c.regionId].center;
}

export function seatsOnIsland(s: GameState, islandId: string): SeatId[] {
  return (Object.keys(s.seats) as SeatId[]).filter((id) => {
    const c = s.chars[s.seats[id].charId];
    if (c && c.alive && !c.away && c.islandId === islandId) return true;
    const f = s.factions[s.seats[id].factionId];
    return f && controlled(s, f.id).some((x) => x.islandId === islandId);
  });
}

/** 某席在某岛上是否“有人”（本人、控制的聚落、停驻的船队/使节） */
export function hasPresence(s: GameState, seat: SeatId, islandId: string): boolean {
  if (seatsOnIsland(s, islandId).includes(seat)) return true;
  return Object.values(s.expeditions).some(
    (e) => e.seat === seat && (e.status === 'landed' || e.status === 'resident') && e.islandId === islandId,
  );
}

export function seatLabel(s: GameState, seat: SeatId): string {
  const st = s.seats[seat];
  const c = s.chars[st.charId];
  return st.publicName || c?.name || st.label;
}

export function round1(n: number): number {
  return Math.round(n * 10) / 10;
}
