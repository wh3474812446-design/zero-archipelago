// 每席视图（方案 §8.3）：只含公共层 + 本席私密层。提示词与模拟玩家都只读这个，保证信息对等、不串台。
import { FIELD_LIMIT } from '../../shared/catalog.ts';
import { eventVisibleTo } from '../../shared/visibility.ts';
import {
  SEAT_IDS,
  type Biome,
  type Dir8,
  type ExpeditionPurpose,
  type GameState,
  type Grievance,
  type IntentField,
  type PactKind,
  type Receipt,
  type RegionFeature,
  type Res,
  type SeatId,
  type SettlementKind,
  type SpecialtyKey,
  type TechId,
  type WorldMap,
} from '../../shared/types.ts';
import { RULES } from './rules.ts';
import { age, attitude, controlled, hasPresence, people } from './state.ts';

export interface SettlementView {
  id: string;
  name: string;
  kind: SettlementKind;
  regionId: string;
  regionName: string;
  islandId: string;
  pop: number;
  /** me / npc / seat:<id> / polity:<名号> */
  owner: string;
  attitude: number;
  loyalty?: number;
  buildings: string[];
  leader?: string;
  siege?: { by: string; progress: number };
}

export interface RegionView {
  id: string;
  name: string;
  islandId: string;
  biome: Biome;
  coastal: boolean;
  res: { food: number; fish: number; wood: number; stone: number; ore: number };
  feature?: RegionFeature;
  ruinsLeft?: number;
  settlementId?: string;
  neighbors: string[];
}

export interface PersonView {
  id: string;
  name: string;
  sex: 'm' | 'f';
  age: number;
  role: string;
  bond: number;
  married: boolean;
  mine: boolean;
  regionId: string;
  seat?: SeatId;
}

export interface ExpeditionView {
  id: string;
  name: string;
  leader: string;
  personal: boolean;
  status: string;
  purpose: ExpeditionPurpose;
  crew: number;
  boats: { canoe: number; sail: number };
  supplies: number;
  target: string;
  islandId?: string;
  regionId?: string;
  host?: SeatId;
}

export interface SeatView {
  turn: number;
  year: number;
  maxTurns: number;
  seatId: SeatId;
  goal: string | null;
  landingRule: 'named-party' | 'personal';
  me: {
    charId: string;
    name: string;
    sex: 'm' | 'f';
    age: number;
    role: string;
    islandId: string;
    islandName: string;
    regionId: string;
    regionName: string;
    settlementId?: string;
    settlementName?: string;
    health: number;
    incarnation: number;
    isChild: boolean;
    away?: string;
    spouse?: { id: string; name: string };
    heir?: { id: string; name: string };
    children: { id: string; name: string; age: number }[];
  };
  faction: {
    id: string;
    name?: string;
    kind?: string;
    band: number;
    soldiers: number;
    people: number;
    res: Res;
    techs: TechId[];
    research?: { tech: TechId; progress: number };
    boats: { canoe: number; sail: number };
    prestige: number;
    reputation: number;
    capitalId?: string;
    baseRegionId: string;
    settlements: SettlementView[];
    members: PersonView[];
    upkeep: number;
  };
  islands: {
    id: string;
    name?: string;
    kind: 'main' | 'islet';
    level: number;
    bearing?: Dir8;
    landed: boolean;
    fragments: number;
    isHome: boolean;
    here: boolean;
    specialty?: SpecialtyKey;
  }[];
  regions: RegionView[];
  frontier: { id: string; name: string; islandId: string }[];
  settlements: SettlementView[];
  people: PersonView[];
  contacts: { seat: SeatId; name: string; since: number; how: string }[];
  expeditions: ExpeditionView[];
  foreignShips: { id: string; seat?: SeatId; name: string; regionName: string; purpose: ExpeditionPurpose; status: string }[];
  threats: { id: string; kind: 'pirates' | 'guardians'; name: string; islandId: string; regionId: string; regionName: string; strength: number }[];
  merchants: { id: string; name: string; captain: string; islandId: string }[];
  diplomacy: {
    incoming: { id: string; from: SeatId; kind: PactKind; terms: string; public: boolean; give: Partial<Res>; want: Partial<Res>; turn: number }[];
    outgoing: { id: string; to: SeatId; kind: PactKind; status: string; turn: number }[];
    treaties: { id: string; kind: PactKind; with: SeatId; terms: string; public: boolean; since: number }[];
    wars: { id: string; with: SeatId; since: number; justified: boolean }[];
    myGrievances: Grievance[];
    againstMe: Grievance[];
  };
  board: { seat: SeatId; publicName: string; known: number; landed: number; finished?: number }[];
  publicNews: string[];
  privateNews: string[];
  letters: { from: SeatId; body: string; turn: number }[];
  receipt?: Receipt;
  memory: { summary?: string; journal: { turn: number; text: string }[] };
  limits: Record<IntentField, number>;
}

