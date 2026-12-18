// 个人与内政动作。
import { BUILDINGS, RES_LABEL, TECHS, resText } from '../../shared/catalog.ts';
import type { BuildingId, NormalizedAction, ResKey, SeatId, Settlement, TechId } from '../../shared/types.ts';
import { accept, ensureContact, flavor, reject } from './act.ts';
import { settlementName } from './names.ts';
import { RULES } from './rules.ts';
import {
  addAttitude,
  addBond,
  addEvent,
  age,
  attitude,
  canAfford,
  controlled,
  factionHasBuilding,
  gain,
  hasTech,
  newId,
  pay,
  people,
  privateNote,
  region,
  seatChar,
  seatFaction,
  seatLabel,
  settlementInRegion,
  shortfall,
  type Ctx,
} from './state.ts';

// ───────────── 个人 ─────────────

export function doTravel(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const c = seatChar(s, seat);
  const reg = region(ctx.map, a.target!);
  if (reg.islandId !== c.islandId) return reject(ctx, seat, a, '只能在本人所在的岛上迁移（跨海请用远航）');
  if (reg.id === c.regionId) return reject(ctx, seat, a, '你已经在这里');
  c.regionId = reg.id;
  const st = settlementInRegion(s, reg.id);
  c.settlementId = st?.id;
  accept(ctx, seat, a, `迁往${reg.name}${st ? `，落脚「${st.name}」` : ''}`);
  privateNote(ctx, seat, `你迁往了${reg.name}${st ? `的「${st.name}」` : ''}${flavor(a)}。`, { pos: reg.center });
  // 同区域遇见其他席位的肉身 → 接触
  for (const other of Object.values(s.seats)) {
    if (other.id === seat) continue;
    const oc = s.chars[other.charId];
    if (oc?.alive && !oc.away && oc.regionId === reg.id) ensureContact(ctx, seat, other.id, `在${reg.name}迎面相遇`);
  }
}

export function doBefriend(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const me = seatChar(s, seat);
  const t = s.chars[a.target!];
  if (!t?.alive) return reject(ctx, seat, a, '此人已不在人世');
  if (t.islandId !== me.islandId || (t.regionId !== me.regionId && t.settlementId !== me.settlementId)) return reject(ctx, seat, a, '对方不在你身边');
  const gainBond = ctx.rng.int(16, 28);
  addBond(me, t, gainBond);
  const f = seatFaction(s, seat);
  let joined = false;
  if (!t.seat && t.factionId !== f.id && (t.bonds[me.id] ?? 0) >= 40 && !t.tags.includes('leader')) {
    const prev = t.factionId ? s.factions[t.factionId] : null;
    if (!prev?.seat) {
      t.factionId = f.id;
      if (!t.tags.includes('companion')) t.tags.push('companion');
      joined = true;
    }
  }
  accept(ctx, seat, a, `与${t.name}交情加深（现 ${Math.round(me.bonds[t.id])}）${joined ? '，对方愿追随你' : ''}`);
  privateNote(ctx, seat, `你与${t.name}（${t.role}）走得更近了${flavor(a)}${joined ? `。${t.name}决定追随你。` : '。'}`, { kind: 'bond' });
  if (t.seat) {
    privateNote(ctx, t.seat, `${me.name}主动与你结交${flavor(a)}。`, { kind: 'bond' });
    ensureContact(ctx, seat, t.seat, `${me.name}与${t.name}结识`);
  }
}

