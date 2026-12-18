// 远航推进：航行与海难、登陆、在岛上执行目的、使节驻留、返航、延迟回报（音讯要靠船带回来）。
import { DIR_LABEL, PURPOSE_LABEL, SPECIALTY_GOODS } from '../../shared/catalog.ts';
import { dist, lerpVec } from '../../shared/geom.ts';
import type { Expedition, IslandStatic, PendingReport, SeatId, Settlement } from '../../shared/types.ts';
import { atWar, ensureContact } from './act.ts';
import { exploreRegion, startReturn } from './act-explore.ts';
import { killChar } from './life.ts';
import { settlementName } from './names.ts';
import { confirmIsland, contactOneWay, creditLanding } from './progress.ts';
import { RULES } from './rules.ts';
import {
  addAttitude,
  addEvent,
  attitude,
  bearingBetween,
  controlled,
  landingRegion,
  newId,
  offshorePoint,
  privateNote,
  seatLabel,
  seatsOnIsland,
  settlementInRegion,
  type Ctx,
} from './state.ts';

export function advanceExpeditions(ctx: Ctx): void {
  for (const e of Object.values(ctx.s.expeditions)) {
    if (e.status === 'sailing') sail(ctx, e);
    else if (e.status === 'returning') returnLeg(ctx, e);
    else if (e.status === 'landed') onIsland(ctx, e);
    else if (e.status === 'resident') resident(ctx, e);
  }
}

function seaRisk(ctx: Ctx, e: Expedition): number {
  const f = ctx.s.factions[e.factionId];
  const base = e.boats.canoe > 0 ? RULES.boats.canoe.risk : RULES.boats.sail.risk;
  return base * ctx.s.storm * (f?.techs.includes('navigation') ? RULES.navigation.riskMul : 1);
}

function eat(ctx: Ctx, e: Expedition): void {
  e.supplies -= e.crew;
  if (e.supplies < 0) {
    e.supplies = 0;
    const lost = Math.max(1, Math.round(e.crew * 0.2));
    e.crew = Math.max(1, e.crew - lost);
    e.log.push({ turn: ctx.s.turn, text: `断粮，饿死 ${lost} 人` });
  }
}

function atSea(ctx: Ctx, e: Expedition): boolean {
  // 返回 false 表示整支船队覆没
  if (!ctx.rng.chance(seaRisk(ctx, e))) return true;
  const total = e.boats.canoe + e.boats.sail;
  if (total > 1 && ctx.rng.chance(0.55)) {
    const kind = e.boats.canoe > 0 ? 'canoe' : 'sail';
    const capAll = e.boats.canoe * RULES.boats.canoe.cap + e.boats.sail * RULES.boats.sail.cap;
    const lost = Math.min(e.crew - 1, Math.round((e.crew * RULES.boats[kind].cap) / capAll));
    e.boats[kind] -= 1;
    e.crew -= lost;
    e.log.push({ turn: ctx.s.turn, text: `风暴打翻一条${kind === 'canoe' ? '独木舟' : '帆船'}，${lost} 人落海` });
    addEvent(ctx, { kind: 'storm', text: `「${e.name}」在海上遇到风暴，一条船沉没，${lost} 人落海。`, vis: { scope: 'dm' }, seats: e.seat ? [e.seat] : [], pos: e.pos, drama: 1 });
    return true;
  }
  loseExpedition(ctx, e, '在风暴中沉没');
  return false;
}

export function loseExpedition(ctx: Ctx, e: Expedition, cause: string): void {
  const s = ctx.s;
  e.status = 'lost';
  e.log.push({ turn: s.turn, text: cause });
  const leader = s.chars[e.leaderId];
  addEvent(ctx, {
    kind: 'shipwreck',
    text: `「${e.name}」${cause}，${e.crew} 人葬身大海。`,
    vis: { scope: 'dm' },
    seats: e.seat ? [e.seat] : [],
    pos: e.pos,
    drama: 3,
    fx: { kind: 'ripple', color: '#3f5b6b' },
    tags: ['grief'],
  });
  if (leader?.alive) {
    leader.away = undefined;
    killChar(ctx, leader.id, `随「${e.name}」${cause}`, e.pos);
  }
  if (e.seat && !e.personal) {
    s.pendingReports.push({
      seat: e.seat,
      expeditionId: e.id,
      kind: 'lost',
      arriveTurn: s.turn + Math.max(1, e.legTurns - e.legElapsed) + 1,
      leader: leader?.name ?? '?',
      regions: [],
      text: `「${e.name}」逾期未归，杳无音讯，恐已葬身大海。`,
    });
  }
}

