// 免费的模拟玩家：只看本席视图，按「发展 -> 造船 -> 远航」的固定优先级挑合法意图。
// 规则引擎和防串台规则对它一视同仁；它不会读到别的席位私密信息。
import { ACTION_BY_ID, TECHS, actionLabel } from '../../shared/catalog.ts';
import type { IntentField, IntentItem, RawIntent, TechId } from '../../shared/types.ts';
import type { SeatView, SettlementView } from '../engine/views.ts';

export interface SimAnswer {
  answer: RawIntent;
  thinking: string;
}

type FieldMap = Record<IntentField, IntentItem[]>;

const TECH_PATH: TechId[] = ['canoe', 'sail', 'navigation'];

const RES_LABEL: Record<string, string> = { food: '粮', wood: '木', stone: '石', ore: '矿' };

function factionIsland(view: SeatView): string {
  return view.regions.find((r) => r.id === view.faction.baseRegionId)?.islandId ?? view.me.islandId;
}

/** 与引擎 hasPresence 的含义一致：本人、自己的聚落、停驻的船队。 */
function hasPresence(view: SeatView, islandId: string): boolean {
  if (!view.me.away && view.me.islandId === islandId) return true;
  if (view.faction.settlements.some((s) => s.islandId === islandId)) return true;
  return view.expeditions.some((e) => e.islandId === islandId && (e.status === 'landed' || e.status === 'resident'));
}

function levelOf(view: SeatView, regionId: string, res: string): number {
  const r = view.regions.find((x) => x.id === regionId);
  if (!r) return 0;
  return res === 'food' ? Math.max(r.res.food, r.res.fish) : (r.res as Record<string, number>)[res] ?? 0;
}

/** 某个已探明区域是否可以安全劳作（未被别的势力控制）。 */
function canWork(view: SeatView, regionId: string): boolean {
  const st = view.settlements.find((s) => s.regionId === regionId);
  return !st || st.owner === 'me' || st.owner === 'npc';
}

function bestRegion(view: SeatView, res: string): string | null {
  const island = factionIsland(view);
  let best: { id: string; lvl: number } | null = null;
  for (const r of view.regions) {
    if (r.islandId !== island || !canWork(view, r.id)) continue;
    const lvl = levelOf(view, r.id, res);
    if (lvl <= 0) continue;
    if (!best || lvl > best.lvl) best = { id: r.id, lvl };
  }
  return best?.id ?? null;
}

/** 下一步要攒多少木（没有别的来源，只能靠劳作攒）。 */
function woodNeed(view: SeatView): number {
  const f = view.faction;
  const has = (t: TechId) => f.techs.includes(t);
  if (!has('canoe')) return 4;
  if (f.boats.canoe + f.boats.sail === 0) return 4;
  if (f.settlements.length === 0) return 10;
  const ownCoastal = ownCoastalSettlement(view);
  if (has('sail') && ownCoastal && !ownCoastal.buildings.includes('dock')) return 12;
  if (has('sail') && ownCoastal?.buildings.includes('dock') && f.boats.sail === 0) return 12;
  return 0;
}

function ownCoastalSettlement(view: SeatView): SettlementView | undefined {
  return view.faction.settlements.find((s) => view.regions.find((r) => r.id === s.regionId)?.coastal);
}

function nextTech(view: SeatView): TechId | null {
  const f = view.faction;
  if (f.research) {
    const cur = f.research.tech;
    if (!f.techs.includes(cur)) return cur;
  }
  for (const t of TECH_PATH) {
    if (f.techs.includes(t)) continue;
    const spec = TECHS[t];
    if (spec.requires.every((x) => f.techs.includes(x))) return t;
  }
  return null;
}

function gatherIntent(view: SeatView, resource: string): IntentItem | null {
  const id = bestRegion(view, resource);
  if (!id) return null;
  const r = view.regions.find((x) => x.id === id)!;
  return {
    action: 'gather',
    target: id,
    resource,
    detail: `在${r.name}带人采集${RES_LABEL[resource] ?? resource}`,
  };
}

function desiredGather(view: SeatView): IntentItem | null {
  const f = view.faction;
  const woodLeft = Math.ceil(woodNeed(view) - f.res.wood);
  if (woodLeft > 0 && bestRegion(view, 'wood')) return gatherIntent(view, 'wood');
  if (f.res.food < 24 && bestRegion(view, 'food')) return gatherIntent(view, 'food');
  if (woodLeft > 0) return gatherIntent(view, 'food');
  return gatherIntent(view, 'food') ?? gatherIntent(view, 'wood');
}

