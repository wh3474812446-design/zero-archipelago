// 开局：五家各出生在自己的大岛上，作为普通人混居在 NPC 村落里；没有预置国家（方案 §3.2）。
import { SEAT_META } from '../../shared/catalog.ts';
import { Rng, hashSeed } from '../../shared/rng.ts';
import {
  SEAT_IDS,
  type Character,
  type Faction,
  type GameState,
  type IslandKnowledge,
  type Merchant,
  type RegionStatic,
  type SeatId,
  type SeatState,
  type Settlement,
  type SettlementKind,
  type Threat,
  type WorldMap,
} from '../../shared/types.ts';
import type { GameConfig } from '../config.ts';
import { GUARDIAN_NAMES, HERO_NAMES, MERCHANT_SHIPS, NPC_ROLES, NamePool, PIRATE_NAMES, settlementName } from './names.ts';
import { RULES } from './rules.ts';
import { makeIslandIndex, offshorePoint, type Ctx } from './state.ts';
import { generateWorld } from './worldgen.ts';

export interface NewGame {
  map: WorldMap;
  state: GameState;
}

export function playerLabelOf(cfg: GameConfig, seat: SeatId): { kind: SeatState['playerKind']; label: string } {
  const p = cfg.providers[cfg.seats[seat].player];
  if (p.type === 'sim') return { kind: 'sim', label: '模拟玩家' };
  return { kind: p.type, label: p.label ?? p.model ?? p.command ?? p.type };
}