export function doMarry(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const me = seatChar(s, seat);
  const t = s.chars[a.target!];
  if (!t?.alive) return reject(ctx, seat, a, '此人已不在人世');
  if (t.seat) return reject(ctx, seat, a, '对方是另一位席位的肉身——跨席联姻请用「提议约定 marriage」');
  if (me.spouseId && s.chars[me.spouseId]?.alive) return reject(ctx, seat, a, '你已有配偶');
  if (t.spouseId && s.chars[t.spouseId]?.alive) return reject(ctx, seat, a, '对方已有配偶');
  if (age(s, t) < 16) return reject(ctx, seat, a, '对方尚未成年');
  if (t.islandId !== me.islandId || (t.regionId !== me.regionId && t.settlementId !== me.settlementId)) return reject(ctx, seat, a, '对方不在你身边');
  if ((me.bonds[t.id] ?? 0) < 30) return reject(ctx, seat, a, `交情不够（现 ${Math.round(me.bonds[t.id] ?? 0)}，需 ≥30），先结交`);
  me.spouseId = t.id;
  t.spouseId = me.id;
  addBond(me, t, 20);
  const f = seatFaction(s, seat);
  if (!s.factions[t.factionId ?? '']?.seat) t.factionId = f.id;
  accept(ctx, seat, a, `与${t.name}成婚`);
  addEvent(ctx, {
    kind: 'marriage',
    text: `${me.name}与${t.name}结为夫妻${flavor(a)}。`,
    vis: { scope: 'public', islands: [me.islandId] },
    seats: [seat],
    islandId: me.islandId,
    pos: ctx.map.regions[me.regionId].center,
    drama: 1,
    tags: ['love'],
  });
}

export function doMentor(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const me = seatChar(s, seat);
  const t = s.chars[a.target!];
  if (!t?.alive) return reject(ctx, seat, a, '此人已不在人世');
  if (t.seat) return reject(ctx, seat, a, '对方是另一位席位的肉身');
  if (age(s, t) >= 25) return reject(ctx, seat, a, '对方已过 25 岁');
  if (t.tags.includes('leader')) return reject(ctx, seat, a, '对方是一方首领');
  if (t.islandId !== me.islandId || (t.regionId !== me.regionId && t.settlementId !== me.settlementId)) return reject(ctx, seat, a, '对方不在你身边');
  const f = seatFaction(s, seat);
  t.factionId = f.id;
  const adopt = age(s, t) < 14;
  if (adopt && !t.parents.includes(me.id)) {
    t.parents.push(me.id);
    me.children.push(t.id);
  }
  if (!t.tags.includes(adopt ? 'adopted' : 'apprentice')) t.tags.push(adopt ? 'adopted' : 'apprentice');
  addBond(me, t, 15);
  accept(ctx, seat, a, `${adopt ? '收养' : '收徒'}${t.name}`);
  privateNote(ctx, seat, `你${adopt ? '收养了孩子' : '收了徒弟'}${t.name}${flavor(a)}。`, { kind: 'bond' });
}

export function doDesignateHeir(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const t = s.chars[a.target!];
  if (!t?.alive || t.factionId !== f.id || t.seat) return reject(ctx, seat, a, '继承人必须是你势力中的具名人物');
  for (const c of Object.values(s.chars)) c.tags = c.tags.filter((x) => x !== 'heir' || c.factionId !== f.id);
  f.heirId = t.id;
  t.tags.push('heir');
  accept(ctx, seat, a, `立${t.name}为继承人`);
  privateNote(ctx, seat, `你立${t.name}为继承人${flavor(a)}。`);
}

export function doRest(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const c = seatChar(ctx.s, seat);
  c.health = Math.min(100, c.health + 25);
  accept(ctx, seat, a, `休养，健康 ${Math.round(c.health)}`);
}

// ───────────── 内政 ─────────────

function workIsland(ctx: Ctx, seat: SeatId): string {
  const f = seatFaction(ctx.s, seat);
  return f.islandId;
}

export function doGather(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const reg = region(ctx.map, a.target!);
  if (reg.islandId !== workIsland(ctx, seat)) return reject(ctx, seat, a, '追随者只能在你势力所在的岛上劳作');
  const st = settlementInRegion(s, reg.id);
  if (st?.factionId && st.factionId !== f.id) return reject(ctx, seat, a, `${reg.name}归他人控制`);
  const res = String(a.params.resource) as 'food' | 'wood' | 'stone' | 'ore';
  const lvl = res === 'food' ? Math.max(reg.res.food, reg.res.fish) : reg.res[res];
  if (lvl <= 0) return reject(ctx, seat, a, `${reg.name}没有可采的${RES_LABEL[res]}`);
  const workers = Math.max(0, f.band - f.soldiers * 0.5);
  let y = RULES.gather.base + workers * RULES.gather.perBand * (lvl / 3);
  if (st?.factionId === f.id) y += st.pop * RULES.gather.perSettlementPop * lvl;
  if (factionHasBuilding(s, f, 'workshop')) y *= RULES.gather.workshop;
  const pirates = Object.values(s.threats).some((t) => t.active && t.kind === 'pirates' && t.regionId === reg.id);
  if (pirates) y *= 0.5;
  y = Math.round(y * ctx.rng.range(0.85, 1.15));
  f.res[res as ResKey] += y;
  accept(ctx, seat, a, `在${reg.name}采得${RES_LABEL[res]}${y}${pirates ? '（海盗出没，收成减半）' : ''}`);
}