function sail(ctx: Ctx, e: Expedition): void {
  e.legElapsed += 1;
  const t = Math.min(1, e.legElapsed / e.legTurns);
  e.pos = lerpVec(e.legFrom, e.legTo, t);
  eat(ctx, e);
  if (!atSea(ctx, e)) return;
  if (t < 1) return;
  if (e.destIslandId) {
    land(ctx, e, ctx.islands.get(e.destIslandId)!);
  } else {
    e.log.push({ turn: ctx.s.turn, text: '茫茫大海，一无所获，掉头返航' });
    startReturn(ctx, e, '一无所获');
  }
}

function hostSeats(ctx: Ctx, islandId: string, except?: SeatId): SeatId[] {
  return seatsOnIsland(ctx.s, islandId).filter((x) => x !== except);
}

function land(ctx: Ctx, e: Expedition, isl: IslandStatic): void {
  const s = ctx.s;
  const seat = e.seat!;
  const reg = landingRegion(ctx, isl.id, e.pos);
  if (!e.sighted.includes(isl.id)) e.sighted.push(isl.id);
  let hostility = RULES.voyage.landingHostileBase;
  if (Object.values(s.threats).some((t) => t.active && t.kind === 'pirates' && t.regionId === reg.id)) hostility += RULES.voyage.landingPirates;
  const st = settlementInRegion(s, reg.id);
  if (st && attitude(st, seat) < -30) hostility += 0.2;
  const hosts = hostSeats(ctx, isl.id, seat);
  if (hosts.some((h) => atWar(ctx, seat, h))) hostility += 0.25;
  const leader = s.chars[e.leaderId];
  if (ctx.rng.chance(hostility)) {
    const loss = Math.round(e.crew * ctx.rng.range(0.3, 0.6));
    e.crew = Math.max(1, e.crew - loss);
    e.log.push({ turn: s.turn, text: `在${isl.name}${reg.name}登陆受阻，折损 ${loss} 人，退回海上` });
    addEvent(ctx, {
      kind: 'landing_failed',
      text: `一支外来船队试图在${isl.name}的${reg.name}靠岸，被击退。`,
      vis: { scope: 'public', islands: [isl.id] },
      seats: [seat],
      islandId: isl.id,
      pos: reg.center,
      drama: 2,
      fx: { kind: 'battle' },
    });
    if (leader?.alive && ctx.rng.chance(0.3)) {
      leader.away = undefined;
      killChar(ctx, leader.id, `在${isl.name}登陆时战死`, reg.center);
      if (!s.chars[e.leaderId]?.alive) {
        // 船队换人领航
        e.name = `${e.name}（残部）`;
      }
    }
    startReturn(ctx, e, '登陆受阻');
    return;
  }
  e.status = 'landed';
  e.islandId = isl.id;
  e.regionId = reg.id;
  e.landedTurn = s.turn;
  e.pos = offshorePoint(isl, reg.center, 10);
  e.stay = 0;
  if (!e.landedOn.includes(isl.id)) e.landedOn.push(isl.id);
  if (!e.explored.includes(reg.id)) e.explored.push(reg.id);
  if (e.purpose === 'explore') for (const n of reg.neighbors.slice(0, 2)) if (!e.explored.includes(n)) e.explored.push(n);
  e.log.push({ turn: s.turn, text: `在${isl.name}的${reg.name}登陆` });
  for (const x of Object.values(s.settlements)) if (x.islandId === isl.id && !x.factionId) addAttitude(x, seat, e.purpose === 'trade' || e.purpose === 'envoy' ? 3 : -5);
  // 主人方立即知道有外人来了；来者的身世要靠领队自报
  const home = ctx.islands.get(e.fromIslandId)!;
  for (const h of hosts) {
    contactOneWay(ctx, h, seat, `${e.name}在${reg.name}登陆`);
    const k = s.seats[h].knowledge[home.id];
    if (k && k.level < 2 && home.id !== s.seats[h].homeIslandId) {
      k.level = 2;
      k.bearing = bearingBetween(isl.center, home.center);
      k.heardTurn ??= s.turn;
      k.sources.push(`${e.name}自述来历`);
    }
    privateNote(ctx, h, `一支外来船队在${reg.name}登陆：领队${leader?.name ?? '?'}自称来自${DIR_LABEL[bearingBetween(isl.center, home.center)]}方的「${home.name}」，奉 ${seatLabel(s, seat)}（${seat}）之命，来意：${PURPOSE_LABEL[e.purpose]}。`, {
      kind: 'foreigners',
      drama: 3,
      pos: reg.center,
    });
  }
  addEvent(ctx, {
    kind: 'landing',
    text: `${leader?.name ?? '?'}率「${e.name}」在${isl.name}的${reg.name}登陆${isl.kind === 'main' ? '' : '（小岛）'}。`,
    vis: { scope: 'public', islands: [isl.id] },
    seats: [seat, ...hosts],
    islandId: isl.id,
    regionId: reg.id,
    pos: reg.center,
    drama: 3,
    fx: { kind: 'stamp', label: '登陆', color: s.seats[seat].color },
    tags: ['landing'],
  });
  // 回报：本人在船上→立刻；≥2 条船→派一条船回报；出使→托当地人捎信（多一年）；否则等船队回来
  if (e.personal) {
    deliverExpeditionNews(ctx, e, hosts[0], '你亲自踏上了这片土地');
  } else if (e.boats.canoe + e.boats.sail >= 2 && e.crew >= 4) {
    const kind = e.boats.canoe > 0 ? 'canoe' : 'sail';
    e.boats[kind] -= 1;
    e.crew -= 2;
    scheduleReport(ctx, e, Math.max(1, Math.ceil(dist(e.pos, e.home) / e.speed)), hosts[0], { boat: kind, crew: 2 });
  } else if (e.purpose === 'envoy' && hosts.length) {
    scheduleReport(ctx, e, Math.max(1, Math.ceil(dist(e.pos, e.home) / e.speed)) + 1, hosts[0]);
  }
}