export function createGame(cfg: GameConfig, seedOverride?: number): NewGame {
  const seed = seedOverride ?? cfg.seed;
  const world = generateWorld({ seed, islandNames: cfg.islandNames });
  const { ruinFragments, ...map } = world;
  const rng = new Rng(hashSeed('setup', seed));
  const names = new NamePool(new Rng(hashSeed('people', seed)));

  const state: GameState = {
    id: `za-${seed}-${Date.now().toString(36)}`,
    seed,
    createdAt: new Date().toISOString(),
    turn: 0,
    year: 1,
    maxTurns: cfg.maxTurns,
    phase: 'setup',
    running: false,
    speed: cfg.pacing.speed,
    seats: {} as GameState['seats'],
    chars: {},
    settlements: {},
    factions: {},
    expeditions: {},
    proposals: {},
    treaties: {},
    wars: {},
    grievances: {},
    letters: {},
    threats: {},
    merchants: {},
    pendingReports: [],
    ruins: { ...ruinFragments },
    events: [],
    chronicle: [],
    declarations: [],
    milestones: [],
    storm: rng.range(0.6, 1.1),
    rng: hashSeed('play', seed),
    nextId: 0,
  };
  const ctx: Ctx = { s: state, map, rng, cfg, receipts: {}, islands: makeIslandIndex(map) };

  const id = (p: string) => {
    state.nextId += 1;
    return `${p}${state.nextId}`;
  };

  const heroPool = rng.shuffle([...HERO_NAMES]);
  for (const h of heroPool) names.reserve(h.name);
  for (const n of Object.values(cfg.heroNames)) if (n) names.reserve(n);

  const mkChar = (p: Partial<Character> & Pick<Character, 'name' | 'sex' | 'born' | 'islandId' | 'regionId' | 'role'>): Character => {
    const c: Character = {
      id: id('C'),
      alive: true,
      parents: [],
      children: [],
      bonds: {},
      health: 100,
      tags: [],
      ...p,
    };
    state.chars[c.id] = c;
    return c;
  };

  const mainIslands = map.islands.filter((i) => i.kind === 'main');
  const seatOrder = rng.shuffle([...SEAT_IDS]);

  // ── 每座大岛的聚落与 NPC ──
  for (const isl of mainIslands) {
    const regs = isl.regionIds.map((r) => map.regions[r]);
    const taken = new Set<string>();
    const place = (reg: RegionStatic, kind: SettlementKind, pop: number): Settlement => {
      taken.add(reg.id);
      const st: Settlement = {
        id: id('S'),
        name: settlementName(rng, reg.name, kind),
        kind,
        islandId: isl.id,
        regionId: reg.id,
        pos: { ...reg.center },
        pop,
        attitude: {},
        loyalty: 50,
        buildings: [],
      };
      state.settlements[st.id] = st;
      // 具名 NPC：首领 + 2~3 个居民
      const leaderRole: Record<SettlementKind, string> = {
        village: '长老',
        fishing: '渔头',
        hamlet: '猎头',
        temple: '大祭司',
        pirate_cove: '海盗头子',
        trade_post: '商头',
        founded: '头人',
      };
      const lsex = rng.chance(0.4) ? 'f' : 'm';
      const leader = mkChar({
        name: names.person(lsex),
        sex: lsex,
        born: state.year - rng.int(38, 62),
        islandId: isl.id,
        regionId: reg.id,
        settlementId: st.id,
        role: leaderRole[kind],
        tags: ['leader'],
      });
      st.leaderId = leader.id;
      const residents = kind === 'pirate_cove' ? 1 : rng.int(2, 3);
      for (let k = 0; k < residents; k++) {
        const sex = rng.chance(0.5) ? 'f' : 'm';
        const young = rng.chance(0.35);
        mkChar({
          name: names.person(sex),
          sex,
          born: state.year - (young ? rng.int(6, 16) : rng.int(17, 45)),
          islandId: isl.id,
          regionId: reg.id,
          settlementId: st.id,
          role: kind === 'pirate_cove' ? '海盗' : kind === 'temple' ? '祭司' : young ? rng.pick(['少年', '孩童', '采药人']) : rng.pick(NPC_ROLES),
        });
      }
      return st;
    };

    const harbor = regs.find((r) => r.feature === 'harbor');
    if (harbor) place(harbor, 'trade_post', rng.int(15, 26));
    for (const reg of regs) if (reg.feature === 'temple') place(reg, 'temple', rng.int(10, 18));
    for (const reg of regs) {
      if (reg.feature === 'pirate_cove') {
        const st = place(reg, 'pirate_cove', rng.int(20, 34));
        const th: Threat = {
          id: id('H'),
          kind: 'pirates',
          name: rng.pick(PIRATE_NAMES),
          islandId: isl.id,
          regionId: reg.id,
          strength: rng.int(22, 36),
          active: true,
        };
        state.threats[th.id] = th;
        st.attitude = {};
      }
    }
    // 普通村落：留至少 3 个空区域给日后扩张
    const candidates = regs.filter((r) => !taken.has(r.id) && r.feature !== 'ruins' && r.feature !== 'volcano');
    rng.shuffle(candidates);
    const target = Math.min(candidates.length - 3, rng.int(5, 6));
    for (let k = 0; k < target; k++) {
      const reg = candidates[k];
      let kind: SettlementKind;
      if (reg.coastal && reg.res.fish >= 3 && (reg.res.fish >= reg.res.food || rng.chance(0.5))) kind = 'fishing';
      else if (reg.biome === 'plains' || reg.biome === 'marsh') kind = 'village';
      else if (reg.biome === 'forest' && rng.chance(0.5)) kind = 'village';
      else kind = 'hamlet';
      const pop = kind === 'village' ? rng.int(40, 80) : kind === 'fishing' ? rng.int(30, 60) : rng.int(15, 32);
      place(reg, kind, pop);
    }
  }

  // ── 遗迹守卫 ──
  for (const [regionId] of Object.entries(state.ruins)) {
    const reg = map.regions[regionId];
    const isl = ctx.islands.get(reg.islandId)!;
    const relic = isl.specialty?.key === 'relic';
    if (relic || rng.chance(0.45)) {
      const th: Threat = {
        id: id('H'),
        kind: 'guardians',
        name: rng.pick(GUARDIAN_NAMES),
        islandId: reg.islandId,
        regionId,
        strength: rng.int(8, 18),
        active: true,
      };
      state.threats[th.id] = th;
    }
  }
  // 小岛上的海盗
  for (const isl of map.islands.filter((i) => i.kind === 'islet')) {
    const reg = map.regions[isl.regionIds[0]];
    if (reg.feature === 'pirate_cove') {
      const th: Threat = {
        id: id('H'),
        kind: 'pirates',
        name: rng.pick(PIRATE_NAMES),
        islandId: isl.id,
        regionId: reg.id,
        strength: rng.int(18, 30),
        active: true,
      };
      state.threats[th.id] = th;
    }
  }

  // ── 五个席位 ──
  seatOrder.forEach((seatId, i) => {
    const isl = mainIslands[i];
    const meta = SEAT_META[seatId];
    const sts = Object.values(state.settlements).filter(
      (x) => x.islandId === isl.id && (x.kind === 'village' || x.kind === 'fishing'),
    );
    sts.sort((p, q) => Math.abs(p.pop - 55) - Math.abs(q.pop - 55));
    const host = sts[0] ?? Object.values(state.settlements).find((x) => x.islandId === isl.id)!;
    const override = cfg.heroNames[seatId];
    const heroDef = override ? { name: override, sex: (rng.chance(0.5) ? 'f' : 'm') as 'm' | 'f' } : heroPool[i];
    const hero = mkChar({
      name: heroDef.name,
      sex: heroDef.sex,
      born: state.year - rng.int(RULES.start.heroAge[0], RULES.start.heroAge[1]),
      islandId: isl.id,
      regionId: host.regionId,
      settlementId: host.id,
      role: host.kind === 'fishing' ? '渔家子' : '村民',
      seat: seatId,
    });
    // 与同村两个人有点交情（早期可结交/婚配的对象）
    const villagers = Object.values(state.chars).filter((c) => c.settlementId === host.id && c.id !== hero.id);
    for (const v of rng.shuffle(villagers).slice(0, 2)) {
      hero.bonds[v.id] = rng.int(12, 24);
      v.bonds[hero.id] = hero.bonds[v.id];
    }
    host.attitude[seatId] = RULES.start.hostAttitude;

    const faction: Faction = {
      id: `F-${seatId}`,
      seat: seatId,
      leaderId: hero.id,
      islandId: isl.id,
      baseRegionId: host.regionId,
      band: 0,
      soldiers: 0,
      res: { ...RULES.start.res },
      techs: [],
      boats: { canoe: 0, sail: 0 },
      prestige: 0,
    };
    state.factions[faction.id] = faction;
    hero.factionId = faction.id;

    const knowledge: Record<string, IslandKnowledge> = {};
    for (const other of map.islands) {
      knowledge[other.id] =
        other.id === isl.id
          ? { level: 3, landed: true, fragments: 0, sources: ['故土'], confirmedTurn: 0, landedTurn: 0 }
          : { level: 0, landed: false, fragments: 0, sources: [] };
    }
    const hostRegion = map.regions[host.regionId];
    const explored = [hostRegion.id, ...(RULES.start.exploredNeighbors ? hostRegion.neighbors : [])];
    const pl = playerLabelOf(cfg, seatId);

    const seat: SeatState = {
      id: seatId,
      label: meta.label,
      nickname: meta.nickname,
      color: meta.color,
      colorName: meta.colorName,
      playerKind: pl.kind,
      playerLabel: pl.label,
      homeIslandId: isl.id,
      charId: hero.id,
      factionId: faction.id,
      incarnations: [{ charId: hero.id, name: hero.name, fromTurn: 1, islandId: isl.id }],
      knowledge,
      explored,
      contacts: {},
      reputation: RULES.rep.start,
      journal: [],
      rt: { status: 'idle', since: Date.now(), text: '', thinking: '', attempt: 0 },
      stats: { accepted: 0, rejected: 0, deaths: 0, letters: 0 },
    };
    state.seats[seatId] = seat;
    isl.homeSeat = seatId;
  });

  // ── 中立商船：在五座大岛的商埠之间循环 ──
  const ports = mainIslands
    .map((isl) => Object.values(state.settlements).find((x) => x.islandId === isl.id && x.kind === 'trade_post'))
    .filter((x): x is Settlement => !!x);
  MERCHANT_SHIPS.slice(0, 2).forEach((ship, k) => {
    const route = rng.shuffle(ports.map((p) => p.islandId));
    const startIsl = ctx.islands.get(route[0])!;
    const port = ports.find((p) => p.islandId === route[0])!;
    const pos = offshorePoint(startIsl, port.pos);
    const m: Merchant = {
      id: `M${k + 1}`,
      name: ship.name,
      captain: ship.captain,
      route,
      leg: 0,
      status: 'docked',
      islandId: route[0],
      pos,
      from: pos,
      to: pos,
      legTurns: 1,
      legElapsed: 1,
      dockLeft: 1 + k,
    };
    state.merchants[m.id] = m;
  });

  state.events.push({
    id: id('V'),
    turn: 0,
    year: 1,
    kind: 'genesis',
    text: `零号群岛开天：五座大岛彼此隔海，岛上的人们并不知道海的另一边还有陆地。`,
    vis: { scope: 'dm' },
    seats: [],
    drama: 1,
  });

  return { map, state };
}
