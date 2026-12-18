// 外交动作：交涉 NPC、交易、约定（提议/回应/毁约）、索偿、星图、驱逐扣留。
import { DIR_LABEL, PACT_LABEL, resText } from '../../shared/catalog.ts';
import { DIRS, type Character, type NormalizedAction, type PactKind, type Proposal, type Res, type SeatId, type Treaty } from '../../shared/types.ts';
import { accept, addGrievance, atWar, breakTreatyBy, ensureContact, flavor, grievanceSum, islandOfSeat, reject, seatPos } from './act.ts';
import { milestoneOnce } from './act-home.ts';
import { NamePool } from './names.ts';
import { RULES } from './rules.ts';
import {
  addAttitude,
  addEvent,
  attitude,
  bearingBetween,
  canAfford,
  controlled,
  gain,
  hasPresence,
  newId,
  pay,
  people,
  privateNote,
  resValue,
  seatChar,
  seatFaction,
  seatLabel,
  shortfall,
  strength,
  type Ctx,
} from './state.ts';
import { Rng } from '../../shared/rng.ts';

export function doNegotiate(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const st = s.settlements[a.target!];
  if (!st) return reject(ctx, seat, a, '聚落不存在');
  if (!hasPresence(s, seat, st.islandId)) return reject(ctx, seat, a, '你在那座岛上没有人');
  if (st.factionId === f.id) return reject(ctx, seat, a, '这已是你的聚落');
  const owner = st.factionId ? s.factions[st.factionId] : null;
  if (owner?.seat) return reject(ctx, seat, a, `「${st.name}」归 ${s.seats[owner.seat].label} 所有，请与该席交涉`);
  if (st.kind === 'pirate_cove') return reject(ctx, seat, a, '海盗不吃这一套（可清剿）');
  const mode = String(a.params.mode);
  const before = attitude(st, seat);
  switch (mode) {
    case 'gift': {
      const give = (a.params.give as Partial<Res>) ?? {};
      const real: Partial<Res> = {};
      for (const [k, v] of Object.entries(give) as [keyof Res, number][]) real[k] = Math.min(v, Math.floor(f.res[k]));
      const val = resValue(real);
      if (val <= 0) return reject(ctx, seat, a, '赠礼为空或你拿不出（填 give，如 {"food":6}）');
      pay(f.res, real);
      addAttitude(st, seat, Math.min(25, RULES.attitude.giftBase + val * RULES.attitude.giftPerValue));
      accept(ctx, seat, a, `向「${st.name}」赠 ${resText(real)}，态度 ${before}→${attitude(st, seat)}`);
      break;
    }
    case 'persuade': {
      addAttitude(st, seat, Math.min(12, RULES.attitude.persuadeBase + f.prestige * RULES.attitude.persuadePrestige + ctx.rng.int(0, 4)));
      accept(ctx, seat, a, `游说「${st.name}」，态度 ${before}→${attitude(st, seat)}`);
      break;
    }
    case 'annex': {
      const ok = before >= RULES.attitude.annexMin && (f.prestige >= 5 || people(s, f) >= st.pop * 0.5);
      if (!ok) {
        addAttitude(st, seat, -3);
        return reject(ctx, seat, a, before < RULES.attitude.annexMin ? `「${st.name}」态度 ${before}，尚不足以归附（需 ≥${RULES.attitude.annexMin}）` : '你声望太低、人也太少，对方信不过你');
      }
      st.factionId = f.id;
      st.loyalty = Math.min(100, 55 + (before - RULES.attitude.annexMin) / 2);
      if (!f.capitalId) f.capitalId = st.id;
      if (owner && !owner.seat && owner.formerSeat === seat) privateNote(ctx, seat, `「${st.name}」原是你前世的旧邦，如今重新归于你。`, { drama: 2 });
      accept(ctx, seat, a, `「${st.name}」归附`);
      addEvent(ctx, {
        kind: 'annex',
        text: `「${st.name}」${Math.round(st.pop)}口人归附${seatLabel(s, seat)}${flavor(a)}。`,
        vis: { scope: 'public', islands: [st.islandId] },
        seats: [seat],
        islandId: st.islandId,
        pos: st.pos,
        drama: 1,
        fx: { kind: 'stamp', label: '归附', color: s.seats[seat].color },
      });
      milestoneOnce(ctx, 'first_settle', seat, `${seatLabel(s, seat)}（${s.seats[seat].label}）第一个让村落归附，在岛上站稳了脚跟`);
      break;
    }
    case 'demand': {
      const myStr = strength(s, f);
      const def = st.pop * RULES.combat.popWeight * (st.buildings.includes('wall') ? RULES.combat.wall : 1);
      if (myStr >= def * 4) {
        st.factionId = f.id;
        st.loyalty = RULES.loyalty.conquered;
        if (!f.capitalId) f.capitalId = st.id;
        accept(ctx, seat, a, `兵临「${st.name}」，对方被迫臣服`);
        addEvent(ctx, {
          kind: 'submit',
          text: `「${st.name}」慑于${seatLabel(s, seat)}的兵威而臣服${flavor(a)}。`,
          vis: { scope: 'public', islands: [st.islandId] },
          seats: [seat],
          islandId: st.islandId,
          pos: st.pos,
          drama: 2,
        });
        for (const other of Object.values(s.settlements)) if (other.islandId === st.islandId && other.id !== st.id && !other.factionId) addAttitude(other, seat, -8);
      } else if (myStr >= def * 2) {
        const tribute = { food: Math.round(st.pop * 0.3), shells: Math.round(st.pop * 0.04) };
        gain(f.res, tribute);
        addAttitude(st, seat, -15);
        accept(ctx, seat, a, `威逼「${st.name}」纳贡 ${resText(tribute)}`);
      } else {
        addAttitude(st, seat, RULES.attitude.demandFail);
        return reject(ctx, seat, a, `你兵力不足以威慑「${st.name}」，对方反倒记恨（态度 ${attitude(st, seat)}）`);
      }
      break;
    }
  }
}