type Messenger = NonNullable<PendingReport['messenger']>;

function scheduleReport(ctx: Ctx, e: Expedition, turns: number, host?: SeatId, messenger?: Messenger): void {
  const isl = ctx.islands.get(e.islandId!)!;
  const leader = ctx.s.chars[e.leaderId];
  ctx.s.pendingReports.push({
    seat: e.seat!,
    expeditionId: e.id,
    islandId: e.islandId,
    kind: 'landing',
    arriveTurn: ctx.s.turn + turns,
    leader: leader?.name ?? '?',
    regions: [...e.explored],
    contact: host,
    text: `${messenger ? '回报船' : '当地人捎来的信'}抵达：「${e.name}」已在${isl.name}登陆${host ? `，并见到了 ${host} 的人` : ''}`,
    messenger,
  });
  e.reportSent = true;
}

/** 回报送达：确认存在、记登陆、记已探明区域与接触 */
export function deliverExpeditionNews(ctx: Ctx, e: Expedition, host?: SeatId, lead?: string): void {
  const s = ctx.s;
  const seat = e.seat!;
  const news: string[] = [];
  for (const id of e.sighted) if (confirmIsland(ctx, seat, id, `${e.name}亲眼所见`)) news.push(`确认「${ctx.islands.get(id)!.name}」存在`);
  for (const id of e.landedOn) if (creditLanding(ctx, seat, id, e.personal)) news.push(`登陆「${ctx.islands.get(id)!.name}」获裁判承认`);
  const st = s.seats[seat];
  for (const r of e.explored) if (!st.explored.includes(r)) st.explored.push(r);
  if (host) contactOneWay(ctx, seat, host, `${e.name}在${ctx.islands.get(e.islandId ?? e.fromIslandId)!.name}遇见`);
  e.reportSent = true;
  e.news = { status: e.status, islandId: e.islandId, regionId: e.regionId, turn: s.turn };
  privateNote(ctx, seat, `${lead ? `${lead}。` : ''}${news.length ? news.join('；') : `「${e.name}」带回了消息`}。`, {
    kind: 'report',
    drama: news.length ? 3 : 1,
    pos: e.regionId ? ctx.map.regions[e.regionId].center : e.pos,
    fx: news.some((x) => x.includes('登陆')) ? { kind: 'reveal', islandId: e.islandId ?? '', seat } : undefined,
  });
}

