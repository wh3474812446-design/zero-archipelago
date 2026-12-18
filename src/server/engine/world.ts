// 世界年度推进：产出与口粮、聚落兴衰、海盗、中立商船（跨岛消息的早期载体）、天灾异象、商路与情报共享。
import { DIR_LABEL, PACT_LABEL, resText } from '../../shared/catalog.ts';
import { dist } from '../../shared/geom.ts';
import { SEAT_IDS, type Res, type SeatId } from '../../shared/types.ts';
import { shareIntel } from './act-diplomacy.ts';
import { yearlyLife } from './life.ts';
import { RULES } from './rules.ts';
import {
  addAttitude,
  addEvent,
  bearingBetween,
  canAfford,
  controlled,
  gain,
  hasPresence,
  offshorePoint,
  pay,
  privateNote,
  seatChar,
  seatLabel,
  seatsOnIsland,
  type Ctx,
} from './state.ts';

export function worldTick(ctx: Ctx): void {
  const plague = new Set<string>();
  economy(ctx);
  settlements(ctx);
  tradeRoutes(ctx);
  intelTreaties(ctx);
  pirates(ctx);
  merchants(ctx);
  randomEvents(ctx, plague);
  yearlyLife(ctx, plague);
  expireProposals(ctx);
  ctx.s.storm = 0.6 + ctx.rng.next() * 0.7 + (ctx.s.storm > 1.4 ? 0.2 : 0);
}

function economy(ctx: Ctx): void {
  const s = ctx.s;
  for (const f of Object.values(s.factions)) {
    const own = controlled(s, f.id);
    const base = ctx.map.regions[f.baseRegionId];
    const q = (lvl: number) => lvl / 3;
    let food = f.band * RULES.forage * q(Math.max(base?.res.food ?? 2, base?.res.fish ?? 0));
    const t: Partial<Res> = {};
    for (const st of own) {
      const r = ctx.map.regions[st.regionId];
      const granary = st.buildings.includes('granary') ? 1.15 : 1;
      food += st.pop * RULES.tribute.food * q(Math.max(r.res.food, r.res.fish)) * granary;
      t.wood = (t.wood ?? 0) + st.pop * RULES.tribute.wood * q(r.res.wood);
      t.stone = (t.stone ?? 0) + st.pop * RULES.tribute.stone * q(r.res.stone);
      t.ore = (t.ore ?? 0) + st.pop * RULES.tribute.ore * q(r.res.ore);
      t.shells = (t.shells ?? 0) + st.pop * RULES.tribute.shells;
      if (st.buildings.includes('shrine')) f.prestige += RULES.attitude.shrineYearly;
      if (st.buildings.includes('school')) f.prestige += 1;
    }
    const upkeep = f.band * RULES.upkeep.perBand + f.soldiers * RULES.upkeep.perSoldierExtra + (f.seat ? RULES.upkeep.leader : 0);
    f.res.food += food - upkeep;
    gain(f.res, t);
    // 腐坏
    const hasGranary = own.some((x) => x.buildings.includes('granary'));
    if (f.res.food > RULES.spoil.threshold) f.res.food -= (f.res.food - RULES.spoil.threshold) * (hasGranary ? RULES.spoil.granary : RULES.spoil.noGranary);
    if (f.res.food < 0) {
      const lost = Math.ceil(f.band * 0.1);
      f.band = Math.max(0, f.band - lost);
      if (f.soldiers > f.band) f.soldiers = f.band;
      for (const st of own) st.loyalty = Math.max(0, st.loyalty - 10);
      f.res.food = 0;
      if (f.seat && lost > 0) privateNote(ctx, f.seat, `存粮见底，${lost} 名追随者饿散了，各聚落人心浮动。`, { kind: 'famine', drama: 2 });
    }
    for (const k of Object.keys(f.res) as (keyof Res)[]) if (f.res[k] < 0) f.res[k] = 0;
  }
}

