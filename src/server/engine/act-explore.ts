// 探索：踏勘、观天望海、发掘遗迹、造船、远航出发、召回。
import { DIR_LABEL, PURPOSE_LABEL, TECHS } from '../../shared/catalog.ts';
import { angleDiff, dirAngle, dirVec, dist } from '../../shared/geom.ts';
import type { Character, Dir8, Expedition, ExpeditionPurpose, IslandStatic, NormalizedAction, SeatId, Vec2 } from '../../shared/types.ts';
import { accept, flavor, reject } from './act.ts';
import { milestoneOnce } from './act-home.ts';
import { NamePool } from './names.ts';
import { RULES } from './rules.ts';
import {
  addEvent,
  age,
  bearingBetween,
  controlled,
  factionHasBuilding,
  hasPresence,
  hasTech,
  landingRegion,
  newId,
  offshorePoint,
  privateNote,
  seatChar,
  seatFaction,
  seatLabel,
  settlementInRegion,
  type Ctx,
} from './state.ts';
import { Rng } from '../../shared/rng.ts';

// ───────────── 踏勘 ─────────────

export function exploreRegion(ctx: Ctx, seat: SeatId, regionId: string, via: string): string[] {
  const s = ctx.s;
  const st = s.seats[seat];
  if (st.explored.includes(regionId)) return [];
  st.explored.push(regionId);
  const reg = ctx.map.regions[regionId];
  const found: string[] = [];
  const settle = settlementInRegion(s, regionId);
  if (settle) found.push(`聚落「${settle.name}」（${Math.round(settle.pop)}人）`);
  if (reg.feature === 'ruins') found.push('一处上古遗迹');
  if (reg.feature === 'temple') found.push('神殿');
  if (reg.feature === 'volcano') found.push('冒烟的火山');
  if (reg.feature === 'harbor') found.push('天然良港');
  if (reg.feature === 'spring') found.push('温泉');
  for (const t of Object.values(s.threats)) if (t.active && t.regionId === regionId) found.push(`${t.kind === 'pirates' ? '海盗' : '遗迹守卫'}「${t.name}」`);
  void via;
  return found;
}

export function doScout(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const st = s.seats[seat];
  const explored = new Set(st.explored);
  const c = seatChar(s, seat);
  let target = a.target!;
  if (target === 'auto') {
    // 就近：优先本人所在岛，其次势力所在岛，再其次有船队停靠的岛
    const order = [c.islandId, seatFaction(s, seat).islandId, ...ctx.map.islands.map((i) => i.id)];
    let pick: string | null = null;
    for (const isl of order) {
      if (!hasPresence(s, seat, isl)) continue;
      for (const rid of st.explored) {
        const r = ctx.map.regions[rid];
        if (r.islandId !== isl) continue;
        const n = r.neighbors.find((x) => !explored.has(x));
        if (n) {
          pick = n;
          break;
        }
      }
      if (pick) break;
    }
    if (!pick) return reject(ctx, seat, a, '你能到达的岛上已经没有未踏勘的区域');
    target = pick;
  }
  const reg = ctx.map.regions[target];
  if (explored.has(reg.id)) return reject(ctx, seat, a, `${reg.name}早已探明`);
  if (!reg.neighbors.some((n) => explored.has(n))) return reject(ctx, seat, a, `${reg.name}不与你已探明的区域相邻`);
  if (!hasPresence(s, seat, reg.islandId)) return reject(ctx, seat, a, '你在那座岛上没有人');
  const found = exploreRegion(ctx, seat, reg.id, 'scout');
  // 有一定几率顺带看清一块相邻区域
  let extra = '';
  if (ctx.rng.chance(0.3)) {
    const n = reg.neighbors.find((x) => !s.seats[seat].explored.includes(x));
    if (n) {
      const f2 = exploreRegion(ctx, seat, n, 'scout');
      extra = `，并远远望见了${ctx.map.regions[n].name}${f2.length ? `（${f2.join('、')}）` : ''}`;
    }
  }
  accept(ctx, seat, a, `踏勘${reg.name}${found.length ? `：发现${found.join('、')}` : ''}${extra}`);
  privateNote(ctx, seat, `踏勘${reg.name}（${ctx.islands.get(reg.islandId)!.name}）${flavor(a)}：${found.length ? `发现${found.join('、')}` : '一片荒野'}${extra}。`, { kind: 'explore', regionId: reg.id, pos: reg.center });
  const isl = ctx.islands.get(reg.islandId)!;
  if (isl.regionIds.every((r) => s.seats[seat].explored.includes(r))) {
    seatFaction(s, seat).prestige += RULES.prestige.scoutIsland;
    privateNote(ctx, seat, `${isl.name}的每一块土地，你都已踏遍。`, { drama: 1 });
  }
}