export function deliverReports(ctx: Ctx): void {
  const s = ctx.s;
  const due = s.pendingReports.filter((r) => r.arriveTurn <= s.turn);
  s.pendingReports = s.pendingReports.filter((r) => r.arriveTurn > s.turn);
  for (const r of due) {
    const e = s.expeditions[r.expeditionId];
    if (r.kind === 'lost') {
      if (e) e.news = { status: 'lost', turn: s.turn };
      privateNote(ctx, r.seat, r.text, { kind: 'report', drama: 2, tags: ['grief'] });
      continue;
    }
    const m = r.messenger;
    if (m && ctx.rng.chance(RULES.voyage.reportLoss)) {
      privateNote(ctx, r.seat, `本该带回「${e?.name ?? ''}」消息的回报船，至今未见踪影。`, { kind: 'report', drama: 1 });
      if (e) e.reportSent = false;
      continue;
    }
    if (m) {
      const f = s.factions[s.seats[r.seat].factionId];
      f.boats[m.boat] += 1;
      f.band += m.crew;
    }
    if (!e) continue;
    deliverExpeditionNews(ctx, e, r.contact, r.text);
  }
}

function onIsland(ctx: Ctx, e: Expedition): void {
  const s = ctx.s;
  if (e.detained) return;
  e.stay += 1;
  // 在岛上靠采集补给，只吃三分之一口粮
  e.supplies = Math.max(0, e.supplies - Math.ceil(e.crew / 3));
  const isl = ctx.islands.get(e.islandId!)!;
  const seat = e.seat!;
  const hosts = hostSeats(ctx, isl.id, seat);
  const more = () => {
    for (const rid of e.explored) {
      const n = ctx.map.regions[rid].neighbors.find((x) => !e.explored.includes(x) && ctx.map.regions[x].islandId === isl.id);
      if (n) {
        e.explored.push(n);
        if (e.reportSent) exploreRegion(ctx, seat, n, 'expedition');
        return ctx.map.regions[n].name;
      }
    }
    return null;
  };
  switch (e.purpose) {
    case 'explore': {
      const n = more();
      if (n) e.log.push({ turn: s.turn, text: `深入踏勘${n}` });
      // 小岛遗迹：顺手发掘
      const ruin = e.explored.find((r) => ctx.map.regions[r].feature === 'ruins' && (s.ruins[r] ?? 0) > 0);
      if (ruin && isl.kind === 'islet' && !Object.values(s.threats).some((t) => t.active && t.regionId === ruin)) {
        digForExpedition(ctx, e, ruin);
      }
      if (e.stay >= 2) startReturn(ctx, e, '探索完毕');
      break;
    }
    case 'trade': {
      const goods = SPECIALTY_GOODS[isl.specialty?.key ?? 'grain'];
      const amount = Math.round(e.crew * 1.6);
      e.cargo[goods] = (e.cargo[goods] ?? 0) + amount;
      e.log.push({ turn: s.turn, text: `用随船货物换得当地特产` });
      for (const x of Object.values(s.settlements)) if (x.islandId === isl.id && !x.factionId) addAttitude(x, seat, 4);
      startReturn(ctx, e, '通商完毕');
      break;
    }
    case 'raid': {
      const targets = Object.values(s.settlements).filter((x) => x.islandId === isl.id && x.kind !== 'temple' && (x.regionId === e.regionId || ctx.map.regions[e.regionId!].neighbors.includes(x.regionId)));
      const t = targets.sort((a, b) => b.pop - a.pop)[0];
      if (t) raidByExpedition(ctx, e, t);
      startReturn(ctx, e, '劫掠完毕');
      break;
    }
    case 'settle': {
      if (!settlementInRegion(s, e.regionId!) && e.crew >= 4) {
        const reg = ctx.map.regions[e.regionId!];
        const st: Settlement = {
          id: newId(s, 'S'),
          name: settlementName(ctx.rng, reg.name, 'founded'),
          kind: 'founded',
          islandId: isl.id,
          regionId: reg.id,
          pos: { ...reg.center },
          pop: e.crew - 1,
          factionId: e.factionId,
          attitude: { [seat]: 60 },
          loyalty: 75,
          buildings: [],
        };
        s.settlements[st.id] = st;
        const leader = s.chars[e.leaderId];
        if (leader?.alive) {
          leader.away = undefined;
          leader.islandId = isl.id;
          leader.regionId = reg.id;
          leader.settlementId = st.id;
          leader.tags.push('leader');
          st.leaderId = leader.id;
        }
        const f = s.factions[e.factionId];
        f.boats.canoe += e.boats.canoe;
        f.boats.sail += e.boats.sail;
        e.status = 'home';
        e.crew = 0;
        addEvent(ctx, {
          kind: 'colony',
          text: `${seatLabel(s, seat)}的移民在${isl.name}的${reg.name}立起新聚落「${st.name}」。`,
          vis: { scope: 'public', islands: [isl.id] },
          seats: [seat, ...hosts],
          islandId: isl.id,
          pos: reg.center,
          drama: 3,
          fx: { kind: 'stamp', label: '拓殖', color: s.seats[seat].color },
        });
        if (!e.reportSent) s.pendingReports.push({ seat, expeditionId: e.id, islandId: isl.id, kind: 'landing', arriveTurn: s.turn + Math.max(1, Math.ceil(dist(e.pos, e.home) / e.speed)) + 1, leader: leader?.name ?? '?', regions: [...e.explored], contact: hosts[0], text: `移民船队托人捎信回来：已在${isl.name}立寨。` });
      } else {
        more();
        if (e.stay >= 2) startReturn(ctx, e, '无处安家');
      }
      break;
    }
    case 'envoy': {
      if (hosts.length) {
        const host = hosts[0];
        e.status = 'resident';
        e.hostSeat = host;
        const hf = s.factions[s.seats[host].factionId];
        const cap = (hf.capitalId && s.settlements[hf.capitalId]) || controlled(s, hf.id).find((x) => x.islandId === isl.id);
        if (cap && cap.islandId === isl.id) {
          e.regionId = cap.regionId;
          e.pos = offshorePoint(isl, cap.pos, 10);
          if (!e.explored.includes(cap.regionId)) e.explored.push(cap.regionId);
        }
        ensureContact(ctx, host, seat, '使节驻节');
        privateNote(ctx, host, `${seatLabel(s, seat)}的使节「${e.name}」在你这里住了下来。`, { kind: 'envoy', drama: 2 });
        e.log.push({ turn: s.turn, text: `驻节于 ${host} 处` });
      } else {
        more();
        if (e.stay >= 2) startReturn(ctx, e, '无人可访');
      }
      break;
    }
  }
}

