// 意图校验（方案 §8.2）：把模型交来的 JSON 规整成结构化动作；不认识的动作、看不见的目标、超额条目一律驳回并写明原因。
// 目标只能从“本席视图”里解析——模型猜不到、也打不中它不该知道的东西。
import {
  ACTION_BY_ID,
  BUILDINGS,
  DIR_LABEL,
  FIELD_LABEL,
  FIELD_LIMIT,
  LETTER_LIMIT,
  PACT_LABEL,
  PURPOSE_LABEL,
  SEAT_META,
  TECHS,
  type ActionSpec,
  type ParamSpec,
} from '../../shared/catalog.ts';
import { isDir } from '../../shared/geom.ts';
import {
  INTENT_FIELDS,
  SEAT_IDS,
  type Dir8,
  type IntentField,
  type IntentItem,
  type NormalizedAction,
  type NormalizedIntent,
  type Rejection,
  type SeatId,
} from '../../shared/types.ts';
import { sanitizeRes } from './state.ts';
import type { SeatView } from './views.ts';

export interface Validated {
  intent: NormalizedIntent;
  rejected: Rejection[];
}

const lc = (v: unknown) => String(v ?? '').trim().toLowerCase();

export function matchSeat(raw: unknown): SeatId | null {
  const t = lc(raw).replace(/^seat:/, '');
  if (!t) return null;
  for (const id of SEAT_IDS) {
    const m = SEAT_META[id];
    if (t === id || t === m.label.toLowerCase() || t === m.nickname.toLowerCase()) return id;
  }
  for (const id of SEAT_IDS) if (t.includes(id)) return id;
  return null;
}

export function matchDir(raw: unknown): Dir8 | null {
  let t = String(raw ?? '').trim();
  t = t.replace(/^dir[:：]/i, '').replace(/方向|方|边|面/g, '');
  const up = t.toUpperCase();
  if (isDir(up)) return up;
  for (const [k, v] of Object.entries(DIR_LABEL)) if (t === v) return k as Dir8;
  return null;
}

function pickByIdOrName<T extends { id: string; name?: string }>(list: T[], raw: unknown): T | null {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  const low = t.toLowerCase();
  const byId = list.find((x) => x.id.toLowerCase() === low);
  if (byId) return byId;
  const byName = list.filter((x) => x.name && x.name === t);
  if (byName.length === 1) return byName[0];
  const loose = list.filter((x) => x.name && (t.includes(x.name) || x.name.includes(t)));
  if (loose.length === 1) return loose[0];
  // 允许写成 "名字(id)" 或 "id 名字"
  const idInText = list.find((x) => low.includes(x.id.toLowerCase()));
  return idInText ?? null;
}

const ENUM_ALIAS: Record<string, string> = {
  粮: 'food',
  粮食: 'food',
  渔获: 'food',
  鱼: 'food',
  木: 'wood',
  木材: 'wood',
  石: 'stone',
  石料: 'stone',
  矿: 'ore',
  矿石: 'ore',
  独木舟: 'canoe',
  帆船: 'sail',
  赠礼: 'gift',
  游说: 'persuade',
  归附: 'annex',
  请其归附: 'annex',
  威逼: 'demand',
  驱逐: 'expel',
  扣留: 'detain',
};
for (const [k, v] of Object.entries(PURPOSE_LABEL)) ENUM_ALIAS[v] = k;
for (const [k, v] of Object.entries(PACT_LABEL)) ENUM_ALIAS[v] = k;

function coerce(spec: ParamSpec, v: unknown): { ok: true; value: unknown } | { ok: false; reason: string } | null {
  if (v === undefined || v === null || v === '') return null;
  switch (spec.type) {
    case 'int': {
      const n = Math.floor(Number(v));
      if (!Number.isFinite(n)) return { ok: false, reason: `参数 ${spec.key} 应为整数` };
      return { ok: true, value: Math.max(spec.min ?? -1e9, Math.min(spec.max ?? 1e9, n)) };
    }
    case 'bool': {
      const t = lc(v);
      if (v === true || ['true', '1', 'yes', '是', '对'].includes(t)) return { ok: true, value: true };
      if (v === false || ['false', '0', 'no', '否', '不'].includes(t)) return { ok: true, value: false };
      return { ok: false, reason: `参数 ${spec.key} 应为 true/false` };
    }
    case 'enum': {
      const t = lc(v);
      const opt = spec.options?.find((o) => o === t) ?? spec.options?.find((o) => o === ENUM_ALIAS[String(v).trim()]);
      if (!opt) return { ok: false, reason: `参数 ${spec.key} 只能是 ${spec.options?.join('/')}` };
      return { ok: true, value: opt };
    }
    case 'res': {
      const r = sanitizeRes(v);
      if (!r) return { ok: false, reason: `参数 ${spec.key} 应为资源对象，如 {"food":5}` };
      return { ok: true, value: r };
    }
    case 'string':
      return { ok: true, value: (Array.isArray(v) ? v.join(',') : String(v)).slice(0, 240) };
  }
}

