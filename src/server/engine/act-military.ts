// 军事与暗面：练兵、布防、劫掠、攻伐（慢节奏围攻）、宣战、刺探、行刺、煽动、清剿（可联军）。
import type { NormalizedAction, SeatId, Settlement } from '../../shared/types.ts';
import {
  accept,
  activeTreaty,
  addGrievance,
  atWar,
  attackStrength,
  breakTreatyBy,
  ensureContact,
  flavor,
  reject,
  settlementDefense,
  startWar,
} from './act.ts';
import { milestoneOnce } from './act-home.ts';
import { killChar } from './life.ts';
import { RULES } from './rules.ts';
import {
  addAttitude,
  addEvent,
  controlled,
  hasPresence,
  hasTech,
  people,
  privateNote,
  seatChar,
  seatFaction,
  seatLabel,
  type Ctx,
} from './state.ts';

export function doTrain(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const f = seatFaction(ctx.s, seat);
  let n = Math.floor(Number(a.params.count ?? 0));
  const cap = Math.floor(f.band * 0.5) - f.soldiers;
  if (cap <= 0) return reject(ctx, seat, a, `兵最多为追随者的一半（追随者 ${Math.round(f.band)}，现有兵 ${Math.round(f.soldiers)}）`);
  n = Math.min(n, cap, Math.floor(f.res.food));
  if (hasTech(f, 'bronze')) n = Math.min(n, Math.floor(f.res.ore / 0.5));
  if (n <= 0) return reject(ctx, seat, a, '粮（或青铜所需的矿）不够练兵');
  f.res.food -= n;
  if (hasTech(f, 'bronze')) f.res.ore -= n * 0.5;
  f.soldiers += n;
  accept(ctx, seat, a, `练兵 ${n} 人（现有兵 ${Math.round(f.soldiers)}）`);
}

export function doFortify(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const f = seatFaction(ctx.s, seat);
  const st = ctx.s.settlements[a.target!];
  if (!st || st.factionId !== f.id) return reject(ctx, seat, a, '只能为你控制的聚落布防');
  if (f.res.food < 2) return reject(ctx, seat, a, '布防要耗粮 2');
  f.res.food -= 2;
  st.fortifiedTurn = ctx.s.turn;
  accept(ctx, seat, a, `「${st.name}」本年加强戒备`);
}

function ownerSeatOf(ctx: Ctx, st: Settlement): SeatId | undefined {
  return st.factionId ? ctx.s.factions[st.factionId]?.seat : undefined;
}

function breakPeaceWith(ctx: Ctx, seat: SeatId, victim: SeatId, why: string): void {
  const t = activeTreaty(ctx, seat, victim, ['non_aggression', 'alliance', 'peace']);
  if (t) breakTreatyBy(ctx, t.id, seat, why);
}

export function doRaid(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const st = s.settlements[a.target!];
  if (!st) return reject(ctx, seat, a, '聚落不存在');
  if (st.factionId === f.id) return reject(ctx, seat, a, '不能劫掠自己的聚落');
  const { a: A, viaExpedition } = attackStrength(ctx, seat, st.islandId);
  if (A <= 0) return reject(ctx, seat, a, '你在那座岛上没有可用的人手（需本势力在岛，或有船队停靠）');
  const victim = ownerSeatOf(ctx, st);
  if (victim) {
    breakPeaceWith(ctx, seat, victim, '（劫掠）');
    ensureContact(ctx, seat, victim, '刀兵相见');
  }
  const D = settlementDefense(ctx, st);
  const win = ctx.rng.chance(A / (A + D));
  const e = viaExpedition ? s.expeditions[viaExpedition] : null;
  const lose = (frac: number) => {
    if (e) e.crew = Math.max(1, Math.round(e.crew * (1 - frac)));
    else {
      const d = Math.round(f.soldiers * frac);
      f.soldiers -= d;
      f.band -= d;
    }
  };
  if (win) {
    const owner = st.factionId ? s.factions[st.factionId] : null;
    const food = owner ? Math.round(owner.res.food * RULES.raid.lootShare) : Math.round(st.pop * 0.4);
    const shells = owner ? Math.round(owner.res.shells * RULES.raid.lootShare) : Math.round(st.pop * 0.05);
    if (owner) {
      owner.res.food -= food;
      owner.res.shells -= shells;
    }
    if (e) {
      e.cargo.food = (e.cargo.food ?? 0) + food;
      e.cargo.shells = (e.cargo.shells ?? 0) + shells;
    } else {
      f.res.food += food;
      f.res.shells += shells;
    }
    st.pop = Math.max(1, st.pop * 0.97);
    lose(0.06);
    accept(ctx, seat, a, `劫掠「${st.name}」得手：粮${food} 贝${shells}`);
  } else {
    lose(0.15);
    accept(ctx, seat, a, `劫掠「${st.name}」被击退`);
  }
  addAttitude(st, seat, RULES.attitude.raid);
  if (victim) addGrievance(ctx, victim, seat, `劫掠「${st.name}」`, RULES.raid.grievance);
  addEvent(ctx, {
    kind: 'raid',
    text: `${seatLabel(s, seat)}的人${win ? '劫掠了' : '袭击'}「${st.name}」${win ? '' : '，被击退'}${flavor(a)}。`,
    vis: { scope: 'public', islands: [st.islandId] },
    seats: victim ? [seat, victim] : [seat],
    islandId: st.islandId,
    pos: st.pos,
    drama: victim ? 2 : 1,
    fx: { kind: 'battle' },
  });
  if (a.params.personal && !e) personalRisk(ctx, seat, `劫掠「${st.name}」时`);
}