function digForExpedition(ctx: Ctx, e: Expedition, regionId: string): void {
  const s = ctx.s;
  if (!ctx.rng.chance(RULES.excavate.success)) return;
  s.ruins[regionId] -= 1;
  const st = s.seats[e.seat!];
  const pool = ctx.map.islands.filter((i) => i.kind === 'main' && i.id !== st.homeIslandId && (st.knowledge[i.id]?.level ?? 0) < 3);
  if (!pool.length) return;
  const isl = ctx.rng.pick(pool);
  const k = st.knowledge[isl.id];
  k.fragments += 1;
  const from = ctx.islands.get(st.homeIslandId)!;
  k.bearing = bearingBetween(from.center, isl.center);
  k.falseFrom = undefined;
  if (k.level < 2) k.level = 2;
  if (k.fragments >= 2) {
    k.level = 3;
    k.confirmedTurn = s.turn;
  }
  k.sources.push(`${e.name}在小岛遗迹所得`);
  e.log.push({ turn: s.turn, text: `在小岛遗迹掘得星图残片（指向「${isl.name}」）` });
  addEvent(ctx, { kind: 'dig', text: `「${e.name}」在小岛遗迹里掘出一片星图残片，所绘为「${isl.name}」。`, vis: { scope: 'dm' }, seats: [e.seat!], pos: ctx.map.regions[regionId].center, drama: 2 });
}