export function doTrade(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const give = (a.params.give as Partial<Res>) ?? {};
  const want = (a.params.want as Partial<Res>) ?? {};
  const tgt = a.target!;
  // 商船
  if (s.merchants[tgt]) {
    const m = s.merchants[tgt];
    if (m.status !== 'docked' || !m.islandId || !hasPresence(s, seat, m.islandId)) return reject(ctx, seat, a, `商船「${m.name}」不在你能去的港口`);
    if (a.params.buy_map) {
      const price: Partial<Res> = resValue(give) >= RULES.merchant.mapPrice * 2.5 ? give : { shells: RULES.merchant.mapPrice };
      if (!canAfford(f.res, price)) return reject(ctx, seat, a, `买星图要贝 ${RULES.merchant.mapPrice}（或等值货物），${shortfall(f.res, price)}`);
      const seatSt = s.seats[seat];
      const pool = ctx.map.islands.filter((i) => i.id !== seatSt.homeIslandId && (seatSt.knowledge[i.id]?.level ?? 0) < 2 && m.route.includes(i.id));
      const pool2 = pool.length ? pool : ctx.map.islands.filter((i) => i.kind === 'main' && i.id !== seatSt.homeIslandId && (seatSt.knowledge[i.id]?.level ?? 0) < 3);
      if (!pool2.length) return reject(ctx, seat, a, '船主说：你知道的已经比我的图还多了');
      pay(f.res, price);
      const isl = ctx.rng.pick(pool2);
      const k = seatSt.knowledge[isl.id];
      const home = ctx.islands.get(seatChar(s, seat).islandId)!;
      const dir = bearingBetween(home.center, isl.center);
      k.level = Math.max(k.level, 2) as 2;
      k.bearing = dir;
      k.falseFrom = undefined;
      k.heardTurn ??= s.turn;
      k.sources.push(`商船「${m.name}」星图`);
      accept(ctx, seat, a, `向商船「${m.name}」买到星图：${DIR_LABEL[dir]}方有「${isl.name}」`);
      privateNote(ctx, seat, `船主${m.captain}摊开一张兽皮星图：从你这里往${DIR_LABEL[dir]}，有一座叫「${isl.name}」的${isl.kind === 'main' ? '大岛' : '小岛'}。`, {
        kind: 'knowledge',
        drama: 2,
      });
      return;
    }
    const vg = resValue(give);
    const vw = resValue(want);
    if (vw <= 0 || vg <= 0) return reject(ctx, seat, a, '要写清 give 和 want（或 buy_map=true）');
    if (!canAfford(f.res, give)) return reject(ctx, seat, a, `你拿不出：${shortfall(f.res, give)}`);
    if (vg < vw * 1.25) return reject(ctx, seat, a, `船主嫌你出价太低（他要至少 1.25 倍的货值）`);
    pay(f.res, give);
    gain(f.res, want);
    accept(ctx, seat, a, `与商船「${m.name}」以 ${resText(give)} 换得 ${resText(want)}`);
    return;
  }
  // 聚落
  if (s.settlements[tgt]) {
    const st = s.settlements[tgt];
    if (!hasPresence(s, seat, st.islandId)) return reject(ctx, seat, a, '你在那座岛上没有人');
    const owner = st.factionId ? s.factions[st.factionId] : null;
    if (owner?.seat && owner.seat !== seat) return proposeBarter(ctx, seat, owner.seat, a, give, want);
    if (st.factionId === f.id) return reject(ctx, seat, a, '这是你自己的聚落');
    const vg = resValue(give);
    const vw = resValue(want);
    if (vw <= 0 || vg <= 0) return reject(ctx, seat, a, '要写清 give 和 want');
    if (!canAfford(f.res, give)) return reject(ctx, seat, a, `你拿不出：${shortfall(f.res, give)}`);
    if (attitude(st, seat) < -20) return reject(ctx, seat, a, `「${st.name}」不愿与你做买卖`);
    if (vg < vw * 1.15) return reject(ctx, seat, a, `「${st.name}」觉得不划算（要 1.15 倍货值）`);
    const cap = st.pop * 2;
    for (const v of Object.values(want)) if ((v ?? 0) > cap) return reject(ctx, seat, a, `「${st.name}」拿不出这么多`);
    pay(f.res, give);
    gain(f.res, want);
    addAttitude(st, seat, 2);
    accept(ctx, seat, a, `与「${st.name}」以 ${resText(give)} 换得 ${resText(want)}`);
    return;
  }
  // 席位
  const other = tgt as SeatId;
  if (!s.seats[other]) return reject(ctx, seat, a, '交易对象不存在');
  proposeBarter(ctx, seat, other, a, give, want);
}

