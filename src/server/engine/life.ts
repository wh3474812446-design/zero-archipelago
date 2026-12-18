// 生老病死与投胎（方案 §3.4）：意识随意投胎，可投回本势力、同岛他人或他岛；投胎后只带裁判写的记忆摘要。
import { KNOWLEDGE_LABEL, PACT_LABEL } from '../../shared/catalog.ts';
import { Rng } from '../../shared/rng.ts';
import type { Character, Faction, SeatId, Vec2 } from '../../shared/types.ts';
import { NPC_ROLES, NamePool } from './names.ts';
import { confirmIsland } from './progress.ts';
import { RULES } from './rules.ts';
import { addEvent, age, charPos, controlled, hasTech, newId, people, privateNote, seatFaction, seatLabel, type Ctx } from './state.ts';

function namePool(ctx: Ctx): NamePool {
  const pool = new NamePool(new Rng(ctx.rng.int(1, 1e9)));
  for (const c of Object.values(ctx.s.chars)) if (c.alive) pool.reserve(c.name);
  return pool;
}

export function spawnNpc(
  ctx: Ctx,
  where: { islandId: string; regionId: string; settlementId?: string },
  opts: { ageMin: number; ageMax: number; role?: string; factionId?: string; sex?: 'm' | 'f'; parents?: string[] },
): Character {
  const s = ctx.s;
  const sex = opts.sex ?? (ctx.rng.chance(0.5) ? 'f' : 'm');
  const a = ctx.rng.int(opts.ageMin, opts.ageMax);
  const c: Character = {
    id: newId(s, 'C'),
    name: namePool(ctx).person(sex),
    sex,
    born: s.year - a,
    islandId: where.islandId,
    regionId: where.regionId,
    settlementId: where.settlementId,
    role: opts.role ?? (a < 6 ? '孩童' : a < 15 ? ctx.rng.pick(['少年', '孩童', '放牛娃']) : ctx.rng.pick(NPC_ROLES)),
    alive: true,
    factionId: opts.factionId,
    parents: opts.parents ?? [],
    children: [],
    bonds: {},
    health: 100,
    tags: [],
  };
  s.chars[c.id] = c;
  return c;
}

export function killChar(ctx: Ctx, charId: string, cause: string, pos?: Vec2): void {
  const s = ctx.s;
  const c = s.chars[charId];
  if (!c || !c.alive) return;
  const where = pos ?? charPos(s, ctx.map, c);
  c.alive = false;
  c.died = { year: s.year, turn: s.turn, cause };
  const isl = ctx.islands.get(c.islandId);
  // 聚落首领空缺
  for (const st of Object.values(s.settlements)) {
    if (st.leaderId === c.id) {
      const heir = Object.values(s.chars).find((x) => x.alive && x.settlementId === st.id && age(s, x) >= 18 && !x.seat);
      st.leaderId = heir?.id;
      if (heir && !heir.tags.includes('leader')) heir.tags.push('leader');
    }
  }
  // 情感钩子：与五家之一交情深的人去世
  for (const seat of Object.values(s.seats)) {
    const body = s.chars[seat.charId];
    if (!body?.alive || body.id === c.id) continue;
    const b = body.bonds[c.id] ?? 0;
    const rel = body.spouseId === c.id ? '你的配偶' : c.parents.includes(body.id) ? '你的孩子' : b >= 40 ? '你的挚友' : b >= 25 ? '你的旧识' : null;
    if (rel) privateNote(ctx, seat.id, `${rel}${c.name}${cause.startsWith('随') || cause.startsWith('在') ? '' : '因'}${cause}，离开了人世。`, { kind: 'grief', drama: 2, tags: ['grief'] });
  }
  const seatBody = c.seat;
  addEvent(ctx, {
    kind: 'death',
    text: `${c.name}（${c.role}，${age(s, c)}岁）${cause}${isl ? `，殁于${isl.name}` : ''}。`,
    vis: { scope: 'public', islands: [c.islandId] },
    seats: seatBody ? [seatBody] : [],
    islandId: c.islandId,
    pos: where,
    drama: seatBody ? 3 : 1,
    tags: seatBody ? ['death', 'seat_death'] : ['death'],
  });
  if (seatBody) reincarnate(ctx, seatBody, c, cause, where);
}