// ───────────── 观天望海 ─────────────

const CLUES = [
  (dir: string) => `一群从未见过的白腹海鸟每天黄昏都飞向${dir}方`,
  (dir: string) => `渔人在${dir}边的海滩捡到一截刻着陌生花纹的木桨`,
  (dir: string) => `晴夜里，${dir}方的海平线上有一点不随星辰移动的火光`,
  (dir: string) => `退潮后，一棵带着陌生果实的树漂到岸边，看水流是从${dir}方来的`,
  (dir: string) => `远望${dir}方，云底总有一块灰影，像是陆地映在天上`,
];

export function doObserve(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const st = s.seats[seat];
  const c = seatChar(s, seat);
  const here = ctx.islands.get(c.away ? f.islandId : c.islandId)!;
  let p = RULES.observe.base;
  if (factionHasBuilding(s, f, 'watchtower')) p += RULES.observe.watchtower;
  if (hasTech(f, 'navigation')) p += RULES.observe.navigation;
  const candidates = ctx.map.islands.filter((i) => i.id !== here.id && (st.knowledge[i.id]?.level ?? 0) < 3);
  if (!candidates.length) return reject(ctx, seat, a, '你已经确认了所有能想到的陆地');
  if (!ctx.rng.chance(p)) {
    accept(ctx, seat, a, '观天望海，一无所获');
    return;
  }
  // 越近越容易看出端倪；大岛比小岛显眼
  const isl = ctx.rng.weighted(candidates.map((i) => [i, (i.kind === 'main' ? 2.2 : 1) / Math.max(400, dist(i.center, here.center))] as const));
  const k = st.knowledge[isl.id];
  const dir = bearingBetween(here.center, isl.center);
  const dirText = DIR_LABEL[dir];
  if (k.level === 0) {
    k.level = 1;
    k.bearing = dir;
    k.heardTurn = s.turn;
    k.sources.push('观天望海');
    accept(ctx, seat, a, `观天望海：${dirText}方似有陆地`);
    privateNote(ctx, seat, `${ctx.rng.pick(CLUES)(dirText)}。也许${dirText}方的海那边，还有陆地。`, { kind: 'knowledge', drama: 2 });
  } else if (k.level === 1 && ctx.rng.chance(RULES.observe.bearingIfRumor)) {
    k.level = 2;
    k.bearing = dir;
    k.falseFrom = undefined;
    k.sources.push('观天望海·定向');
    accept(ctx, seat, a, `观天望海：${dirText}方陆地的方位已经可靠`);
    privateNote(ctx, seat, `接连几个晴夜比对星位，你确定了：传闻中的陆地就在${dirText}方，不会错。`, { kind: 'knowledge', drama: 1 });
  } else {
    accept(ctx, seat, a, `观天望海：仍是${dirText}方那些旧线索`);
  }
}

// ───────────── 发掘 ─────────────