function proposeBarter(ctx: Ctx, seat: SeatId, other: SeatId, a: NormalizedAction, give: Partial<Res>, want: Partial<Res>): void {
  const s = ctx.s;
  if (!s.seats[seat].contacts[other]) return reject(ctx, seat, a, `你还没有与 ${other} 接触`);
  if (resValue(give) <= 0 && resValue(want) <= 0) return reject(ctx, seat, a, '要写清 give 和 want');
  createProposal(ctx, seat, other, 'barter', a.detail || '一次性交换', true, give, want);
  accept(ctx, seat, a, `向 ${s.seats[other].label} 提出交换：给 ${resText(give)}，换 ${resText(want)}（待对方回应）`);
}

export function createProposal(
  ctx: Ctx,
  from: SeatId,
  to: SeatId,
  kind: PactKind,
  terms: string,
  isPublic: boolean,
  give: Partial<Res>,
  want: Partial<Res>,
  grievanceId?: string,
): Proposal {
  const s = ctx.s;
  const p: Proposal = { id: newId(s, 'P'), turn: s.turn, from, to, kind, terms: terms.slice(0, 300), public: isPublic, give, want, status: 'pending', grievanceId };
  s.proposals[p.id] = p;
  addEvent(ctx, {
    kind: 'proposal',
    text: `${seatLabel(s, from)}（${from}）向 ${seatLabel(s, to)} 提议「${PACT_LABEL[kind]}」${terms ? `：${terms.slice(0, 80)}` : ''}${resValue(give) ? `；给 ${resText(give)}` : ''}${resValue(want) ? `；要 ${resText(want)}` : ''}。【提议编号 ${p.id}，下回合可回应】`,
    vis: { scope: 'private', seats: [from, to] },
    seats: [from, to],
    drama: 1,
  });
  return p;
}

export function doPropose(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const other = a.target as SeatId;
  if (!s.seats[seat].contacts[other]) return reject(ctx, seat, a, `你还没有与 ${other} 接触，无从提议`);
  const kind = String(a.params.kind) as PactKind;
  if (kind === 'peace' && !atWar(ctx, seat, other)) return reject(ctx, seat, a, '你们并未交战，无需议和');
  const dup = Object.values(s.treaties).find((t) => t.status === 'active' && t.kind === kind && t.parties.includes(seat) && t.parties.includes(other) && kind !== 'trade_route' && kind !== 'custom');
  if (dup) return reject(ctx, seat, a, `你们已有生效中的「${PACT_LABEL[kind]}」（${dup.id}）`);
  const isPublic = a.params.public === undefined ? true : !!a.params.public;
  const terms = String(a.params.terms ?? a.detail ?? '').trim();
  createProposal(ctx, seat, other, kind, terms, isPublic, (a.params.give as Partial<Res>) ?? {}, (a.params.want as Partial<Res>) ?? {});
  accept(ctx, seat, a, `向 ${s.seats[other].label} 提议「${PACT_LABEL[kind]}」`);
}