function researchIntent(view: SeatView): IntentItem | null {
  const t = nextTech(view);
  if (!t) return null;
  return { action: 'research', target: t, detail: `钻研「${TECHS[t].label}」` };
}

/** 造船属于「探索」栏（见动作目录的 field），不能混进内政。 */
function boatIntent(view: SeatView): IntentItem | null {
  const f = view.faction;
  const has = (t: TechId) => f.techs.includes(t);
  const wood = Math.floor(f.res.wood);

  if (has('canoe') && f.boats.canoe + f.boats.sail === 0 && wood >= 4) {
    return { action: 'build_boat', kind: 'canoe', count: 1, detail: '造一条独木舟' };
  }
  const ownCoastal = ownCoastalSettlement(view);
  if (has('sail') && ownCoastal?.buildings.includes('dock') && f.boats.sail === 0 && wood >= 12) {
    return { action: 'build_boat', kind: 'sail', count: 1, detail: '造一条帆船' };
  }
  return null;
}

/** 内政的「建造」：立聚落或修船坞。 */
function buildingIntent(view: SeatView): IntentItem | null {
  const f = view.faction;
  const has = (t: TechId) => f.techs.includes(t);
  const wood = Math.floor(f.res.wood);

  if (f.settlements.length === 0 && f.band >= 8 && wood >= 10 && f.res.food >= 6) {
    const island = factionIsland(view);
    const target = view.regions.find(
      (r) => r.islandId === island && r.coastal && !r.settlementId && !view.settlements.some((s) => s.regionId === r.id),
    );
    if (target) return { action: 'build', target: 'settlement', region: target.id, detail: `在${target.name}建一处自己的聚落` };
  }

  const ownCoastal = ownCoastalSettlement(view);
  if (has('sail') && ownCoastal && !ownCoastal.buildings.includes('dock') && wood >= 12) {
    return { action: 'build', target: 'dock', settlement: ownCoastal.id, detail: `在「${ownCoastal.name}」修船坞` };
  }
  return null;
}

function recruitIntent(view: SeatView): IntentItem | null {
  const f = view.faction;
  const targetBand = f.settlements.length === 0 ? 8 : 9;
  if (f.band >= targetBand) return null;
  if (f.res.food < 5) return null;
  const cands = view.settlements.filter((s) => {
    if (s.owner !== 'me' && s.owner !== 'npc') return false;
    if (s.owner === 'npc' && s.attitude < 0) return false;
    if (s.kind === 'pirate_cove' || s.pop < 8) return false;
    return s.islandId === factionIsland(view) || s.islandId === view.me.islandId;
  });
  const score = (s: SettlementView) => s.pop + (s.owner === 'me' ? 0 : s.attitude);
  cands.sort((a, b) => score(b) - score(a));
  const st = cands[0];
  if (!st) return null;
  return { action: 'recruit', target: st.id, detail: `从「${st.name}」招揽追随者` };
}

/** 选一个还没被承认登陆过的外岛；先已知方位可靠的（2），再退而求其次用传闻方位（1）。 */
function voyageTarget(view: SeatView): { target: string; level: number } | null {
  const cands = view.islands.filter((i) => i.kind === 'main' && !i.isHome && !i.landed && i.bearing);
  cands.sort((a, b) => b.level - a.level || Number(b.here) - Number(a.here) || a.id.localeCompare(b.id));
  const top = cands[0];
  if (!top || top.level < 1) return null;
  return { target: top.id, level: top.level };
}

function voyageIntent(view: SeatView): IntentItem | null {
  const f = view.faction;
  const me = view.me;
  if (me.away || me.isChild) return null;
  if (view.expeditions.length > 0) return null;
  if (me.islandId !== factionIsland(view)) return null;
  const totalBoats = f.boats.canoe + f.boats.sail;
  if (totalBoats === 0) return null;
  const target = voyageTarget(view);
  if (!target) return null;

  // 帆船又稳又快；只有独木舟时也允许，但船更小、风险更高。
  const useSail = f.boats.sail > 0;
  const boatKind: 'sail' | 'canoe' = useSail ? 'sail' : 'canoe';
  const cap = useSail ? 15 : 6;
  const crew = Math.min(cap, f.band, Math.max(2, Math.min(f.band, 4)));
  if (crew < 2) return null;
  const wantFood = crew * 10;
  if (f.res.food < wantFood + 2) return null; // 还得多攒点口粮
  const supplies = Math.min(Math.floor(f.res.food) - 2, wantFood);
  if (supplies <= 0) return null;

  // 离得远的（传闻方位）用帆船才试；独木舟先别冒这个险。
  if (!useSail && target.level < 2) return null;
  return {
    action: 'voyage',
    target: target.target,
    leader: 'self',
    crew,
    ...(useSail ? { sail: 1 } : { canoe: 1 }),
    purpose: 'explore',
    supplies,
    detail: `亲自带队，为这片海域找下一座岛`,
  };
}