export function doExcavate(ctx: Ctx, seat: SeatId, a: NormalizedAction, viaExpeditionId?: string): void {
  const s = ctx.s;
  const reg = ctx.map.regions[a.target!];
  if (reg.feature !== 'ruins') return reject(ctx, seat, a, `${reg.name}没有遗迹`);
  if ((s.ruins[reg.id] ?? 0) <= 0) return reject(ctx, seat, a, `${reg.name}的遗迹已被掘空`);
  if (!hasPresence(s, seat, reg.islandId)) return reject(ctx, seat, a, '你在那座岛上没有人');
  const f = seatFaction(s, seat);
  const guard = Object.values(s.threats).find((t) => t.active && t.kind === 'guardians' && t.regionId === reg.id);
  if (guard && ctx.rng.chance(RULES.excavate.guardianLoss)) {
    const lost = Math.max(1, Math.round(f.band * 0.08));
    if (viaExpeditionId) s.expeditions[viaExpeditionId].crew = Math.max(1, s.expeditions[viaExpeditionId].crew - lost);
    else f.band = Math.max(0, f.band - lost);
    accept(ctx, seat, a, `「${guard.name}」拦住了发掘，折损 ${lost} 人`);
    privateNote(ctx, seat, `你的人刚掀开${reg.name}的封土，「${guard.name}」就从石缝里杀了出来，折损 ${lost} 人。`, { kind: 'explore', drama: 2 });
    return;
  }
  if (ctx.rng.chance(RULES.excavate.collapse)) {
    const lost = Math.max(1, Math.round(f.band * 0.05));
    f.band = Math.max(0, f.band - lost);
    accept(ctx, seat, a, `遗迹塌方，压死 ${lost} 人`);
    privateNote(ctx, seat, `${reg.name}的遗迹塌了一角，${lost} 人没能出来。`, { kind: 'explore', drama: 2 });
    return;
  }
  if (!ctx.rng.chance(RULES.excavate.success)) {
    accept(ctx, seat, a, `发掘${reg.name}，只挖出些碎陶`);
    return;
  }
  s.ruins[reg.id] -= 1;
  const st = s.seats[seat];
  const pool = ctx.map.islands.filter((i) => i.id !== st.homeIslandId && i.id !== reg.islandId && (st.knowledge[i.id]?.level ?? 0) < 3);
  const all = ctx.map.islands.filter((i) => i.id !== st.homeIslandId && i.id !== reg.islandId);
  const isl = ctx.rng.weighted((pool.length ? pool : all).map((i) => [i, i.kind === 'main' ? 3 : 1] as const));
  const k = st.knowledge[isl.id];
  const from = ctx.islands.get(seatChar(s, seat).islandId)!;
  const dir = bearingBetween(from.center, isl.center);
  k.fragments += 1;
  k.bearing = dir;
  k.falseFrom = undefined;
  k.heardTurn ??= s.turn;
  k.sources.push(`遗迹星图残片（${reg.name}）`);
  let line: string;
  if (k.fragments >= 2 && k.level < 3) {
    k.level = 3;
    k.confirmedTurn = s.turn;
    line = `两片星图拼合，裁判背书：${DIR_LABEL[dir]}方的「${isl.name}」确实存在`;
  } else {
    if (k.level < 2) k.level = 2;
    line = `星图残片指向${DIR_LABEL[dir]}方的一座岛，残片上刻着「${isl.name}」`;
  }
  accept(ctx, seat, a, `发掘${reg.name}：${line}`);
  privateNote(ctx, seat, `在${reg.name}的遗迹深处，你的人掘出一片刻满星点的石板${flavor(a)}。${line}。`, { kind: 'knowledge', drama: 2, pos: reg.center });
  milestoneOnce(ctx, 'first_starmap', seat, `${seatLabel(s, seat)}（${s.seats[seat].label}）从遗迹掘出第一片星图残片`);
}

// ───────────── 造船 ─────────────