/** 同一回合双方互提同类约定 → 当场成立 */
export function resolveHandshakes(ctx: Ctx): void {
  const s = ctx.s;
  const fresh = Object.values(s.proposals).filter((p) => p.turn === s.turn && p.status === 'pending' && p.kind !== 'barter' && p.kind !== 'reparation');
  for (const p of fresh) {
    if (p.status !== 'pending') continue;
    const mirror = fresh.find((q) => q !== p && q.status === 'pending' && q.from === p.to && q.to === p.from && q.kind === p.kind);
    if (!mirror) continue;
    mirror.status = 'accepted';
    applyAccepted(ctx, p, '双方同时提出，当场成立');
  }
}

export function doRespond(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const p = s.proposals[a.target!];
  if (!p || p.to !== seat || p.status !== 'pending') return reject(ctx, seat, a, '该提议已失效');
  if (a.params.accept) {
    applyAccepted(ctx, p, a.detail);
    accept(ctx, seat, a, `接受 ${s.seats[p.from].label} 的「${PACT_LABEL[p.kind]}」`);
  } else {
    p.status = 'rejected';
    accept(ctx, seat, a, `拒绝 ${s.seats[p.from].label} 的「${PACT_LABEL[p.kind]}」`);
    privateNote(ctx, p.from, `${seatLabel(s, seat)} 拒绝了你提议的「${PACT_LABEL[p.kind]}」${flavor(a)}。`, { kind: 'diplomacy' });
    if (p.kind === 'reparation' && p.grievanceId && s.grievances[p.grievanceId]) {
      // 拒绝索偿：受害方获得正当开战理由
      addGrievance(ctx, p.from, seat, '拒绝索偿', 15);
    }
  }
}