function reincarnate(ctx: Ctx, seat: SeatId, dead: Character, cause: string, deathPos: Vec2): void {
  const s = ctx.s;
  const st = s.seats[seat];
  const f = seatFaction(s, seat);
  const w = ctx.cfg.reincarnation;
  st.stats.deaths += 1;
  const last = st.incarnations[st.incarnations.length - 1];
  if (last) {
    last.toTurn = s.turn;
    last.cause = cause;
  }
  const isFree = (c: Character) => c.alive && !c.seat && !c.away && c.id !== dead.id;
  const seatBodies = new Set(Object.values(s.seats).map((x) => x.charId));

  // ── 候选桶 ──
  type Cand = { c?: Character; spawn?: () => Character; w: number };
  const inFaction: Cand[] = [];
  for (const c of Object.values(s.chars)) {
    if (!isFree(c) || c.factionId !== f.id || seatBodies.has(c.id)) continue;
    const wt = c.id === f.heirId ? 4 : dead.children.includes(c.id) ? 3 : c.tags.includes('apprentice') || c.tags.includes('adopted') ? 2 : 1;
    inFaction.push({ c, w: wt });
  }
  const own = controlled(s, f.id);
  if (own.length || f.band >= 3) {
    const at = own.length ? ctx.rng.pick(own) : null;
    inFaction.push({
      w: 1.5,
      spawn: () =>
        spawnNpc(ctx, at ? { islandId: at.islandId, regionId: at.regionId, settlementId: at.id } : { islandId: dead.islandId, regionId: f.baseRegionId }, {
          ageMin: ctx.rng.chance(0.3) ? 6 : 15,
          ageMax: 24,
          factionId: f.id,
        }),
    });
  }
  const sameIsland: Cand[] = [];
  for (const c of Object.values(s.chars)) if (isFree(c) && c.islandId === dead.islandId && c.factionId !== f.id && !seatBodies.has(c.id)) sameIsland.push({ c, w: 1 });
  const islandSettlements = Object.values(s.settlements).filter((x) => x.islandId === dead.islandId && x.factionId !== f.id);
  if (islandSettlements.length) {
    const at = ctx.rng.pick(islandSettlements);
    sameIsland.push({ w: 2, spawn: () => spawnNpc(ctx, { islandId: at.islandId, regionId: at.regionId, settlementId: at.id }, { ageMin: 5, ageMax: 26, role: at.kind === 'pirate_cove' ? '海盗的奴仆' : undefined }) });
  }
  const otherIsland: Cand[] = [];
  const mains = ctx.map.islands.filter((i) => i.kind === 'main' && i.id !== dead.islandId);
  for (const c of Object.values(s.chars)) if (isFree(c) && c.islandId !== dead.islandId && mains.some((m) => m.id === c.islandId) && !seatBodies.has(c.id)) otherIsland.push({ c, w: 1 });
  const otherSettlements = Object.values(s.settlements).filter((x) => mains.some((m) => m.id === x.islandId));
  if (otherSettlements.length) {
    const at = ctx.rng.pick(otherSettlements);
    otherIsland.push({ w: 2, spawn: () => spawnNpc(ctx, { islandId: at.islandId, regionId: at.regionId, settlementId: at.id }, { ageMin: 4, ageMax: 26, factionId: undefined }) });
  }
  const buckets: [Cand[], number, string][] = [
    [inFaction, inFaction.length ? w.inFaction : 0, 'inFaction'],
    [sameIsland, sameIsland.length ? w.sameIsland : 0, 'sameIsland'],
    [otherIsland, otherIsland.length ? w.otherIsland : 0, 'otherIsland'],
  ];
  let pickedBucket: Cand[];
  if (buckets.every(([, wt]) => wt <= 0)) pickedBucket = [...inFaction, ...sameIsland, ...otherIsland];
  else pickedBucket = ctx.rng.weighted(buckets.filter(([, wt]) => wt > 0).map(([b, wt]) => [b, wt] as const));
  if (!pickedBucket.length) throw new Error(`投胎失败：${seat} 没有任何可投的肉身（世界里已无活人？）`);
  const choice = ctx.rng.weighted(pickedBucket.map((x) => [x, x.w] as const));
  const body = choice.c ?? choice.spawn!();
  if (body.away) body.away = undefined;

  body.seat = seat;
  body.tags.push('reborn');
  st.charId = body.id;
  st.incarnations.push({ charId: body.id, name: body.name, fromTurn: s.turn, islandId: body.islandId });
  st.publicName = undefined;

  const stayed = body.factionId === f.id;
  let orphanNote = '';
  if (stayed) {
    f.leaderId = body.id;
    if (f.heirId === body.id) f.heirId = undefined;
    body.tags = body.tags.filter((t) => t !== 'heir');
  } else {
    // 旧势力成为无主旧邦，由继承人接掌；意识另起炉灶
    const successor =
      (f.heirId && s.chars[f.heirId]?.alive ? s.chars[f.heirId] : undefined) ??
      Object.values(s.chars).find((c) => c.alive && c.factionId === f.id && !c.seat && age(s, c) >= 16);
    f.seat = undefined;
    f.formerSeat = seat;
    if (successor) {
      f.leaderId = successor.id;
      orphanNote = `你的旧部${f.name ? `「${f.name}」` : ''}如今由${successor.name}统领，他们并不知道你已转生。`;
    } else orphanNote = `你的旧部${f.name ? `「${f.name}」` : ''}群龙无首。`;
    if (f.name || people(s, f) > 5) {
      addEvent(ctx, {
        kind: 'succession',
        text: `${dead.name}死后，${f.name ? `「${f.name}」` : '其部众'}${successor ? `由${successor.name}接掌` : '群龙无首'}。`,
        vis: { scope: 'public', islands: [f.islandId] },
        seats: [],
        islandId: f.islandId,
        drama: 2,
      });
    }
    const nf: Faction = {
      id: newId(s, `F-${seat}-`),
      seat,
      leaderId: body.id,
      islandId: body.islandId,
      baseRegionId: body.regionId,
      band: 0,
      soldiers: 0,
      res: { food: 4, wood: 0, stone: 0, ore: 0, shells: 1 },
      techs: [...f.techs],
      boats: { canoe: 0, sail: 0 },
      prestige: 0,
    };
    s.factions[nf.id] = nf;
    body.factionId = nf.id;
    st.factionId = nf.id;
  }
  // 住在哪儿就知道哪儿存在（但不自动算登陆，方案 §3.4）
  if ((st.knowledge[body.islandId]?.level ?? 0) < 3) confirmIsland(ctx, seat, body.islandId, '转生于此');
  const reg = ctx.map.regions[body.regionId];
  if (!st.explored.includes(reg.id)) st.explored.push(reg.id);
  for (const n of reg.neighbors) if (!st.explored.includes(n)) st.explored.push(n);

  st.memorySummary = memorySummary(ctx, seat, dead, cause, orphanNote, f);
  st.journal = [];
  const bodyIsl = ctx.islands.get(body.islandId)!;
  const bodyPos = charPos(s, ctx.map, body);
  const a = age(s, body);
  privateNote(ctx, seat, `你死了（${cause}）。再睁眼时，你在${bodyIsl.name}${reg.name}${body.settlementId ? `「${s.settlements[body.settlementId]?.name}」` : ''}，成了${a}岁的${body.role}${body.name}${a < RULES.childAge ? '——一个孩子' : ''}。${stayed ? '你仍在自己的势力之中。' : orphanNote}`, {
    kind: 'reincarnation',
    drama: 3,
    pos: bodyPos,
    tags: ['reincarnation'],
  });
  addEvent(ctx, {
    kind: 'reincarnation',
    text: `【投胎】${st.label}（${st.nickname}）的意识离开${dead.name}，落进了${bodyIsl.name}的${a}岁${body.role}${body.name}身上${stayed ? '（仍在本势力）' : bodyIsl.id === dead.islandId ? '（同岛他人）' : '（他岛）'}。`,
    vis: { scope: 'dm' },
    seats: [seat],
    pos: bodyPos,
    drama: 3,
    fx: { kind: 'soul', from: deathPos, to: bodyPos, color: st.color },
    tags: ['reincarnation'],
  });
  if (!s.milestones.some((m) => m.key === 'first_death')) {
    s.milestones.push({ key: 'first_death', turn: s.turn, seat, text: `${st.label} 的第一世「${dead.name}」${cause}，意识投进了${body.name}——群岛第一次死亡与投胎` });
  }
}