function raidByExpedition(ctx: Ctx, e: Expedition, t: Settlement): void {
  const s = ctx.s;
  const seat = e.seat!;
  const A = e.crew * 0.6;
  const D = t.pop * RULES.combat.popWeight * (t.buildings.includes('wall') ? RULES.combat.wall : 1);
  const win = ctx.rng.chance(A / (A + D));
  if (win) {
    const food = Math.round(t.pop * 0.4);
    const shells = Math.round(t.pop * 0.05);
    e.cargo.food = (e.cargo.food ?? 0) + food;
    e.cargo.shells = (e.cargo.shells ?? 0) + shells;
    e.crew = Math.max(1, Math.round(e.crew * 0.94));
  } else e.crew = Math.max(1, Math.round(e.crew * 0.8));
  addAttitude(t, seat, RULES.attitude.raid);
  const owner = t.factionId ? s.factions[t.factionId]?.seat : undefined;
  addEvent(ctx, {
    kind: 'raid',
    text: `海上来客「${e.name}」${win ? '劫掠了' : '袭击'}「${t.name}」${win ? '' : '，被击退'}。`,
    vis: { scope: 'public', islands: [t.islandId] },
    seats: owner ? [seat, owner] : [seat],
    islandId: t.islandId,
    pos: t.pos,
    drama: 2,
    fx: { kind: 'battle' },
  });
}

function resident(ctx: Ctx, e: Expedition): void {
  const s = ctx.s;
  const host = e.hostSeat;
  if (!host || !e.seat || e.detained) return;
  if (!e.reportSent || e.news.status === 'sailing') return;
  const hf = s.factions[s.seats[host].factionId];
  const isl = ctx.islands.get(e.islandId!)!;
  const pub = s.events.filter((x) => x.turn === s.turn && x.vis.scope === 'public' && (!x.vis.islands || x.vis.islands.includes(isl.id))).map((x) => x.text);
  const line = `${hf.name ? `「${hf.name}」` : `${s.seats[host].label} 一方`}人口约 ${Math.round((hf.band + controlled(s, hf.id).reduce((a, x) => a + x.pop, 0)) / 10) * 10}`;
  privateNote(ctx, e.seat, `【使节见闻·${isl.name}】${line}${pub.length ? `；本年岛上：${pub.slice(0, 3).join(' / ')}` : '；岛上无大事'}。`, { kind: 'envoy_report' });
  e.news = { status: 'resident', islandId: e.islandId, regionId: e.regionId, turn: s.turn };
}

function returnLeg(ctx: Ctx, e: Expedition): void {
  const s = ctx.s;
  e.legElapsed += 1;
  const t = Math.min(1, e.legElapsed / e.legTurns);
  e.pos = lerpVec(e.legFrom, e.legTo, t);
  eat(ctx, e);
  if (!atSea(ctx, e)) return;
  if (t < 1) return;
  // 归港
  const f = s.factions[e.factionId];
  f.band += e.crew;
  f.boats.canoe += e.boats.canoe;
  f.boats.sail += e.boats.sail;
  for (const [k, v] of Object.entries(e.cargo)) f.res[k as keyof typeof f.res] += v ?? 0;
  f.res.food += Math.max(0, e.supplies);
  const leader = s.chars[e.leaderId];
  if (leader?.alive) leader.away = undefined;
  e.status = 'home';
  e.log.push({ turn: s.turn, text: '归港' });
  if (e.seat) {
    const before = e.reportSent;
    deliverExpeditionNews(ctx, e, e.hostSeat, `「${e.name}」归港，${e.crew} 人生还${Object.keys(e.cargo).length ? '，带回货物' : ''}`);
    if (!before && !e.sighted.length) privateNote(ctx, e.seat, `「${e.name}」在海上转了一圈，什么也没找到。`, { kind: 'report' });
  }
}