function personalRisk(ctx: Ctx, seat: SeatId, where: string): void {
  if (ctx.rng.chance(RULES.death.battlePersonal)) {
    killChar(ctx, seatChar(ctx.s, seat).id, `${where}中箭身亡`);
  }
}

export function doAttack(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const st = s.settlements[a.target!];
  if (!st) return reject(ctx, seat, a, '聚落不存在');
  if (st.factionId === f.id) return reject(ctx, seat, a, '这是你自己的聚落');
  if (st.kind === 'temple') return reject(ctx, seat, a, '神殿受全岛敬畏，不可攻伐');
  const { a: A, viaExpedition } = attackStrength(ctx, seat, st.islandId);
  if (A <= 0) return reject(ctx, seat, a, '你在那座岛上没有可用的兵力');
  const victim = ownerSeatOf(ctx, st);
  if (victim && !atWar(ctx, seat, victim)) startWar(ctx, seat, victim, `出兵围攻「${st.name}」`);
  const D = settlementDefense(ctx, st);
  const ratio = A / (A + D);
  if (!st.siege || st.siege.factionId !== f.id) st.siege = { factionId: f.id, progress: 0, since: s.turn };
  st.siege.progress += RULES.siege.rate * ratio * ctx.rng.range(0.8, 1.2);
  st.siege.since = s.turn;
  // 双方伤亡
  const e = viaExpedition ? s.expeditions[viaExpedition] : null;
  const atkLoss = RULES.siege.attackerLoss * (1 - ratio);
  if (e) e.crew = Math.max(1, Math.round(e.crew * (1 - atkLoss)));
  else {
    const d = Math.round(f.soldiers * atkLoss);
    f.soldiers -= d;
    f.band -= d;
  }
  st.pop = Math.max(1, st.pop * (1 - RULES.siege.defenderLoss * ratio));
  if (victim) {
    const vf = s.factions[st.factionId!];
    vf.soldiers = Math.max(0, vf.soldiers * (1 - RULES.siege.defenderLoss * ratio));
  }
  if (st.siege.progress >= 100) {
    const prevOwner = st.factionId ? s.factions[st.factionId] : null;
    st.factionId = f.id;
    st.loyalty = RULES.loyalty.conquered;
    st.siege = undefined;
    f.prestige += 3;
    if (!f.capitalId) f.capitalId = st.id;
    if (prevOwner && prevOwner.capitalId === st.id) prevOwner.capitalId = controlled(s, prevOwner.id)[0]?.id;
    for (const other of Object.values(s.settlements)) if (other.islandId === st.islandId && other.id !== st.id && !other.factionId) addAttitude(other, seat, RULES.attitude.conquerOthers);
    accept(ctx, seat, a, `攻克「${st.name}」`);
    addEvent(ctx, {
      kind: 'conquest',
      text: `${seatLabel(s, seat)}攻克「${st.name}」${prevOwner?.name ? `，自此「${st.name}」不再属于「${prevOwner.name}」` : ''}${flavor(a)}。`,
      vis: { scope: 'public', islands: [st.islandId] },
      seats: victim ? [seat, victim] : [seat],
      islandId: st.islandId,
      pos: st.pos,
      drama: 3,
      fx: { kind: 'stamp', label: '攻克', color: s.seats[seat].color },
    });
    if (prevOwner && controlled(s, prevOwner.id).length === 0 && prevOwner.name) {
      addEvent(ctx, {
        kind: 'fall',
        text: `「${prevOwner.name}」最后一座聚落陷落，这个名号在${ctx.islands.get(st.islandId)!.name}上覆灭了。`,
        vis: { scope: 'public', islands: [st.islandId] },
        seats: prevOwner.seat ? [seat, prevOwner.seat] : [seat],
        islandId: st.islandId,
        pos: st.pos,
        drama: 3,
        tags: ['fall'],
      });
      if (prevOwner.seat) prevOwner.name = undefined;
    }
  } else {
    accept(ctx, seat, a, `围攻「${st.name}」进度 ${Math.round(st.siege.progress)}/100`);
    addEvent(ctx, {
      kind: 'siege',
      text: `${seatLabel(s, seat)}的兵围住了「${st.name}」，攻势 ${Math.round(st.siege.progress)}/100${flavor(a)}。`,
      vis: { scope: 'public', islands: [st.islandId] },
      seats: victim ? [seat, victim] : [seat],
      islandId: st.islandId,
      pos: st.pos,
      drama: 2,
      fx: { kind: 'battle' },
    });
  }
  if (victim) addGrievance(ctx, victim, seat, `围攻「${st.name}」`, 10);
  if (a.params.personal && !e) personalRisk(ctx, seat, `攻打「${st.name}」`);
}