function memorySummary(ctx: Ctx, seat: SeatId, dead: Character, cause: string, orphanNote: string, f: Faction): string {
  const s = ctx.s;
  const st = s.seats[seat];
  const home = ctx.islands.get(st.homeIslandId)!;
  const known = ctx.map.islands.filter((i) => (st.knowledge[i.id]?.level ?? 0) >= 3 && i.id !== st.homeIslandId).map((i) => `${i.name}${st.knowledge[i.id].landed ? '（已登陆）' : ''}`);
  const rumors = ctx.map.islands
    .filter((i) => {
      const k = st.knowledge[i.id];
      return k && k.level > 0 && k.level < 3;
    })
    .map((i) => `${i.name}（${KNOWLEDGE_LABEL[st.knowledge[i.id].level]}）`);
  const contacts = Object.keys(st.contacts);
  const treaties = Object.values(s.treaties)
    .filter((t) => t.status === 'active' && t.parties.includes(seat))
    .map((t) => `与${t.parties[0] === seat ? t.parties[1] : t.parties[0]}的「${PACT_LABEL[t.kind]}」`);
  const wars = Object.values(s.wars)
    .filter((w) => w.status === 'active' && (w.a === seat || w.b === seat))
    .map((w) => (w.a === seat ? w.b : w.a));
  const parts = [
    `【前世记忆·裁判摘要】你上一世是「${dead.name}」（${dead.role}，${age(s, dead)}岁），生于${home.name}，第${s.turn}年${cause}。`,
    f?.name ? `你曾立号「${f.name}」（${f.kind ?? ''}），死时尚有约 ${Math.round(people(s, f))} 口人。` : '',
    known.length ? `你确知存在的外岛：${known.join('、')}。` : '你还没有确认任何外岛。',
    rumors.length ? `听说过：${rumors.join('、')}。` : '',
    contacts.length ? `你打过交道的席位：${contacts.join('、')}。` : '',
    treaties.length ? `生效中的约定：${treaties.join('、')}。` : '',
    wars.length ? `仍在交战：${wars.join('、')}。` : '',
    orphanNote,
  ];
  return parts.filter(Boolean).join('');
}