export function doBuild(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const b = a.target as BuildingId;
  const spec = BUILDINGS[b];
  const cost = { ...spec.cost };
  if (hasTech(f, 'masonry') && cost.wood) cost.wood = Math.ceil(cost.wood * 0.7);
  if (spec.requiresTech && !hasTech(f, spec.requiresTech)) return reject(ctx, seat, a, `需要先掌握「${TECHS[spec.requiresTech].label}」`);
  if (b === 'settlement') {
    const rid = String(a.params.region ?? '');
    const reg = ctx.map.regions[rid] ?? Object.values(ctx.map.regions).find((r) => r.name === rid && s.seats[seat].explored.includes(r.id));
    if (!reg || !s.seats[seat].explored.includes(reg.id)) return reject(ctx, seat, a, '新建聚落需在 region 参数里给出一个你已探明的区域');
    if (reg.islandId !== f.islandId) return reject(ctx, seat, a, '新聚落要建在你势力所在的岛上（外岛请用拓殖远航）');
    if (settlementInRegion(s, reg.id)) return reject(ctx, seat, a, `${reg.name}已有聚落`);
    if (f.band < 8) return reject(ctx, seat, a, `追随者不足（现 ${Math.round(f.band)}，需 ≥8）`);
    if (!canAfford(f.res, cost)) return reject(ctx, seat, a, `物资不足：${shortfall(f.res, cost)}`);
    pay(f.res, cost);
    const settlers = Math.floor(f.band / 2);
    f.band -= settlers;
    if (f.soldiers > f.band) f.soldiers = f.band;
    const st: Settlement = {
      id: newId(s, 'S'),
      name: settlementName(ctx.rng, reg.name, 'founded'),
      kind: 'founded',
      islandId: reg.islandId,
      regionId: reg.id,
      pos: { ...reg.center },
      pop: settlers,
      factionId: f.id,
      attitude: { [seat]: 50 },
      loyalty: 70,
      buildings: [],
    };
    s.settlements[st.id] = st;
    if (!f.capitalId) f.capitalId = st.id;
    accept(ctx, seat, a, `在${reg.name}建立新聚落「${st.name}」（${settlers}人定居）`);
    addEvent(ctx, {
      kind: 'settle',
      text: `${seatLabel(s, seat)}率众在${reg.name}立起新聚落「${st.name}」${flavor(a)}。`,
      vis: { scope: 'public', islands: [reg.islandId] },
      seats: [seat],
      islandId: reg.islandId,
      regionId: reg.id,
      pos: reg.center,
      drama: 1,
      fx: { kind: 'stamp', label: '立寨', color: s.seats[seat].color },
    });
    return;
  }
  const own = controlled(s, f.id);
  if (!own.length) return reject(ctx, seat, a, '你还没有控制任何聚落，无处修建（可先建新聚落或让村落归附）');
  const want = String(a.params.settlement ?? '');
  let st = own.find((x) => x.id === want || x.name === want) ?? (f.capitalId ? s.settlements[f.capitalId] : undefined) ?? own[0];
  if (st.factionId !== f.id) st = own[0];
  if (spec.coastal && !ctx.map.regions[st.regionId].coastal) {
    const coastal = own.find((x) => ctx.map.regions[x.regionId].coastal);
    if (!coastal) return reject(ctx, seat, a, '船坞必须建在沿海聚落，而你控制的聚落都不靠海');
    st = coastal;
  }
  if (st.buildings.includes(b)) return reject(ctx, seat, a, `「${st.name}」已有${spec.label}`);
  if (!canAfford(f.res, cost)) return reject(ctx, seat, a, `物资不足：${shortfall(f.res, cost)}`);
  pay(f.res, cost);
  st.buildings.push(b);
  accept(ctx, seat, a, `在「${st.name}」建成${spec.label}（耗 ${resText(cost)}）`);
  addEvent(ctx, {
    kind: 'build',
    text: `「${st.name}」修起了${spec.label}${flavor(a)}。`,
    vis: { scope: 'public', islands: [st.islandId] },
    seats: [seat],
    islandId: st.islandId,
    pos: st.pos,
    drama: 0,
  });
}