function settlements(ctx: Ctx): void {
  const s = ctx.s;
  for (const st of Object.values(s.settlements)) {
    const f = st.factionId ? s.factions[st.factionId] : null;
    const famine = f ? f.res.food <= 0 : false;
    const g = famine ? RULES.growth.famine : RULES.growth.base + (st.buildings.includes('granary') ? RULES.growth.granary : 0);
    st.pop = Math.max(1, Math.min(RULES.growth.cap, st.pop * (1 + g)));
    for (const k of Object.keys(st.attitude) as SeatId[]) {
      const v = st.attitude[k] ?? 0;
      st.attitude[k] = Math.round(v - v * RULES.attitude.drift);
    }
    if (f) {
      st.loyalty += (RULES.loyalty.target - st.loyalty) * RULES.loyalty.rate;
      if (st.loyalty < RULES.loyalty.revoltBelow) {
        const owner = f.seat;
        st.factionId = undefined;
        st.loyalty = 50;
        if (f.capitalId === st.id) f.capitalId = controlled(s, f.id)[0]?.id;
        addEvent(ctx, {
          kind: 'revolt',
          text: `「${st.name}」不堪${f.name ? `「${f.name}」` : '统治'}，举寨叛离。`,
          vis: { scope: 'public', islands: [st.islandId] },
          seats: owner ? [owner] : [],
          islandId: st.islandId,
          pos: st.pos,
          drama: 2,
        });
      }
    }
    if (st.siege && st.siege.since < s.turn) {
      st.siege.progress -= 30;
      if (st.siege.progress <= 0) st.siege = undefined;
    }
  }
}

function tradeRoutes(ctx: Ctx): void {
  const s = ctx.s;
  for (const t of Object.values(s.treaties)) {
    if (t.status !== 'active' || t.kind !== 'trade_route') continue;
    const [a, b] = t.parties;
    const fa = s.factions[s.seats[a].factionId];
    const fb = s.factions[s.seats[b].factionId];
    const give = t.give ?? {};
    const want = t.want ?? {};
    if (canAfford(fa.res, give) && canAfford(fb.res, want)) {
      pay(fa.res, give);
      gain(fb.res, give);
      pay(fb.res, want);
      gain(fa.res, want);
      privateNote(ctx, a, `商路往来：付出 ${resText(give)}，收到 ${resText(want)}。`, { kind: 'trade' });
      privateNote(ctx, b, `商路往来：付出 ${resText(want)}，收到 ${resText(give)}。`, { kind: 'trade' });
    } else {
      const short = !canAfford(fa.res, give) ? a : b;
      privateNote(ctx, a, `今年商路中断：${seatLabel(s, short)} 拿不出约定的货。`, { kind: 'trade' });
      privateNote(ctx, b, `今年商路中断：${seatLabel(s, short)} 拿不出约定的货。`, { kind: 'trade' });
    }
  }
}

function intelTreaties(ctx: Ctx): void {
  for (const t of Object.values(ctx.s.treaties)) if (t.status === 'active' && t.kind === 'intel_share') shareIntel(ctx, t);
}

function pirates(ctx: Ctx): void {
  const s = ctx.s;
  for (const th of Object.values(s.threats)) {
    if (!th.active || th.kind !== 'pirates') continue;
    th.strength = Math.min(60, th.strength + RULES.pirates.growth);
    if (!ctx.rng.chance(RULES.pirates.raidChance)) continue;
    const targets = Object.values(s.settlements).filter((x) => x.islandId === th.islandId && x.kind !== 'pirate_cove' && ctx.map.regions[x.regionId].coastal);
    if (!targets.length) continue;
    const st = ctx.rng.pick(targets);
    const loss = Math.max(1, Math.round(st.pop * RULES.pirates.popLoss));
    st.pop -= loss;
    const f = st.factionId ? s.factions[st.factionId] : null;
    let took = '';
    if (f) {
      const food = Math.round(f.res.food * 0.1);
      f.res.food -= food;
      took = `，抢走存粮 ${food}`;
    }
    addEvent(ctx, {
      kind: 'pirate_raid',
      text: `海盗「${th.name}」夜袭「${st.name}」，掳走 ${loss} 人${took}。`,
      vis: { scope: 'public', islands: [th.islandId] },
      seats: f?.seat ? [f.seat] : [],
      islandId: th.islandId,
      pos: st.pos,
      drama: 1,
      fx: { kind: 'battle' },
    });
  }
}