export function doDeclareWar(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const other = a.target as SeatId;
  if (!ctx.s.seats[seat].contacts[other]) return reject(ctx, seat, a, `你还没有与 ${other} 接触`);
  if (atWar(ctx, seat, other)) return reject(ctx, seat, a, '你们已在交战');
  startWar(ctx, seat, other, `公开宣战${flavor(a)}`);
  accept(ctx, seat, a, `向 ${ctx.s.seats[other].label} 宣战`);
  const w = Object.values(ctx.s.wars).find((x) => x.a === seat && x.b === other && x.status === 'active');
  if (w?.justified) milestoneOnce(ctx, 'first_war', seat, `${seatLabel(ctx.s, seat)}（${ctx.s.seats[seat].label}）向 ${ctx.s.seats[other].label} 宣战——群岛第一场有铺垫的战争`);
}

function presenceOnSeat(ctx: Ctx, seat: SeatId, target: SeatId): string | null {
  const s = ctx.s;
  const tf = seatFaction(s, target);
  const tc = seatChar(s, target);
  const islands = new Set([tf.islandId, tc.islandId, ...controlled(s, tf.id).map((x) => x.islandId)]);
  for (const i of islands) if (hasPresence(s, seat, i)) return i;
  return null;
}

export function doSpy(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const other = a.target as SeatId;
  const where = presenceOnSeat(ctx, seat, other);
  if (!where) return reject(ctx, seat, a, `你在 ${other} 的地盘上没有人（需同岛，或有船队/使节在那里）`);
  ensureContact(ctx, seat, other, '密探往来');
  if (ctx.rng.chance(RULES.spy.success)) {
    const tf = seatFaction(s, other);
    const ts = s.seats[other];
    const mains = ctx.map.islands.filter((i) => i.kind === 'main' && i.id !== ts.homeIslandId);
    const secret = Object.values(s.treaties).filter((t) => t.status === 'active' && !t.public && t.parties.includes(other));
    const report = [
      `${tf.name ? `「${tf.name}」` : '其势力'}：人口约 ${Math.round(people(s, tf))}，兵 ${Math.round(tf.soldiers)}，船 ${tf.boats.canoe + tf.boats.sail}`,
      `库存 粮${Math.round(tf.res.food)} 木${Math.round(tf.res.wood)} 石${Math.round(tf.res.stone)} 矿${Math.round(tf.res.ore)} 贝${Math.round(tf.res.shells)}`,
      `已掌握：${tf.techs.length ? tf.techs.join('、') : '无'}`,
      `已确认外岛 ${mains.filter((i) => (ts.knowledge[i.id]?.level ?? 0) >= 3).length} 座，登陆 ${mains.filter((i) => ts.knowledge[i.id]?.landed).length} 座`,
      secret.length ? `有 ${secret.length} 项未公开的约定（对象：${secret.map((t) => (t.parties[0] === other ? t.parties[1] : t.parties[0])).join('、')}）` : '未见秘密约定',
    ].join('；');
    accept(ctx, seat, a, `刺探 ${other} 成功`);
    privateNote(ctx, seat, `密探回报（${other}）：${report}。`, { kind: 'intel', drama: 1 });
  } else if (ctx.rng.chance(RULES.spy.caught)) {
    s.seats[seat].reputation += RULES.rep.caughtSpy;
    addGrievance(ctx, other, seat, '派密探潜入', RULES.spy.grievance);
    accept(ctx, seat, a, `密探在 ${other} 处被擒`);
    addEvent(ctx, {
      kind: 'spy_caught',
      text: `${seatLabel(s, other)}擒获一名密探，供出主使是 ${seatLabel(s, seat)}（${s.seats[seat].label}）。`,
      vis: { scope: 'public', islands: [where] },
      seats: [seat, other],
      islandId: where,
      drama: 2,
      tags: ['scandal'],
    });
  } else accept(ctx, seat, a, `密探无功而返`);
}