function applyAccepted(ctx: Ctx, p: Proposal, note: string): void {
  const s = ctx.s;
  const fa = seatFaction(s, p.from);
  const fb = seatFaction(s, p.to);
  // 物资交换：from 给 give，to 给 want
  if (resValue(p.give) > 0 || resValue(p.want) > 0) {
    if (p.kind !== 'trade_route') {
      if (!canAfford(fa.res, p.give)) {
        p.status = 'rejected';
        privateNote(ctx, p.to, `你接受了 ${p.from} 的提议，但对方拿不出约定的 ${resText(p.give)}，约定作罢。`);
        privateNote(ctx, p.from, `${p.to} 接受了你的提议，但你拿不出约定的 ${resText(p.give)}，约定作罢。`);
        return;
      }
      if (!canAfford(fb.res, p.want)) {
        p.status = 'rejected';
        privateNote(ctx, p.to, `你想接受 ${p.from} 的提议，但拿不出对方要的 ${resText(p.want)}，约定作罢。`);
        privateNote(ctx, p.from, `${p.to} 拿不出你要的 ${resText(p.want)}，约定作罢。`);
        return;
      }
      pay(fa.res, p.give);
      gain(fb.res, p.give);
      pay(fb.res, p.want);
      gain(fa.res, p.want);
    }
  }
  p.status = 'accepted';
  const A = seatLabel(s, p.from);
  const B = seatLabel(s, p.to);
  if (p.kind === 'barter') {
    privateNote(ctx, p.from, `与 ${B} 的交换达成：你付出 ${resText(p.give)}，得到 ${resText(p.want)}。`, { kind: 'trade' });
    privateNote(ctx, p.to, `与 ${A} 的交换达成：你付出 ${resText(p.want)}，得到 ${resText(p.give)}。`, { kind: 'trade' });
    return;
  }
  if (p.kind === 'reparation') {
    // 解除怨恨：受害方是收到赔偿的一方
    const payer = resValue(p.give) > 0 ? p.from : p.to;
    const victim = payer === p.from ? p.to : p.from;
    for (const g of Object.values(s.grievances)) if (g.victim === victim && g.against === payer && !g.resolved) g.resolved = true;
    s.seats[payer].reputation += RULES.rep.keptReparation;
    addEvent(ctx, {
      kind: 'reparation',
      text: `${seatLabel(s, payer)} 向 ${seatLabel(s, victim)} 赔偿，双方旧怨一笔勾销。`,
      vis: p.public ? { scope: 'public', islands: [islandOfSeat(ctx, p.from), islandOfSeat(ctx, p.to)] } : { scope: 'private', seats: [p.from, p.to] },
      seats: [p.from, p.to],
      drama: 2,
    });
    return;
  }
  if (p.kind === 'peace') {
    for (const w of Object.values(s.wars)) {
      if (w.status === 'active' && ((w.a === p.from && w.b === p.to) || (w.a === p.to && w.b === p.from))) {
        w.status = 'ended';
        w.endTurn = s.turn;
      }
    }
  }
  const t: Treaty = {
    id: newId(s, 'T'),
    kind: p.kind,
    parties: [p.from, p.to],
    terms: p.terms,
    public: p.public,
    signedTurn: s.turn,
    status: 'active',
    give: p.kind === 'trade_route' ? p.give : undefined,
    want: p.kind === 'trade_route' ? p.want : undefined,
  };
  s.treaties[t.id] = t;
  if (p.kind === 'marriage') marriageBond(ctx, t);
  if (p.kind === 'hostage') hostageSwap(ctx, t);
  if (p.kind === 'intel_share') shareIntel(ctx, t);
  addEvent(ctx, {
    kind: 'treaty',
    text: `${A}（${p.from}）与 ${B}（${p.to}）订立「${PACT_LABEL[p.kind]}」${p.terms ? `：${p.terms.slice(0, 80)}` : ''}${note ? `（${note.slice(0, 40)}）` : ''}。【约定编号 ${t.id}】`,
    vis: p.public ? { scope: 'public', islands: [islandOfSeat(ctx, p.from), islandOfSeat(ctx, p.to)] } : { scope: 'private', seats: [p.from, p.to] },
    seats: [p.from, p.to],
    drama: p.kind === 'peace' || p.kind === 'marriage' || p.kind === 'hostage' ? 3 : 2,
    pos: seatPos(ctx, p.to),
    fx: { kind: 'stamp', label: p.kind === 'peace' ? '议和' : p.kind === 'marriage' ? '联姻' : '结约', color: s.seats[p.from].color },
    tags: ['treaty'],
  });
  milestoneOnce(ctx, 'first_treaty', p.from, `${A}（${s.seats[p.from].label}）与 ${B}（${s.seats[p.to].label}）订立群岛第一份正式约定「${PACT_LABEL[p.kind]}」`);
}

function kinName(ctx: Ctx, seat: SeatId): { name: string; sex: 'm' | 'f' } {
  const pool = new NamePool(new Rng(ctx.rng.int(1, 1e9)));
  for (const c of Object.values(ctx.s.chars)) pool.reserve(c.name);
  const sex = ctx.rng.chance(0.5) ? 'f' : 'm';
  void seat;
  return { name: pool.person(sex), sex };
}

function spawnKin(ctx: Ctx, seat: SeatId, role: string, tag: string): Character {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const me = seatChar(s, seat);
  const existing = Object.values(s.chars).find((c) => c.alive && c.factionId === f.id && !c.seat && !c.spouseId && s.year - c.born >= 15 && !c.tags.includes('hostage'));
  if (existing) {
    existing.tags.push(tag);
    return existing;
  }
  const k = kinName(ctx, seat);
  const c: Character = {
    id: newId(s, 'C'),
    name: k.name,
    sex: k.sex,
    born: s.year - ctx.rng.int(16, 24),
    islandId: me.islandId,
    regionId: me.regionId,
    settlementId: me.settlementId,
    role,
    alive: true,
    factionId: f.id,
    parents: [],
    children: [],
    bonds: { [me.id]: 30 },
    health: 100,
    tags: [tag],
  };
  s.chars[c.id] = c;
  f.band = Math.max(0, f.band - 1);
  return c;
}

function moveToSeatCapital(ctx: Ctx, charId: string, seat: SeatId): void {
  const s = ctx.s;
  const c = s.chars[charId];
  const f = seatFaction(s, seat);
  const cap = f.capitalId ? s.settlements[f.capitalId] : controlled(s, f.id)[0];
  const host = seatChar(s, seat);
  c.islandId = cap?.islandId ?? host.islandId;
  c.regionId = cap?.regionId ?? host.regionId;
  c.settlementId = cap?.id ?? host.settlementId;
}