/** 把一个意图条目的目标解析成视图里存在的实体 id；失败返回原因 */
function resolveTarget(spec: ActionSpec, item: IntentItem, view: SeatView): { target?: string; reason?: string } {
  const t = spec.target;
  if (!t) return {};
  const raw = item.target ?? item.region ?? item.settlement ?? item.to ?? item.seat ?? item.tech ?? item.building;
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return t.required ? { reason: `缺少目标（${t.desc}）` } : {};
  }
  switch (t.kind) {
    case 'region': {
      if (spec.id === 'scout' && lc(raw) === 'auto') return { target: 'auto' };
      const pool =
        spec.id === 'scout'
          ? [...view.frontier.map((f) => ({ id: f.id, name: f.name })), ...view.regions.map((r) => ({ id: r.id, name: r.name }))]
          : view.regions.map((r) => ({ id: r.id, name: r.name }));
      const hit = pickByIdOrName(pool, raw);
      if (!hit) return { reason: `区域「${raw}」不在你已知的范围内` };
      return { target: hit.id };
    }
    case 'settlement': {
      const hit = pickByIdOrName(view.settlements, raw);
      return hit ? { target: hit.id } : { reason: `你不知道「${raw}」这个聚落` };
    }
    case 'char': {
      const pool = [...view.people, ...view.contacts.map((c) => ({ id: `seat:${c.seat}`, name: c.name }))];
      const seatHit = matchSeat(raw);
      if (seatHit && view.contacts.some((c) => c.seat === seatHit)) return { target: `seat:${seatHit}` };
      const hit = pickByIdOrName(pool, raw);
      return hit ? { target: hit.id } : { reason: `你身边/已知的人里没有「${raw}」` };
    }
    case 'seat': {
      const seat = matchSeat(raw);
      if (!seat) return { reason: `「${raw}」不是席位（可选：${SEAT_IDS.join('/')}）` };
      if (seat === view.seatId) return { reason: '目标不能是你自己' };
      return { target: seat };
    }
    case 'trade_partner': {
      const st = pickByIdOrName(view.settlements, raw);
      if (st) return { target: st.id };
      const m = pickByIdOrName(view.merchants, raw);
      if (m) return { target: m.id };
      const seat = matchSeat(raw);
      if (seat && seat !== view.seatId) return { target: seat };
      return { reason: `交易对象「${raw}」不在你能接触的范围内` };
    }
    case 'island_or_dir': {
      const d = matchDir(raw);
      if (d) return { target: `dir:${d}` };
      const known = view.islands.filter((i) => i.level >= 1).map((i) => ({ id: i.id, name: i.name }));
      const hit = pickByIdOrName(known, raw);
      if (!hit) return { reason: `「${raw}」既不是方向，也不是你听说过的岛` };
      const isl = view.islands.find((i) => i.id === hit.id)!;
      if (isl.here && (isl.isHome || isl.landed)) return { reason: '你本人就在这座岛上，不必远航过去' };
      return { target: hit.id };
    }
    case 'proposal': {
      const hit = view.diplomacy.incoming.find((p) => p.id.toLowerCase() === lc(raw));
      return hit ? { target: hit.id } : { reason: `没有待你回应的提议「${raw}」` };
    }
    case 'treaty': {
      const hit = view.diplomacy.treaties.find((p) => p.id.toLowerCase() === lc(raw));
      return hit ? { target: hit.id } : { reason: `你没有生效中的约定「${raw}」` };
    }
    case 'threat': {
      const hit = pickByIdOrName(view.threats, raw);
      return hit ? { target: hit.id } : { reason: `你不知道「${raw}」这个威胁` };
    }
    case 'expedition': {
      const pool: { id: string; name: string }[] = spec.id === 'expel' ? view.foreignShips : view.expeditions;
      const hit = pickByIdOrName(pool, raw);
      return hit ? { target: hit.id } : { reason: spec.id === 'expel' ? `你岛上没有外来船队「${raw}」` : `你没有在外的船队「${raw}」` };
    }
    case 'tech': {
      const hit = pickByIdOrName(
        Object.values(TECHS).map((x) => ({ id: x.id, name: x.label })),
        raw,
      );
      return hit ? { target: hit.id } : { reason: `没有「${raw}」这项技术` };
    }
    case 'building': {
      const hit = pickByIdOrName(
        Object.values(BUILDINGS).map((x) => ({ id: x.id, name: x.label })),
        raw,
      );
      return hit ? { target: hit.id } : { reason: `没有「${raw}」这种建筑` };
    }
  }
}