// ───────────── 年度：衰老、病死、婚育 ─────────────

export function yearlyLife(ctx: Ctx, plagueIslands: Set<string>): void {
  const s = ctx.s;
  const list = Object.values(s.chars).filter((c) => c.alive);
  for (const c of list) {
    if (!c.alive) continue;
    c.health = Math.min(100, c.health + 10);
    const a = age(s, c);
    let p = a < 5 ? RULES.death.child : RULES.death.base + Math.max(0, a - RULES.death.ageStart) ** 2 / RULES.death.ageDiv;
    if (c.health < 30) p += RULES.death.lowHealth;
    const plague = plagueIslands.has(c.islandId) && !c.away;
    if (plague) p += 0.06;
    const f = c.factionId ? s.factions[c.factionId] : null;
    if (f && hasTech(f, 'medicine')) p *= RULES.death.medicine;
    if (c.away) p *= 0.5; // 海上风险另算
    p = Math.min(0.6, p);
    if (ctx.rng.chance(p)) {
      const cause = a >= 55 ? '寿终正寝' : a < 5 ? '夭折' : plague ? '染疫而亡' : ctx.rng.pick(['急病而亡', '坠崖身亡', '被毒蛇咬伤不治', '高烧不退而亡']);
      killChar(ctx, c.id, cause);
    }
  }
  // 婚育
  const seen = new Set<string>();
  for (const c of Object.values(s.chars)) {
    if (!c.alive || !c.spouseId || seen.has(c.id)) continue;
    const sp = s.chars[c.spouseId];
    seen.add(c.id);
    seen.add(c.spouseId);
    if (!sp?.alive || sp.islandId !== c.islandId || c.away || sp.away) continue;
    const mother = c.sex === 'f' ? c : sp.sex === 'f' ? sp : null;
    if (!mother) continue;
    const ma = age(s, mother);
    if (ma < 17 || ma > 42) continue;
    if (mother.children.length >= RULES.birth.maxChildren) continue;
    if (!ctx.rng.chance(RULES.birth.chance)) continue;
    const parentSeat = c.seat ?? sp.seat;
    const fid = (c.seat ? c.factionId : undefined) ?? (sp.seat ? sp.factionId : undefined) ?? c.factionId ?? sp.factionId;
    const child = spawnNpc(ctx, { islandId: mother.islandId, regionId: mother.regionId, settlementId: mother.settlementId }, { ageMin: 0, ageMax: 0, role: '婴孩', factionId: fid, parents: [c.id, sp.id] });
    c.children.push(child.id);
    sp.children.push(child.id);
    if (parentSeat) {
      const body = s.chars[s.seats[parentSeat].charId];
      if (body) body.bonds[child.id] = 60;
      privateNote(ctx, parentSeat, `${body?.id === mother.id ? '你' : mother.name}生下一个${child.sex === 'f' ? '女儿' : '儿子'}，取名${child.name}。`, { kind: 'birth', drama: 1, tags: ['family'] });
      addEvent(ctx, {
        kind: 'birth',
        text: `${seatLabel(s, parentSeat)}家添了一个${child.sex === 'f' ? '女儿' : '儿子'}${child.name}。`,
        vis: { scope: 'public', islands: [mother.islandId] },
        seats: [parentSeat],
        islandId: mother.islandId,
        drama: 0,
      });
    }
  }
  // 孩子长大
  for (const c of Object.values(s.chars)) {
    if (!c.alive) continue;
    const a = age(s, c);
    if (c.role === '婴孩' && a >= 4) c.role = '孩童';
    else if ((c.role === '孩童' || c.role === '放牛娃') && a >= 12) c.role = '少年';
    else if (c.role === '少年' && a >= 17) c.role = ctx.rng.pick(NPC_ROLES.filter((r) => r !== '少年'));
  }
  // 聚落保持有人可写（首领、具名居民）
  for (const st of Object.values(s.settlements)) {
    const named = Object.values(s.chars).filter((c) => c.alive && c.settlementId === st.id && !c.seat);
    if (!st.leaderId || !s.chars[st.leaderId]?.alive) {
      const adult = named.find((c) => age(s, c) >= 18);
      const leader = adult ?? spawnNpc(ctx, { islandId: st.islandId, regionId: st.regionId, settlementId: st.id }, { ageMin: 30, ageMax: 55, role: '头人', factionId: st.factionId });
      st.leaderId = leader.id;
      if (!leader.tags.includes('leader')) leader.tags.push('leader');
    }
    if (named.length < 2 && st.pop >= 10) spawnNpc(ctx, { islandId: st.islandId, regionId: st.regionId, settlementId: st.id }, { ageMin: 8, ageMax: 30, factionId: st.factionId });
  }
}