function marriageBond(ctx: Ctx, t: Treaty): void {
  const s = ctx.s;
  const [a, b] = t.parties;
  const x = spawnKin(ctx, a, '族人', 'married_abroad');
  const y = spawnKin(ctx, b, '族人', 'married_abroad');
  x.spouseId = y.id;
  y.spouseId = x.id;
  moveToSeatCapital(ctx, x.id, b);
  addEvent(ctx, {
    kind: 'marriage',
    text: `${seatLabel(s, a)}的族人${x.name}远渡重洋，嫁娶${seatLabel(s, b)}的族人${y.name}，两家结为姻亲。`,
    vis: t.public ? { scope: 'public', islands: [islandOfSeat(ctx, a), islandOfSeat(ctx, b)] } : { scope: 'private', seats: [a, b] },
    seats: [a, b],
    drama: 2,
    tags: ['love'],
  });
}

function hostageSwap(ctx: Ctx, t: Treaty): void {
  const s = ctx.s;
  const [a, b] = t.parties;
  const ha = spawnKin(ctx, a, '质子', 'hostage');
  const hb = spawnKin(ctx, b, '质子', 'hostage');
  moveToSeatCapital(ctx, ha.id, b);
  moveToSeatCapital(ctx, hb.id, a);
  t.hostages = { [a]: ha.id, [b]: hb.id };
  addEvent(ctx, {
    kind: 'hostage',
    text: `${seatLabel(s, a)}送${ha.name}、${seatLabel(s, b)}送${hb.name}，互为质子。`,
    vis: t.public ? { scope: 'public', islands: [islandOfSeat(ctx, a), islandOfSeat(ctx, b)] } : { scope: 'private', seats: [a, b] },
    seats: [a, b],
    drama: 2,
  });
}

/** 情报共享：互换已确认的岛屿（裁判背书，计入「知存在」） */
export function shareIntel(ctx: Ctx, t: Treaty): void {
  const s = ctx.s;
  const [a, b] = t.parties;
  const give = (from: SeatId, to: SeatId) => {
    const src = s.seats[from];
    const dst = s.seats[to];
    const home = ctx.islands.get(seatChar(s, to).islandId)!;
    const gained: string[] = [];
    for (const isl of ctx.map.islands) {
      if ((src.knowledge[isl.id]?.level ?? 0) < 3) continue;
      const k = dst.knowledge[isl.id];
      if (k.level >= 3) continue;
      k.level = 3;
      k.confirmedTurn = s.turn;
      k.bearing = bearingBetween(home.center, isl.center);
      k.falseFrom = undefined;
      k.sources.push(`与${from}情报共享`);
      gained.push(isl.name);
    }
    if (gained.length) privateNote(ctx, to, `依「情报共享」之约，${seatLabel(s, from)}交来的海图经裁判核实：确认存在 ${gained.join('、')}。`, { kind: 'knowledge', drama: 2 });
  };
  give(a, b);
  give(b, a);
}

export function doBreakTreaty(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const t = ctx.s.treaties[a.target!];
  if (!t || t.status !== 'active' || !t.parties.includes(seat)) return reject(ctx, seat, a, '该约定不在生效中');
  breakTreatyBy(ctx, t.id, seat, flavor(a));
  accept(ctx, seat, a, `撕毁「${PACT_LABEL[t.kind]}」（信誉 ${Math.round(ctx.s.seats[seat].reputation)}）`);
}

export function doDemand(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const other = a.target as SeatId;
  if (!s.seats[seat].contacts[other]) return reject(ctx, seat, a, `你还没有与 ${other} 接触`);
  const sum = grievanceSum(ctx, seat, other);
  if (sum <= 0) return reject(ctx, seat, a, `你对 ${other} 并无记在案的怨恨，无从索偿`);
  const g = Object.values(s.grievances).filter((x) => x.victim === seat && x.against === other && !x.resolved).sort((p, q) => q.weight - p.weight)[0];
  const want = (a.params.want as Partial<Res>) ?? {};
  const terms = String(a.params.terms ?? a.detail ?? '').trim() || `为「${g.reason}」讨个说法`;
  createProposal(ctx, seat, other, 'reparation', terms, true, {}, want, g.id);
  addEvent(ctx, {
    kind: 'demand',
    text: `${seatLabel(s, seat)} 公开声讨 ${seatLabel(s, other)}：${terms.slice(0, 80)}${resValue(want) ? `，索要 ${resText(want)}` : ''}。`,
    vis: { scope: 'public', islands: [islandOfSeat(ctx, seat), islandOfSeat(ctx, other)] },
    seats: [seat, other],
    drama: 2,
  });
  accept(ctx, seat, a, `向 ${s.seats[other].label} 声讨索偿（积怨 ${sum}）`);
}