export function doAssassinate(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  let targetId = a.target!;
  if (targetId.startsWith('seat:')) targetId = s.seats[targetId.slice(5) as SeatId].charId;
  const t = s.chars[targetId];
  if (!t?.alive) return reject(ctx, seat, a, '目标已不在人世');
  if (t.seat === seat) return reject(ctx, seat, a, '这是你自己');
  if (t.away) return reject(ctx, seat, a, '目标正在海上');
  if (!hasPresence(s, seat, t.islandId)) return reject(ctx, seat, a, '你在目标所在的岛上没有人');
  const victimSeat = t.seat ?? (t.factionId ? s.factions[t.factionId]?.seat : undefined);
  const f = seatFaction(s, seat);
  // 质子在你手里：处决
  const hostageTreaty = Object.values(s.treaties).find((x) => x.hostages && Object.values(x.hostages).includes(t.id) && x.parties.includes(seat));
  const inCustody = hostageTreaty && t.islandId === f.islandId;
  let p: number = RULES.assassinate.success;
  if (t.seat && seatFaction(s, t.seat).soldiers >= 10) p *= 0.7;
  if (inCustody) p = 1;
  if (ctx.rng.chance(p)) {
    accept(ctx, seat, a, inCustody ? `处决了质子${t.name}` : `刺杀${t.name}得手`);
    if (inCustody && victimSeat) {
      addGrievance(ctx, victimSeat, seat, `处决质子${t.name}`, 40);
      addEvent(ctx, {
        kind: 'execution',
        text: `${seatLabel(s, seat)}处决了质子${t.name}${flavor(a)}。`,
        vis: { scope: 'public', islands: [t.islandId] },
        seats: [seat, victimSeat],
        drama: 3,
        tags: ['grief'],
      });
    }
    killChar(ctx, t.id, inCustody ? '被处决' : '遇刺');
  } else if (!inCustody && ctx.rng.chance(RULES.assassinate.caught)) {
    s.seats[seat].reputation += RULES.rep.caughtAssassin;
    if (victimSeat) addGrievance(ctx, victimSeat, seat, `行刺${t.name}`, RULES.assassinate.grievance);
    accept(ctx, seat, a, `行刺失败，刺客被擒`);
    addEvent(ctx, {
      kind: 'assassin_caught',
      text: `有刺客欲刺杀${t.name}，失手被擒，供出主使是 ${seatLabel(s, seat)}（${s.seats[seat].label}）。`,
      vis: { scope: 'public', islands: [t.islandId] },
      seats: victimSeat ? [seat, victimSeat] : [seat],
      islandId: t.islandId,
      drama: 3,
      tags: ['scandal'],
    });
    if (victimSeat) ensureContact(ctx, seat, victimSeat, '刺客案');
  } else accept(ctx, seat, a, `行刺未果，刺客脱身`);
}

export function doIncite(ctx: Ctx, seat: SeatId, a: NormalizedAction): void {
  const s = ctx.s;
  const f = seatFaction(s, seat);
  const st = s.settlements[a.target!];
  if (!st || !st.factionId || st.factionId === f.id) return reject(ctx, seat, a, '只能煽动他方控制的聚落');
  if (!hasPresence(s, seat, st.islandId)) return reject(ctx, seat, a, '你在那座岛上没有人');
  const victim = ownerSeatOf(ctx, st);
  st.loyalty = Math.max(0, st.loyalty + RULES.incite.loyalty * ctx.rng.range(0.7, 1.3));
  accept(ctx, seat, a, `煽动「${st.name}」，其忠诚跌到 ${Math.round(st.loyalty)}`);
  if (ctx.rng.chance(RULES.incite.caught)) {
    s.seats[seat].reputation += RULES.rep.caughtIncite;
    if (victim) addGrievance(ctx, victim, seat, `煽动「${st.name}」`, RULES.incite.grievance);
    addEvent(ctx, {
      kind: 'incite_caught',
      text: `「${st.name}」有人散布流言被抓，背后是 ${seatLabel(s, seat)}（${s.seats[seat].label}）。`,
      vis: { scope: 'public', islands: [st.islandId] },
      seats: victim ? [seat, victim] : [seat],
      islandId: st.islandId,
      drama: 2,
      tags: ['scandal'],
    });
  }
}