export function doRecruit(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const me = seatChar(s, seat);
  const st = s.settlements[a.target!];
  if (!st) return reject(ctx, seat, a, '聚落不存在');
  if (st.islandId !== f.islandId && st.islandId !== me.islandId) return reject(ctx, seat, a, '只能在你本人或势力所在的岛上招揽');
  if (st.kind === 'pirate_cove') return reject(ctx, seat, a, '海盗窝不会把人交给你');
  if (st.factionId && st.factionId !== f.id) return reject(ctx, seat, a, `「${st.name}」归他人控制`);
  const own = st.factionId === f.id;
  const att = attitude(st, seat);
  if (!own && att < 0) return reject(ctx, seat, a, `「${st.name}」对你态度冷淡（${att}），不肯放人`);
  if (st.pop < 6) return reject(ctx, seat, a, `「${st.name}」人太少了`);
  let n = own
    ? Math.min(st.pop * 0.2, 6 + f.prestige / 3)
    : Math.min(st.pop * RULES.recruit.popShare, RULES.recruit.base + f.prestige / RULES.recruit.prestigeDiv + att / RULES.recruit.attitudeDiv);
  n = Math.max(1, Math.floor(n * ctx.rng.range(0.8, 1.2)));
  const feed = n * (RULES.recruit.foodPerTwo / 2);
  if (f.res.food < feed) n = Math.max(0, Math.floor(f.res.food * 2));
  if (n <= 0) return reject(ctx, seat, a, '存粮不够招待新来的人（每 2 人耗粮 1）');
  f.res.food -= n * (RULES.recruit.foodPerTwo / 2);
  st.pop -= n;
  f.band += n;
  if (own) st.loyalty = Math.max(0, st.loyalty - 5);
  else addAttitude(st, seat, -RULES.recruit.attitudeCost);
  accept(ctx, seat, a, `从「${st.name}」招来 ${n} 人（追随者 ${Math.round(f.band)}）`);
}

export function doResearch(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const tech = a.target as TechId;
  const spec = TECHS[tech];
  if (hasTech(f, tech)) return reject(ctx, seat, a, `已掌握「${spec.label}」`);
  const missing = spec.requires.filter((r) => !hasTech(f, r));
  if (missing.length) return reject(ctx, seat, a, `需要先掌握「${missing.map((m) => TECHS[m].label).join('、')}」`);
  if (!f.research || f.research.tech !== tech) f.research = { tech, progress: 0 };
  let p = RULES.research.base + Math.floor(people(s, f) / RULES.research.perPeople);
  if (factionHasBuilding(s, f, 'workshop')) p += RULES.research.workshop;
  if (factionHasBuilding(s, f, 'school')) p += RULES.research.school;
  if (hasTech(f, 'writing')) p += RULES.research.writing;
  f.research.progress += p;
  if (f.research.progress >= spec.cost) {
    if (tech === 'bronze' && f.res.ore < 6) {
      f.research.progress = spec.cost - 1;
      accept(ctx, seat, a, `「青铜」只差冶炼：库存矿石不足 6`);
      return;
    }
    if (tech === 'bronze') f.res.ore -= 6;
    f.techs.push(tech);
    f.research = undefined;
    accept(ctx, seat, a, `掌握了「${spec.label}」`);
    privateNote(ctx, seat, `你的人掌握了「${spec.label}」：${spec.desc}。`, { kind: 'tech', drama: tech === 'sail' || tech === 'navigation' ? 2 : 1 });
    if (tech === 'sail' || tech === 'navigation') milestoneOnce(ctx, `tech_${tech}`, seat, `${seatLabel(s, seat)}（${s.seats[seat].label}）率先掌握「${spec.label}」`);
    return;
  }
  accept(ctx, seat, a, `钻研「${spec.label}」${f.research.progress}/${spec.cost}`);
}