export function doShareMap(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const other = a.target as SeatId;
  if (!s.seats[seat].contacts[other]) return reject(ctx, seat, a, `你还没有与 ${other} 接触`);
  const ids = String(a.params.islands ?? '')
    .split(/[,，、\s]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const me = s.seats[seat];
  const dst = s.seats[other];
  const falsify = !!a.params.falsify;
  const home = ctx.islands.get(seatChar(s, other).islandId)!;
  const done: string[] = [];
  for (const raw of ids) {
    const isl = ctx.map.islands.find((i) => i.id.toLowerCase() === raw.toLowerCase() || i.name === raw);
    if (!isl || (me.knowledge[isl.id]?.level ?? 0) < 3) continue;
    if (isl.id === dst.homeIslandId) continue;
    const k = dst.knowledge[isl.id];
    if (k.level >= 3) continue;
    const truth = bearingBetween(home.center, isl.center);
    let dir = truth;
    if (falsify) {
      const wrong = DIRS.filter((d) => d !== truth);
      dir = ctx.rng.pick(wrong);
      k.falseFrom = seat;
    } else k.falseFrom = undefined;
    k.level = Math.max(k.level, 2) as 2;
    k.bearing = dir;
    k.heardTurn ??= s.turn;
    k.sources.push(`${seat}所赠星图`);
    done.push(`${isl.name}（${DIR_LABEL[dir]}）`);
  }
  if (!done.length) return reject(ctx, seat, a, '没有可赠的星图（要是你已确认、对方还没确认的岛）');
  privateNote(ctx, other, `${seatLabel(s, seat)} 送来星图：${done.join('、')}。真伪未经核实。`, { kind: 'knowledge', drama: 1 });
  accept(ctx, seat, a, `把${done.length}座岛的方位${falsify ? '（伪造）' : ''}交给 ${dst.label}`);
  if (falsify) addEvent(ctx, { kind: 'deceit', text: `${seatLabel(s, seat)} 给 ${dst.label} 的星图是伪造的：${done.join('、')}。`, vis: { scope: 'dm' }, seats: [seat, other], drama: 2, tags: ['deceit'] });
}

export function doExpel(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const e = s.expeditions[a.target!];
  if (!e || !e.seat || e.seat === seat || !e.islandId) return reject(ctx, seat, a, '该船队不在你这里');
  const f = seatFaction(s, seat);
  const mine = f.islandId === e.islandId || controlled(s, f.id).some((x) => x.islandId === e.islandId);
  if (!mine) return reject(ctx, seat, a, '只能处置停在你势力所在岛上的外来船队');
  const mode = String(a.params.mode);
  if (mode === 'detain') {
    if (e.detained) return reject(ctx, seat, a, '已经扣下了');
    e.detained = true;
    s.seats[seat].reputation += RULES.rep.detain;
    addGrievance(ctx, e.seat, seat, `扣留「${e.name}」`, 20);
    accept(ctx, seat, a, `扣留了 ${e.seat} 的「${e.name}」`);
  } else {
    e.detained = false;
    e.status = 'returning';
    e.legFrom = { ...e.pos };
    e.legTo = { ...e.home };
    e.legElapsed = 0;
    addGrievance(ctx, e.seat, seat, `驱逐「${e.name}」`, 5);
    accept(ctx, seat, a, `驱逐了 ${e.seat} 的「${e.name}」`);
  }
  ensureContact(ctx, seat, e.seat, '处置来船');
  addEvent(ctx, {
    kind: mode === 'detain' ? 'detain' : 'expel',
    text: `${seatLabel(s, seat)}${mode === 'detain' ? '扣留' : '驱逐'}了来自${s.seats[e.seat].label}的「${e.name}」${flavor(a)}。`,
    vis: { scope: 'public', islands: [e.islandId] },
    seats: [seat, e.seat],
    islandId: e.islandId,
    pos: e.pos,
    drama: 2,
  });
}