function merchants(ctx: Ctx): void {
  const s = ctx.s;
  for (const m of Object.values(s.merchants)) {
    if (m.status === 'docked') {
      m.dockLeft -= 1;
      if (m.dockLeft > 0) continue;
      const next = m.route[(m.leg + 1) % m.route.length];
      const nextIsl = ctx.islands.get(next)!;
      const port = Object.values(s.settlements).find((x) => x.islandId === next && x.kind === 'trade_post');
      const to = offshorePoint(nextIsl, port?.pos ?? nextIsl.center);
      m.lastIslandId = m.islandId;
      m.islandId = undefined;
      m.status = 'sailing';
      m.from = { ...m.pos };
      m.to = to;
      m.legTurns = Math.max(1, Math.ceil(dist(m.from, m.to) / RULES.merchant.speed));
      m.legElapsed = 0;
      m.leg = (m.leg + 1) % m.route.length;
      continue;
    }
    m.legElapsed += 1;
    const t = Math.min(1, m.legElapsed / m.legTurns);
    m.pos = { x: m.from.x + (m.to.x - m.from.x) * t, y: m.from.y + (m.to.y - m.from.y) * t };
    if (t < 1) continue;
    m.status = 'docked';
    m.islandId = m.route[m.leg];
    m.dockLeft = RULES.merchant.dockTurns + 1;
    const here = ctx.islands.get(m.islandId)!;
    const port = Object.values(s.settlements).find((x) => x.islandId === here.id && x.kind === 'trade_post');
    // 带来远方的消息：在岛上有人、并知道商埠所在的席位能听到
    const from = m.lastIslandId ? ctx.islands.get(m.lastIslandId) : undefined;
    for (const seat of SEAT_IDS) {
      if (!hasPresence(s, seat, here.id)) continue;
      if (port && !s.seats[seat].explored.includes(port.regionId)) continue;
      const lines: string[] = [`中立商船「${m.name}」靠岸${port ? `「${port.name}」` : ''}`];
      if (from && from.id !== s.seats[seat].homeIslandId && ctx.rng.chance(RULES.merchant.rumorChance)) {
        const k = s.seats[seat].knowledge[from.id];
        if (k.level === 0) {
          k.level = 1;
          const roughDir = bearingBetween(here.center, from.center);
          k.bearing = roughDir;
          k.heardTurn = s.turn;
          k.sources.push(`商船「${m.name}」的传闻`);
          lines.push(`船主${m.captain}说，他们刚从${DIR_LABEL[roughDir]}方一座叫「${from.name}」的${from.kind === 'main' ? '大岛' : '小岛'}过来`);
        } else lines.push(`船主说起「${from.name}」近来的事`);
      }
      lines.push(`靠港期间可与之交易，或花贝 ${RULES.merchant.mapPrice} 买星图（目标填 ${m.id}）`);
      privateNote(ctx, seat, `${lines.join('；')}。`, { kind: 'merchant', drama: lines.length > 2 ? 2 : 0 });
    }
  }
}