export function doGovern(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const me = seatChar(s, seat);
  const st = s.settlements[a.target!];
  if (!st) return reject(ctx, seat, a, '聚落不存在');
  if (st.factionId !== f.id && me.settlementId !== st.id) return reject(ctx, seat, a, '只能在你控制或居住的聚落施政');
  if (f.res.food >= 4) f.res.food -= 4;
  else if (f.res.shells >= 2) f.res.shells -= 2;
  else return reject(ctx, seat, a, '施政需耗粮 4 或贝 2，你拿不出来');
  if (st.factionId === f.id) st.loyalty = Math.min(100, st.loyalty + RULES.loyalty.govern);
  addAttitude(st, seat, RULES.attitude.govern);
  f.prestige += 1;
  accept(ctx, seat, a, `在「${st.name}」施政（态度 ${attitude(st, seat)}${st.factionId === f.id ? `，忠诚 ${Math.round(st.loyalty)}` : ''}）`);
  if (a.detail) {
    addEvent(ctx, {
      kind: 'govern',
      text: `${seatLabel(s, seat)}在「${st.name}」${flavor(a, 50).slice(1, -1)}。`,
      vis: { scope: 'public', islands: [st.islandId] },
      seats: [seat],
      islandId: st.islandId,
      pos: st.pos,
      drama: 0,
    });
  }
}

export function doFoundPolity(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const name = String(a.params.name ?? '').trim().slice(0, 12);
  const kind = String(a.params.kind ?? '部落').trim().slice(0, 8) || '部落';
  if (!name) return reject(ctx, seat, a, '名号不能为空');
  const own = controlled(s, f.id);
  const first = !f.name;
  if (first) {
    if (!own.length) return reject(ctx, seat, a, '需先控制至少 1 个聚落');
    const ppl = people(s, f);
    if (ppl < RULES.foundPolity.minPeople) return reject(ctx, seat, a, `总人口不足（现 ${Math.round(ppl)}，需 ≥${RULES.foundPolity.minPeople}）`);
  }
  const old = f.name;
  f.name = name;
  f.kind = kind;
  if (first) {
    f.foundedTurn = s.turn;
    f.prestige += RULES.foundPolity.prestige;
    for (const x of own) x.loyalty = Math.min(100, x.loyalty + RULES.foundPolity.loyalty);
    if (!f.capitalId) f.capitalId = own.sort((p, q) => q.pop - p.pop)[0].id;
  }
  const cap = f.capitalId ? s.settlements[f.capitalId] : own[0];
  accept(ctx, seat, a, first ? `立号「${name}」（${kind}）` : `更名为「${name}」（${kind}）`);
  addEvent(ctx, {
    kind: 'polity',
    text: first
      ? `${seatLabel(s, seat)}以「${cap?.name ?? ''}」为中心，立号「${name}」（${kind}）${flavor(a)}。`
      : `「${old}」更名为「${name}」（${kind}）${flavor(a)}。`,
    vis: { scope: 'public', islands: [f.islandId] },
    seats: [seat],
    islandId: f.islandId,
    pos: cap?.pos,
    drama: first ? 3 : 1,
    fx: { kind: 'found', label: `${name}`, color: s.seats[seat].color },
    tags: ['polity'],
  });
  if (first) milestoneOnce(ctx, 'first_polity', seat, `${seatLabel(s, seat)}（${s.seats[seat].label}）立号「${name}」——群岛上第一个由玩家立起的名号`);
}

export function milestoneOnce(ctx: Ctx, key: string, seat: SeatId | undefined, text: string): void {
  if (ctx.s.milestones.some((m) => m.key === key)) return;
  ctx.s.milestones.push({ key, turn: ctx.s.turn, seat, text });
  addEvent(ctx, { kind: 'milestone', text: `【里程碑】${text}`, vis: { scope: 'dm' }, seats: seat ? [seat] : [], drama: 3, milestone: key });
}

export function giveText(g: Partial<Record<ResKey, number>>): string {
  return resText(g);
}

export { gain };