export function doBuildBoat(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const f = seatFaction(ctx.s, seat);
  const kind = String(a.params.kind) as 'canoe' | 'sail';
  let n = Math.max(1, Math.floor(Number(a.params.count ?? 1)));
  if (kind === 'canoe' && !hasTech(f, 'canoe')) return reject(ctx, seat, a, '需要先掌握「独木舟」');
  if (kind === 'sail') {
    if (!hasTech(f, 'sail')) return reject(ctx, seat, a, '需要先掌握「帆船」');
    if (!factionHasBuilding(ctx.s, f, 'dock')) return reject(ctx, seat, a, '造帆船需要一座船坞');
  }
  const cost = RULES.boats[kind].wood;
  n = Math.min(n, Math.floor(f.res.wood / cost));
  if (n <= 0) return reject(ctx, seat, a, `木材不足（每条要木 ${cost}，现有 ${Math.floor(f.res.wood)}）`);
  f.res.wood -= n * cost;
  f.boats[kind] += n;
  accept(ctx, seat, a, `造${kind === 'sail' ? '帆船' : '独木舟'} ${n} 条（现有 独木舟${f.boats.canoe} 帆船${f.boats.sail}）`);
  if (kind === 'sail') milestoneOnce(ctx, 'first_sail_boat', seat, `${seatLabel(ctx.s, seat)}（${ctx.s.seats[seat].label}）造出群岛第一条能渡远海的帆船`);
}

// ───────────── 远航 ─────────────

function launchPoint(ctx: Ctx, seat: SeatId, toward: Vec2): { isl: IslandStatic; from: Vec2 } {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const isl = ctx.islands.get(f.islandId)!;
  const coastal = controlled(s, f.id).filter((x) => x.islandId === isl.id && ctx.map.regions[x.regionId].coastal);
  let anchor: Vec2;
  if (coastal.length) {
    coastal.sort((p, q) => dist(p.pos, toward) - dist(q.pos, toward));
    anchor = coastal[0].pos;
  } else {
    anchor = landingRegion(ctx, isl.id, toward).center;
  }
  return { isl, from: offshorePoint(isl, anchor) };
}

function speedOf(f: { techs: string[] }, boats: { canoe: number; sail: number }): number {
  const base = boats.canoe > 0 ? RULES.boats.canoe.speed : RULES.boats.sail.speed;
  return base * (f.techs.includes('navigation') ? RULES.navigation.speedMul : 1);
}

export function destinationFor(
  ctx: Ctx,
  from: Vec2,
  fromIsland: string,
  dir: Dir8,
  maxRange: number,
): IslandStatic | null {
  const ang = dirAngle(dir);
  let best: IslandStatic | null = null;
  let bd = Infinity;
  for (const isl of ctx.map.islands) {
    if (isl.id === fromIsland) continue;
    const d = dist(from, isl.center) - isl.radius;
    if (d > maxRange) continue;
    const a = Math.atan2(isl.center.y - from.y, isl.center.x - from.x);
    if (angleDiff(a, ang) > RULES.voyage.coneRad) continue;
    if (d < bd) {
      bd = d;
      best = isl;
    }
  }
  return best;
}