function randomEvents(ctx: Ctx, plague: Set<string>): void {
  const s = ctx.s;
  for (const isl of ctx.map.islands.filter((i) => i.kind === 'main')) {
    if (!ctx.rng.chance(RULES.events.perIslandChance)) continue;
    const factions = Object.values(s.factions).filter((f) => f.islandId === isl.id || controlled(s, f.id).some((x) => x.islandId === isl.id));
    const seatsHere = seatsOnIsland(s, isl.id);
    const hasVolcano = isl.regionIds.some((r) => ctx.map.regions[r].feature === 'volcano');
    const kinds = ['harvest', 'drought', 'plague', 'storm', 'whale', 'driftwood', 'artisan', ...(hasVolcano ? ['volcano', 'volcano'] : [])];
    const kind = ctx.rng.pick(kinds);
    const pub = (text: string, drama = 1) =>
      addEvent(ctx, { kind: `omen_${kind}`, text, vis: { scope: 'public', islands: [isl.id] }, seats: seatsHere, islandId: isl.id, pos: isl.center, drama });
    switch (kind) {
      case 'harvest':
        for (const f of factions) f.res.food *= 1.2;
        for (const st of Object.values(s.settlements)) if (st.islandId === isl.id) st.pop *= 1.02;
        pub(`${isl.name}风调雨顺，今年是个丰年。`, 0);
        break;
      case 'drought':
        for (const f of factions) f.res.food *= 0.75;
        for (const st of Object.values(s.settlements)) if (st.islandId === isl.id) st.loyalty = Math.max(0, st.loyalty - 5);
        pub(`${isl.name}大旱，溪水见底，存粮折损四分之一。`, 1);
        break;
      case 'plague':
        plague.add(isl.id);
        for (const st of Object.values(s.settlements)) if (st.islandId === isl.id) st.pop *= 0.94;
        pub(`${isl.name}起了疫病，各村都有人倒下。`, 2);
        break;
      case 'storm':
        s.storm += 0.4;
        pub(`${isl.name}外海连月风暴，渔船不敢出港——今年远航格外凶险。`, 1);
        break;
      case 'whale': {
        const coastal = Object.values(s.settlements).filter((x) => x.islandId === isl.id && ctx.map.regions[x.regionId].coastal);
        if (!coastal.length) break;
        const st = ctx.rng.pick(coastal);
        const f = st.factionId ? s.factions[st.factionId] : null;
        if (f) f.res.food += 15;
        st.pop += 2;
        pub(`一头巨鲸搁浅在「${st.name}」外的滩上，全村吃了一冬。`, 0);
        break;
      }
      case 'driftwood': {
        const others = ctx.map.islands.filter((i) => i.id !== isl.id && i.kind === 'main');
        const src = ctx.rng.pick(others);
        const dir = bearingBetween(isl.center, src.center);
        for (const seat of seatsHere) {
          const k = s.seats[seat].knowledge[src.id];
          if (k.level === 0 && src.id !== s.seats[seat].homeIslandId) {
            k.level = 1;
            k.bearing = dir;
            k.heardTurn = s.turn;
            k.sources.push('漂流木');
            privateNote(ctx, seat, `${DIR_LABEL[dir]}边的海滩上漂来一截刻有陌生纹样的木头——海那边有人。`, { kind: 'knowledge', drama: 2 });
          }
        }
        pub(`${isl.name}${DIR_LABEL[dir]}岸漂来刻着陌生纹样的木头。`, 1);
        break;
      }
      case 'volcano': {
        pub(`${isl.name}的火山喷出冲天烟柱，数日不散。`, 2);
        for (const seat of SEAT_IDS) {
          const c = seatChar(s, seat);
          if (!c || c.islandId === isl.id) continue;
          const here = ctx.islands.get(c.islandId)!;
          if (dist(here.center, isl.center) > 2400) continue;
          const k = s.seats[seat].knowledge[isl.id];
          const dir = bearingBetween(here.center, isl.center);
          if (k.level === 0) {
            k.level = 1;
            k.bearing = dir;
            k.heardTurn = s.turn;
            k.sources.push('远方烟柱');
            privateNote(ctx, seat, `${DIR_LABEL[dir]}方海天相接处升起一道黑色烟柱，数日不散——那里一定有陆地，而且是座大岛。`, { kind: 'knowledge', drama: 3 });
          } else if (k.level === 1) {
            k.level = 2;
            k.bearing = dir;
            k.sources.push('远方烟柱');
            privateNote(ctx, seat, `${DIR_LABEL[dir]}方又见烟柱，与传闻的方位对上了。`, { kind: 'knowledge', drama: 2 });
          }
        }
        break;
      }
      case 'artisan': {
        const best = factions.filter((f) => f.seat && f.research).sort((a, b) => b.prestige - a.prestige)[0];
        if (!best || !best.seat) break;
        best.research!.progress += 3;
        privateNote(ctx, best.seat, `一位流浪工匠在你这里住了一季，留下些手艺（钻研进度+3）。`, { kind: 'artisan', drama: 0 });
        pub(`一位流浪工匠来到${isl.name}，又悄然离去。`, 0);
        break;
      }
    }
  }
  for (const st of Object.values(s.settlements)) for (const seat of SEAT_IDS) if ((st.attitude[seat] ?? 0) !== 0 && st.factionId) addAttitude(st, seat, 0);
}

function expireProposals(ctx: Ctx): void {
  const s = ctx.s;
  for (const p of Object.values(s.proposals)) {
    if (p.status === 'pending' && s.turn - p.turn >= RULES.proposals.expireTurns) {
      p.status = 'expired';
      privateNote(ctx, p.from, `你给 ${p.to} 的「${PACT_LABEL[p.kind]}」提议无人回应，已作废。`, { kind: 'diplomacy' });
    }
  }
}