function explorePlan(view: SeatView, allowBoat = true): IntentItem[] {
  const out: IntentItem[] = [];
  const v = voyageIntent(view);
  if (v) out.push(v);
  if (allowBoat && out.length < 2) {
    const boat = boatIntent(view);
    if (boat) out.push(boat);
  }
  if (out.length < 2 && view.frontier.some((f) => hasPresence(view, f.islandId))) {
    out.push({ action: 'scout', target: 'auto', detail: '就近踏勘还没走到的相邻区域' });
  }
  if (out.length < 2 && view.islands.some((i) => i.level < 3)) out.push({ action: 'observe', detail: '观天望海，找海那边陆地的线索' });
  if (out.length < 2 && view.regions.some((r) => r.feature === 'ruins' && (r.ruinsLeft ?? 0) > 0)) {
    const r = view.regions.find((x) => x.feature === 'ruins' && (x.ruinsLeft ?? 0) > 0)!;
    if (hasPresence(view, r.islandId)) out.push({ action: 'excavate', target: r.id, detail: `发掘${r.name}的遗迹` });
  }
  return out;
}

function diplomacyPlan(view: SeatView): IntentItem[] {
  const out: IntentItem[] = [];
  for (const p of view.diplomacy.incoming) {
    if (out.length >= 2) break;
    out.push({ action: 'respond', target: p.id, accept: true, detail: '接受对方的提议' });
  }
  return out;
}

function personalPlan(view: SeatView): IntentItem[] {
  if (view.me.health < 45) return [{ action: 'rest', detail: '这一年歇下来养伤' }];
  return [];
}

/**
 * 模拟玩家的一回合回答。只看 view：不读另外四家的意图、私密事件、裁判骰表。
 */
export function simAnswer(view: SeatView): SimAnswer {
  const f = view.faction;
  const away = !!view.me.away;
  const fields: FieldMap = {
    intent_domestic: [],
    intent_diplomacy: diplomacyPlan(view),
    intent_military: [],
    intent_explore: [],
    intent_personal: personalPlan(view),
  };

  const cands: (IntentItem | null)[] = [];
  if (!away) {
    if (f.res.food < 7) cands.push(gatherIntent(view, 'food'));
    cands.push(buildingIntent(view));
  }
  cands.push(researchIntent(view));
  if (!away) {
    cands.push(recruitIntent(view));
    cands.push(desiredGather(view));
  }
  for (const c of cands) {
    if (fields.intent_domestic.length >= 2) break;
    if (c) fields.intent_domestic.push(c);
  }
  if (!away && fields.intent_domestic.length < 2) {
    const more = desiredGather(view);
    if (more) fields.intent_domestic.push(more);
  }
  // 内政的「建造」已经要吃一笔木材；同回合的探索就不再排造船，免得看到的是旧库存
  const allowBoat = !fields.intent_domestic.some((a) => a.action === 'build');
  fields.intent_explore = explorePlan(view, allowBoat);

  // 孩童的身体做不了成年人的事：把动作表里 adultOnly 的项拿掉（引擎也会驳回）
  if (view.me.isChild) {
    for (const fld of Object.keys(fields) as IntentField[]) {
      fields[fld] = fields[fld].filter((a) => !ACTION_BY_ID[a.action]?.adultOnly);
    }
  }

  const all = [...fields.intent_domestic, ...fields.intent_diplomacy, ...fields.intent_military, ...fields.intent_explore, ...fields.intent_personal];
  const planText = all.map((a) => actionLabel(a.action)).join('、');
  const thinking = `（模拟玩家）今年看了看自己的家底，打算：${planText || '先观望'}。`;
  const answer: RawIntent = {
    turn: view.turn,
    intent_domestic: fields.intent_domestic,
    intent_diplomacy: fields.intent_diplomacy,
    intent_military: fields.intent_military,
    intent_explore: fields.intent_explore,
    intent_personal: fields.intent_personal,
    public_declaration: '',
    secret_letters: [],
    notes: '（模拟玩家）',
  };
  return { answer, thinking };
}