/** 清剿：同一回合多家打同一目标视为联军 */
export function resolveSuppress(ctx: Ctx, list: { seat: SeatId; a: NormalizedAction }[]): void {
  const s = ctx.s;
  const byThreat = new Map<string, { seat: SeatId; a: NormalizedAction; str: number; via?: string }[]>();
  for (const { seat, a } of list) {
    const th = s.threats[a.target!];
    if (!th || !th.active) {
      reject(ctx, seat, a, '该威胁已不存在');
      continue;
    }
    const { a: A, viaExpedition } = attackStrength(ctx, seat, th.islandId);
    if (A <= 0) {
      reject(ctx, seat, a, '你在那座岛上没有可用的兵力');
      continue;
    }
    const g = byThreat.get(th.id) ?? [];
    g.push({ seat, a, str: A, via: viaExpedition });
    byThreat.set(th.id, g);
  }
  for (const [thId, group] of byThreat) {
    const th = s.threats[thId];
    const A = group.reduce((sum, x) => sum + x.str, 0) * (group.length > 1 ? 1.15 : 1);
    const p = Math.min(0.95, (A / (A + th.strength)) * 1.2);
    const win = ctx.rng.chance(p);
    const names = group.map((x) => seatLabel(s, x.seat)).join('、');
    const seats = group.map((x) => x.seat);
    const reg = ctx.map.regions[th.regionId];
    if (win) {
      th.active = false;
      const loot = th.kind === 'pirates' ? { food: 14, shells: 8 } : { food: 0, shells: 4 };
      for (const x of group) {
        const f = seatFaction(s, x.seat);
        f.res.food += loot.food / group.length;
        f.res.shells += loot.shells / group.length;
        f.prestige += 4;
        accept(ctx, x.seat, x.a, `${group.length > 1 ? '联军' : ''}清剿「${th.name}」告捷`);
      }
      if (th.kind === 'pirates') for (const st of Object.values(s.settlements)) if (st.islandId === th.islandId) for (const x of group) addAttitude(st, x.seat, RULES.attitude.pirateRelief);
      const cove = Object.values(s.settlements).find((st) => st.regionId === th.regionId && st.kind === 'pirate_cove');
      if (cove) {
        cove.kind = 'hamlet';
        cove.name = `${reg.name.slice(0, 2)}旧寨`;
        cove.pop = Math.max(5, cove.pop * 0.5);
      }
    } else {
      th.strength *= 0.8;
      for (const x of group) {
        const f = seatFaction(s, x.seat);
        if (x.via) s.expeditions[x.via].crew = Math.max(1, Math.round(s.expeditions[x.via].crew * 0.8));
        else {
          const d = Math.round(f.soldiers * 0.15);
          f.soldiers -= d;
          f.band -= d;
        }
        accept(ctx, x.seat, x.a, `清剿「${th.name}」受挫`);
      }
    }
    addEvent(ctx, {
      kind: 'suppress',
      text: `${names}${group.length > 1 ? '联军' : ''}${win ? '剿灭了' : '进攻'}${reg.name}的「${th.name}」${win ? '' : '，未能得手'}。`,
      vis: { scope: 'public', islands: [th.islandId] },
      seats,
      islandId: th.islandId,
      pos: reg.center,
      drama: group.length > 1 ? 3 : 1,
      fx: { kind: 'battle' },
      tags: group.length > 1 ? ['joint_op'] : undefined,
    });
    if (group.length > 1) {
      for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) ensureContact(ctx, group[i].seat, group[j].seat, '并肩作战');
      milestoneOnce(ctx, 'first_joint_op', seats[0], `${names}组成群岛第一支联军`);
    }
    for (const x of group) if (x.a.params.personal && !x.via) personalRisk(ctx, x.seat, `清剿「${th.name}」`);
  }
}