export function buildSeatView(s: GameState, map: WorldMap, seatId: SeatId, opts: { revealGoal: boolean; landingRule: 'named-party' | 'personal' }): SeatView {
  const seat = s.seats[seatId];
  const me = s.chars[seat.charId];
  const f = s.factions[seat.factionId];
  const explored = new Set(seat.explored);
  const islandById = new Map(map.islands.map((i) => [i.id, i]));

  const ownerOf = (factionId?: string): string => {
    if (!factionId) return 'npc';
    if (factionId === f.id) return 'me';
    const of = s.factions[factionId];
    if (!of) return 'npc';
    if (of.seat) return `seat:${of.seat}`;
    return `polity:${of.name ?? '无主旧邦'}`;
  };
  const stView = (st: GameState['settlements'][string]): SettlementView => ({
    id: st.id,
    name: st.name,
    kind: st.kind,
    regionId: st.regionId,
    regionName: map.regions[st.regionId].name,
    islandId: st.islandId,
    pop: Math.round(st.pop),
    owner: ownerOf(st.factionId),
    attitude: attitude(st, seatId),
    loyalty: st.factionId === f.id ? Math.round(st.loyalty) : undefined,
    buildings: [...st.buildings],
    leader: st.leaderId && s.chars[st.leaderId]?.alive ? s.chars[st.leaderId].name : undefined,
    siege: st.siege ? { by: ownerOf(st.siege.factionId), progress: Math.round(st.siege.progress) } : undefined,
  });

  const mySettlements = controlled(s, f.id).map(stView);
  const visibleSettlements = Object.values(s.settlements)
    .filter((st) => explored.has(st.regionId) || st.factionId === f.id)
    .map(stView);

  const personView = (c: GameState['chars'][string]): PersonView => ({
    id: c.id,
    name: c.name,
    sex: c.sex,
    age: age(s, c),
    role: c.role,
    bond: me ? Math.round(me.bonds[c.id] ?? 0) : 0,
    married: !!c.spouseId,
    mine: c.factionId === f.id,
    regionId: c.regionId,
    seat: c.seat,
  });

  const members = Object.values(s.chars)
    .filter((c) => c.alive && c.factionId === f.id && c.id !== me?.id)
    .map(personView);
  // 身边的人：同区域或同聚落的具名人物（含其他席位的肉身——见面即可认得）
  const nearby = me
    ? Object.values(s.chars)
        .filter((c) => c.alive && c.id !== me.id && !c.away && c.islandId === me.islandId && (c.regionId === me.regionId || (me.settlementId && c.settlementId === me.settlementId)))
        .map(personView)
    : [];

  const regions: RegionView[] = [...explored]
    .map((id) => map.regions[id])
    .filter(Boolean)
    .map((r) => ({
      id: r.id,
      name: r.name,
      islandId: r.islandId,
      biome: r.biome,
      coastal: r.coastal,
      res: { ...r.res },
      feature: r.feature,
      ruinsLeft: r.feature === 'ruins' ? (s.ruins[r.id] ?? 0) : undefined,
      settlementId: Object.values(s.settlements).find((x) => x.regionId === r.id)?.id,
      neighbors: [...r.neighbors],
    }));
  const frontierSet = new Set<string>();
  for (const id of explored) for (const n of map.regions[id]?.neighbors ?? []) if (!explored.has(n)) frontierSet.add(n);
  const frontier = [...frontierSet].map((id) => ({ id, name: map.regions[id].name, islandId: map.regions[id].islandId }));

  const islands = map.islands.map((isl) => {
    const k = seat.knowledge[isl.id];
    const lv = k?.level ?? 0;
    return {
      id: isl.id,
      name: lv >= 1 ? isl.name : undefined,
      kind: isl.kind,
      level: lv,
      bearing: lv >= 1 ? k.bearing : undefined,
      landed: !!k?.landed,
      fragments: k?.fragments ?? 0,
      isHome: isl.id === seat.homeIslandId,
      here: me?.islandId === isl.id,
      specialty: lv >= 3 ? isl.specialty?.key : undefined,
    };
  });

  const contacts = (Object.keys(seat.contacts) as SeatId[]).map((o) => ({
    seat: o,
    name: s.seats[o].publicName || s.chars[s.seats[o].charId]?.name || s.seats[o].label,
    since: seat.contacts[o]!.since,
    how: seat.contacts[o]!.how,
  }));

  const expeditions: ExpeditionView[] = Object.values(s.expeditions)
    .filter((e) => e.seat === seatId && e.status !== 'home' && e.status !== 'lost')
    .map((e) => ({
      id: e.id,
      name: e.name,
      leader: s.chars[e.leaderId]?.name ?? '?',
      personal: e.personal,
      status: e.status,
      purpose: e.purpose,
      crew: e.crew,
      boats: { ...e.boats },
      supplies: Math.round(e.supplies),
      target: e.target.kind === 'island' ? e.target.islandId : `dir:${e.target.dir}`,
      islandId: e.islandId,
      regionId: e.regionId,
      host: e.hostSeat,
    }));

  const presenceIslands = new Set(map.islands.filter((i) => hasPresence(s, seatId, i.id)).map((i) => i.id));
  const foreignShips = Object.values(s.expeditions)
    .filter((e) => e.seat !== seatId && (e.status === 'landed' || e.status === 'resident') && e.islandId && presenceIslands.has(e.islandId) && e.regionId && explored.has(e.regionId))
    .map((e) => ({ id: e.id, seat: e.seat, name: e.name, regionName: map.regions[e.regionId!].name, purpose: e.purpose, status: e.status }));

  const threats = Object.values(s.threats)
    .filter((t) => t.active && explored.has(t.regionId))
    .map((t) => ({ id: t.id, kind: t.kind, name: t.name, islandId: t.islandId, regionId: t.regionId, regionName: map.regions[t.regionId].name, strength: Math.round(t.strength) }));

  const merchants = Object.values(s.merchants)
    .filter((m) => {
      if (m.status !== 'docked' || !m.islandId || !presenceIslands.has(m.islandId)) return false;
      const port = Object.values(s.settlements).find((x) => x.islandId === m.islandId && x.kind === 'trade_post');
      return !port || explored.has(port.regionId);
    })
    .map((m) => ({ id: m.id, name: m.name, captain: m.captain, islandId: m.islandId! }));

  const incoming = Object.values(s.proposals)
    .filter((p) => p.to === seatId && p.status === 'pending')
    .map((p) => ({ id: p.id, from: p.from, kind: p.kind, terms: p.terms, public: p.public, give: p.give, want: p.want, turn: p.turn }));
  const outgoing = Object.values(s.proposals)
    .filter((p) => p.from === seatId && p.turn >= s.turn - 1)
    .map((p) => ({ id: p.id, to: p.to, kind: p.kind, status: p.status, turn: p.turn }));
  const treaties = Object.values(s.treaties)
    .filter((t) => t.status === 'active' && t.parties.includes(seatId))
    .map((t) => ({ id: t.id, kind: t.kind, with: t.parties[0] === seatId ? t.parties[1] : t.parties[0], terms: t.terms, public: t.public, since: t.signedTurn }));
  const wars = Object.values(s.wars)
    .filter((w) => w.status === 'active' && (w.a === seatId || w.b === seatId))
    .map((w) => ({ id: w.id, with: w.a === seatId ? w.b : w.a, since: w.startTurn, justified: w.justified }));
  const myGrievances = Object.values(s.grievances).filter((g) => g.victim === seatId && !g.resolved);
  const againstMe = Object.values(s.grievances).filter((g) => g.against === seatId && !g.resolved);

  const mains = map.islands.filter((i) => i.kind === 'main');
  const board = SEAT_IDS.map((o) => {
    const st = s.seats[o];
    const others = mains.filter((i) => i.id !== st.homeIslandId);
    return {
      seat: o,
      publicName: st.publicName || s.chars[st.charId]?.name || st.label,
      known: others.filter((i) => (st.knowledge[i.id]?.level ?? 0) >= 3).length,
      landed: others.filter((i) => st.knowledge[i.id]?.landed).length,
      finished: st.finishedTurn,
    };
  });

  // 上一回合刚转过世的：前世那年的旧闻和回执都不给他，只留 memorySummary 的裁判摘要
  const justReborn = seat.incarnations.length > 1 && seat.incarnations[seat.incarnations.length - 1].fromTurn === s.turn - 1;
  // 上一回合的新闻：只取对本席可见的事件（视图在本回合开始时生成）
  const last = justReborn ? [] : s.events.filter((e) => e.turn === s.turn - 1 && e.turn > 0);
  const publicNews = last.filter((e) => e.vis.scope === 'public' && eventVisibleTo(s, e, seatId)).map((e) => e.text);
  const privateNews = last.filter((e) => e.vis.scope === 'private' && e.vis.seats.includes(seatId) && e.kind !== 'letter').map((e) => e.text);
  // 能听到的公开宣言：同岛的、已接触席位的
  for (const d of justReborn ? [] : s.declarations.filter((x) => x.turn === s.turn - 1 && x.seat !== seatId)) {
    const sameIsland = me && d.islandId === me.islandId;
    if (sameIsland || seat.contacts[d.seat]) publicNews.push(`【公开宣言】${board.find((b) => b.seat === d.seat)?.publicName}（${d.seat}）：${d.text}`);
  }
  const letters = justReborn
    ? []
    : Object.values(s.letters)
        .filter((l) => l.to === seatId && l.status === 'delivered' && l.deliverTurn === s.turn)
        .map((l) => ({ from: l.from, body: l.body, turn: l.turn }));

  const upkeep = Math.round((f.band * RULES.upkeep.perBand + f.soldiers * RULES.upkeep.perSoldierExtra + RULES.upkeep.leader) * 10) / 10;

  return {
    turn: s.turn,
    year: s.year,
    maxTurns: s.maxTurns,
    seatId,
    goal: opts.revealGoal ? '本季结算：确认群岛中除你出生岛以外的所有主岛都存在，并对每一座完成被承认的登陆。' : null,
    landingRule: opts.landingRule,
    me: me
      ? {
          charId: me.id,
          name: me.name,
          sex: me.sex,
          age: age(s, me),
          role: me.role,
          islandId: me.islandId,
          islandName: islandById.get(me.islandId)?.name ?? me.islandId,
          regionId: me.regionId,
          regionName: map.regions[me.regionId]?.name ?? me.regionId,
          settlementId: me.settlementId,
          settlementName: me.settlementId ? s.settlements[me.settlementId]?.name : undefined,
          health: Math.round(me.health),
          incarnation: seat.incarnations.length,
          isChild: age(s, me) < RULES.childAge,
          away: me.away,
          spouse: me.spouseId && s.chars[me.spouseId]?.alive ? { id: me.spouseId, name: s.chars[me.spouseId].name } : undefined,
          heir: f.heirId && s.chars[f.heirId]?.alive ? { id: f.heirId, name: s.chars[f.heirId].name } : undefined,
          children: me.children.map((id) => s.chars[id]).filter((c) => c?.alive).map((c) => ({ id: c.id, name: c.name, age: age(s, c) })),
        }
      : (null as never),
    faction: {
      id: f.id,
      name: f.name,
      kind: f.kind,
      band: Math.round(f.band),
      soldiers: Math.round(f.soldiers),
      people: Math.round(people(s, f)),
      res: roundRes(f.res),
      techs: [...f.techs],
      research: f.research ? { ...f.research } : undefined,
      boats: { ...f.boats },
      prestige: Math.round(f.prestige),
      reputation: Math.round(seat.reputation),
      capitalId: f.capitalId,
      baseRegionId: f.baseRegionId,
      settlements: mySettlements,
      members,
      upkeep,
    },
    islands,
    regions,
    frontier,
    settlements: visibleSettlements,
    people: dedupePeople([...nearby, ...members]),
    contacts,
    expeditions,
    foreignShips,
    threats,
    merchants,
    diplomacy: { incoming, outgoing, treaties, wars, myGrievances, againstMe },
    board,
    publicNews,
    privateNews,
    letters,
    receipt: justReborn ? undefined : seat.lastReceipt,
    memory: { summary: seat.memorySummary, journal: seat.journal.slice(-6) },
    limits: { ...FIELD_LIMIT },
  };
}

function roundRes(r: Res): Res {
  return { food: Math.floor(r.food), wood: Math.floor(r.wood), stone: Math.floor(r.stone), ore: Math.floor(r.ore), shells: Math.floor(r.shells) };
}

function dedupePeople(list: PersonView[]): PersonView[] {
  const seen = new Set<string>();
  return list.filter((p) => (seen.has(p.id) ? false : (seen.add(p.id), true)));
}