export function doVoyage(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const me = seatChar(s, seat);
  const st = s.seats[seat];
  const canoe = Math.max(0, Math.floor(Number(a.params.canoe ?? 0)));
  let sail = Math.max(0, Math.floor(Number(a.params.sail ?? 0)));
  let canoeN = canoe;
  if (canoeN + sail === 0) {
    // 没写船数：优先帆船
    if (f.boats.sail > 0) sail = Math.min(f.boats.sail, 2);
    else canoeN = Math.min(f.boats.canoe, 2);
  }
  if (canoeN > f.boats.canoe || sail > f.boats.sail) return reject(ctx, seat, a, `船不够（现有 独木舟${f.boats.canoe} 帆船${f.boats.sail}）`);
  if (canoeN + sail === 0) return reject(ctx, seat, a, '你还没有船');
  const cap = canoeN * RULES.boats.canoe.cap + sail * RULES.boats.sail.cap;
  const crew = Math.floor(Number(a.params.crew ?? 0));
  if (crew > cap) return reject(ctx, seat, a, `船载不下 ${crew} 人（最多 ${cap}）`);
  if (crew < 2) return reject(ctx, seat, a, '船员至少 2 人');
  if (crew > f.band) return reject(ctx, seat, a, `追随者不足（现 ${Math.round(f.band)}）`);
  const purpose = String(a.params.purpose ?? 'explore') as ExpeditionPurpose;
  const supplies = Math.floor(Number(a.params.supplies ?? crew * RULES.voyage.defaultSuppliesPerCrew));
  if (supplies > f.res.food) return reject(ctx, seat, a, `口粮不足（要 ${supplies}，现有 ${Math.floor(f.res.food)}）`);

  // 领队：本人 / 势力中的人 / 从追随者中提拔一位新具名人物
  const leaderRaw = String(a.params.leader ?? '').trim();
  let leader: Character | undefined;
  let personal = false;
  if (/^(self|me|本人|自己|我)$/i.test(leaderRaw) || leaderRaw === me.name || leaderRaw === me.id) {
    if (age(s, me) < RULES.childAge) return reject(ctx, seat, a, '你现在还是个孩子，不能领航');
    if (me.islandId !== f.islandId) return reject(ctx, seat, a, '你本人不在船队出发的岛上');
    if (me.away) return reject(ctx, seat, a, '你本人已经在海上');
    leader = me;
    personal = true;
  } else {
    leader = Object.values(s.chars).find(
      (c) => c.alive && c.factionId === f.id && !c.seat && !c.away && (c.id === leaderRaw || c.name === leaderRaw) && c.islandId === f.islandId,
    );
    if (!leader) {
      if (!leaderRaw) return reject(ctx, seat, a, '远航必须有具名领队（leader）');
      const taken = Object.values(s.chars).some((c) => c.alive && c.name === leaderRaw);
      const pool = new NamePool(new Rng(ctx.rng.int(1, 1e9)));
      const name = taken || leaderRaw.length > 6 ? pool.person('m') : leaderRaw;
      const base = ctx.map.regions[f.baseRegionId];
      leader = {
        id: newId(s, 'C'),
        name,
        sex: ctx.rng.chance(0.3) ? 'f' : 'm',
        born: s.year - ctx.rng.int(20, 34),
        islandId: f.islandId,
        regionId: base.id,
        role: '船头',
        alive: true,
        factionId: f.id,
        parents: [],
        children: [],
        bonds: { [me.id]: 25 },
        health: 100,
        tags: ['captain'],
      };
      s.chars[leader.id] = leader;
    }
  }

  // 目标
  const knows = (id: string) => st.knowledge[id]?.level ?? 0;
  const tgt = a.target!;
  let dir: Dir8;
  let destIsl: IslandStatic | null = null;
  let blind = false;
  if (tgt.startsWith('dir:')) {
    dir = tgt.slice(4) as Dir8;
    blind = true;
  } else {
    const isl = ctx.islands.get(tgt)!;
    const k = st.knowledge[tgt];
    const startIsl = ctx.islands.get(f.islandId)!;
    if (knows(tgt) >= 2 && k.bearing) {
      // 方位可靠：直航；没有观星导航有几率偏航
      dir = k.bearing;
      const realDir = bearingBetween(startIsl.center, isl.center);
      if (k.falseFrom || realDir !== k.bearing) blind = true; // 方位是错的（伪图或误读），按错误方向盲航
      else if (!hasTech(f, 'navigation') && ctx.rng.chance(RULES.voyage.missNoNav)) blind = true;
      else destIsl = isl;
    } else if (k?.bearing) {
      dir = k.bearing;
      blind = true;
    } else return reject(ctx, seat, a, `你对「${isl.name}」只有耳闻，不知方位；可改用 dir:方向 盲航`);
  }
  const { isl: homeIsl, from } = launchPoint(ctx, seat, destIsl ? destIsl.center : { x: ctx.islands.get(f.islandId)!.center.x + dirVec(dir).x * 2000, y: ctx.islands.get(f.islandId)!.center.y + dirVec(dir).y * 2000 });
  const speed = speedOf(f, { canoe: canoeN, sail });
  const outTurns = Math.max(1, Math.floor(supplies / crew / 2));
  const maxRange = speed * outTurns * RULES.voyage.blindRange;
  if (blind) destIsl = destinationFor(ctx, from, homeIsl.id, dir, maxRange);

  let legTo: Vec2;
  if (destIsl) {
    const reg = landingRegion(ctx, destIsl.id, from);
    legTo = offshorePoint(destIsl, reg.center, 18);
  } else {
    const v = dirVec(dir);
    const reach = Math.min(maxRange, 2200);
    legTo = { x: from.x + v.x * reach, y: from.y + v.y * reach };
  }
  const legTurns = Math.max(1, Math.ceil(dist(from, legTo) / speed));

  // 扣人扣船扣粮
  f.boats.canoe -= canoeN;
  f.boats.sail -= sail;
  f.band -= crew;
  if (f.soldiers > f.band) f.soldiers = f.band;
  f.res.food -= supplies;
  const e: Expedition = {
    id: newId(s, 'E'),
    factionId: f.id,
    seat,
    name: `${leader.name}船队`,
    leaderId: leader.id,
    personal,
    crew,
    boats: { canoe: canoeN, sail },
    purpose,
    fromIslandId: homeIsl.id,
    home: from,
    target: tgt.startsWith('dir:') ? { kind: 'dir', dir } : { kind: 'island', islandId: tgt },
    status: 'sailing',
    pos: { ...from },
    legFrom: { ...from },
    legTo,
    legTurns,
    legElapsed: 0,
    speed,
    supplies,
    departedTurn: s.turn,
    destIslandId: destIsl?.id,
    cargo: {},
    detail: a.detail,
    stay: 0,
    news: { status: 'sailing', turn: s.turn },
    sighted: [],
    landedOn: [],
    explored: [],
    reportSent: false,
    log: [{ turn: s.turn, text: `从${homeIsl.name}出发，向${DIR_LABEL[dir]}${destIsl && !blind ? `直驶「${destIsl.name}」` : '探索'}` }],
  };
  s.expeditions[e.id] = e;
  leader.away = e.id;
  const warn = supplies < crew * (legTurns + 1) ? `（注意：口粮约够 ${Math.floor(supplies / crew)} 年，航程约 ${legTurns} 年）` : '';
  accept(ctx, seat, a, `「${e.name}」出航：${crew}人、${canoeN ? `独木舟${canoeN}` : ''}${sail ? `帆船${sail}` : ''}，${PURPOSE_LABEL[purpose]}，向${DIR_LABEL[dir]}${warn}`);
  addEvent(ctx, {
    kind: 'voyage',
    text: `${leader.name}${personal ? `（${seatLabel(s, seat)}本人）` : ''}率 ${crew} 人从${homeIsl.name}扬帆，向${DIR_LABEL[dir]}方的大海驶去${flavor(a)}。`,
    vis: { scope: 'public', islands: [homeIsl.id] },
    seats: [seat],
    islandId: homeIsl.id,
    pos: from,
    drama: 2,
    fx: { kind: 'ripple', color: st.color },
    tags: ['voyage'],
  });
  milestoneOnce(ctx, 'first_voyage', seat, `${seatLabel(s, seat)}（${st.label}）派出群岛第一支远洋船队「${e.name}」`);
  void TECHS;
}

export function doRecall(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const e = s.expeditions[a.target!];
  if (!e || e.seat !== seat) return reject(ctx, seat, a, '没有这支船队');
  if (e.status === 'returning') return reject(ctx, seat, a, '船队已在返航');
  if (e.news.status === 'sailing') return reject(ctx, seat, a, '音讯未至，召回令无从送达');
  if (e.detained) return reject(ctx, seat, a, '船队被扣留，走不了');
  if (e.status !== 'landed' && e.status !== 'resident') return reject(ctx, seat, a, '船队不在可召回的状态');
  startReturn(ctx, e, '奉命召回');
  accept(ctx, seat, a, `召回「${e.name}」`);
}

export function startReturn(ctx: Ctx, e: Expedition, why: string): void {
  e.status = 'returning';
  e.legFrom = { ...e.pos };
  e.legTo = { ...e.home };
  e.legElapsed = 0;
  e.legTurns = Math.max(1, Math.ceil(dist(e.pos, e.home) / e.speed));
  e.log.push({ turn: ctx.s.turn, text: `返航（${why}）` });
}