function asItems(v: unknown): IntentItem[] {
  if (v == null || v === '') return [];
  if (Array.isArray(v)) return v.filter((x) => x && typeof x === 'object') as IntentItem[];
  if (typeof v === 'object') return [v as IntentItem];
  return [];
}

export function normalizeIntent(raw: unknown, view: SeatView): Validated {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('输出不是 JSON 对象');
  const r = raw as Record<string, unknown>;
  const rejected: Rejection[] = [];
  const actions: NormalizedAction[] = [];
  const perField: Record<IntentField, number> = {
    intent_domestic: 0,
    intent_diplomacy: 0,
    intent_military: 0,
    intent_explore: 0,
    intent_personal: 0,
  };
  for (const field of INTENT_FIELDS) {
    const items = asItems(r[field]);
    items.forEach((item, index) => {
      const actionId = lc(item.action ?? item.type);
      const spec = ACTION_BY_ID[actionId];
      if (!spec) {
        rejected.push({ field, index, action: String(item.action ?? '?'), reason: `未知动作「${item.action ?? ''}」（见规则卡动作表）` });
        return;
      }
      const trueField = spec.field;
      if (perField[trueField] >= FIELD_LIMIT[trueField]) {
        rejected.push({ field, index, action: spec.id, reason: `${FIELD_LABEL[trueField]}栏本回合最多 ${FIELD_LIMIT[trueField]} 条，已超额` });
        return;
      }
      if (spec.adultOnly && view.me.isChild) {
        rejected.push({ field, index, action: spec.id, reason: `你现在的身体只有 ${view.me.age} 岁，还做不了「${spec.label}」` });
        return;
      }
      if (view.me.away && ['travel', 'befriend', 'marry', 'mentor', 'gather', 'build', 'recruit', 'govern'].includes(spec.id)) {
        rejected.push({ field, index, action: spec.id, reason: '你本人正在海上，无法在岛上亲自做这件事' });
        return;
      }
      const params: Record<string, unknown> = {};
      const bag = { ...(typeof item.params === 'object' && item.params ? (item.params as Record<string, unknown>) : {}), ...item };
      let bad: string | null = null;
      for (const p of spec.params) {
        const c = coerce(p, bag[p.key]);
        if (c === null) {
          if (p.required) bad = `缺少参数 ${p.key}（${p.desc}）`;
        } else if (!c.ok) bad = c.reason;
        else params[p.key] = c.value;
        if (bad) break;
      }
      if (bad) {
        rejected.push({ field, index, action: spec.id, reason: bad });
        return;
      }
      const tr = resolveTarget(spec, item, view);
      if (tr.reason) {
        rejected.push({ field, index, action: spec.id, reason: tr.reason });
        return;
      }
      perField[trueField]++;
      actions.push({
        field: trueField,
        index,
        action: spec.id,
        target: tr.target,
        detail: String(item.detail ?? item.description ?? item.reason ?? '').slice(0, 300),
        params,
      });
    });
  }

  const letters: { to: SeatId; body: string }[] = [];
  const rawLetters = Array.isArray(r.secret_letters) ? r.secret_letters : [];
  rawLetters.forEach((l: unknown, index: number) => {
    if (!l || typeof l !== 'object') return;
    const lt = l as { to?: unknown; body?: unknown };
    const to = matchSeat(lt.to);
    const body = String(lt.body ?? '').trim();
    if (!body) return;
    if (letters.length >= LETTER_LIMIT) {
      rejected.push({ field: 'secret_letters', index, action: 'letter', reason: `每回合最多 ${LETTER_LIMIT} 封密信` });
      return;
    }
    if (!to) {
      rejected.push({ field: 'secret_letters', index, action: 'letter', reason: `收信人「${String(lt.to ?? '')}」不是席位` });
      return;
    }
    if (!view.contacts.some((c) => c.seat === to)) {
      rejected.push({ field: 'secret_letters', index, action: 'letter', reason: `你还没有与 ${to} 接触过，信无从送达` });
      return;
    }
    letters.push({ to, body: body.slice(0, 600) });
  });

  const intent: NormalizedIntent = {
    turn: view.turn,
    seat: view.seatId,
    publicName: typeof r.public_name === 'string' && r.public_name.trim() ? r.public_name.trim().slice(0, 24) : undefined,
    actions,
    declaration: typeof r.public_declaration === 'string' ? r.public_declaration.trim().slice(0, 300) : '',
    letters,
    notes: typeof r.notes === 'string' ? r.notes.trim().slice(0, 800) : '',
  };
  return { intent, rejected };
}
