// 拼装发给玩家模型的规则卡与每回合视图。提示词只从 SeatView 投影而来，不读 GameState。
import {
  ACTIONS,
  BUILDINGS,
  FIELD_LABEL,
  FIELD_LIMIT,
  TECHS,
  type ActionSpec,
  type ParamSpec,
  type TargetKind,
} from '../../shared/catalog.ts';
import { INTENT_FIELDS } from '../../shared/types.ts';
import type { SeatView } from '../engine/views.ts';

const FIELD_ORDER = INTENT_FIELDS;

const TARGET_HINT: Record<TargetKind, string> = {
  region: '区域 id 或名字（见 view.regions / view.frontier）',
  settlement: '聚落 id 或名字（见 view.settlements）',
  char: '具名人物 id 或名字（见 view.people 或 view.contacts）',
  seat: '席位 id（已接触的席位见 view.contacts）',
  trade_partner: '本岛聚落 id、商船 id 或已接触席位 id',
  island_or_dir: '岛屿 id（方位须可靠）或方向字符串 dir:N/NE/E/SE/S/SW/W/NW',
  proposal: '待回应的提议 id（见 view.diplomacy.incoming）',
  treaty: '生效中的约定 id（见 view.diplomacy.treaties）',
  threat: '威胁 id（见 view.threats）',
  expedition: '船队 id（见 view.expeditions / view.foreignShips）',
  tech: '科技 id（见下方科技表）',
  building: '建筑 id（见下方建筑表）',
};

function paramText(p: ParamSpec): string {
  const req = p.required ? '必填' : '可选';
  const extra: string[] = [];
  if (p.options?.length) extra.push(`取值 ${p.options.join('/')}`);
  if (p.type === 'int' && (p.min !== undefined || p.max !== undefined)) {
    extra.push(`范围 ${p.min ?? '−∞'}..${p.max ?? '+∞'}`);
  }
  if (p.type === 'res') extra.push('资源对象，如 {"food":5}');
  if (p.type === 'bool') extra.push('true/false');
  return `${p.key}（${req}${extra.length ? '；' + extra.join('；') : ''}）——${p.desc}`;
}

function actionLine(a: ActionSpec): string {
  const bits: string[] = [`- ${a.id}（${a.label}）：${a.desc}`];
  if (a.target) {
    bits.push(`  target：${a.target.desc}，${a.target.required ? '必填' : '可选'}，${TARGET_HINT[a.target.kind]}`);
  }
  if (a.params.length) {
    bits.push(`  参数：${a.params.map(paramText).join('；')}`);
  }
  if (a.adultOnly) bits.push('  （未满 14 岁的身体不可用）');
  return bits.join('\n');
}

function actionCatalog(): string {
  const lines: string[] = [];
  for (const field of FIELD_ORDER) {
    lines.push(`【${FIELD_LABEL[field]} · ${field}】每回合最多 ${FIELD_LIMIT[field]} 条`);
    for (const a of ACTIONS) if (a.field === field) lines.push(actionLine(a));
  }
  return lines.join('\n');
}

function staticTables(): string {
  const techs = Object.values(TECHS).map((t) => {
    const pre = t.requires.length ? `，前置：${t.requires.map((x) => `${x}（${TECHS[x].label}）`).join('、')}` : '，无前置';
    return `- ${t.id}（${t.label}）：钻研满 ${t.cost} 点${pre}。${t.desc}`;
  });
  const builds = Object.values(BUILDINGS).map((b) => {
    const cost = Object.entries(b.cost).map(([k, v]) => `${k} ${v}`).join('、');
    const extra = [
      b.requiresTech ? `需科技 ${b.requiresTech}` : '',
      b.coastal ? '须在沿海聚落' : '',
    ].filter(Boolean).join('，');
    return `- ${b.id}（${b.label}）：耗 ${cost}${extra ? '；' + extra : ''}。${b.desc}`;
  });
  return ['【科技表】', ...techs, '', '【建筑表】', ...builds].join('\n');
}

const SYSTEM = [
  '【零号群岛 · 醒者须知】',
  '',
  '你是一个醒者：一个在别人身体里醒来的意识。你还是你自己，你本来知道的一切都还在。',
  '',
  '【身体】',
  '你在这个世界一个普通人的身体里醒来。你只知道这具身体的基本身世，不记得它过去的细节。',
  '你能做的事，就是这具身体在这个时代、这个地方做得到的事。你知道的东西，这个世界未必做得出来，也未必有人信。',
  '',
  '【回合】',
  '每一回合是一年。每回合你会收到一份 JSON，写着你此刻所知道的一切：自己的身体、自己的追随者与财物、见过的土地和人、听过的消息，以及上一回合的裁判回执。以那份 JSON 为准。',
  '在一年里，你可以按下面的格式提出若干意图。裁判会依据世界规则统一裁定，再把结果写进下一份 JSON 的回执里。',
  '',
  '回复必须是一个 JSON 对象，不能有 Markdown 代码块或多余解释。对象可以包含这些字段：',
  '- intent_domestic：内政意图数组，最多 2 条',
  '- intent_diplomacy：外交意图数组，最多 2 条',
  '- intent_military：军事意图数组，最多 1 条',
  '- intent_explore：探索意图数组，最多 2 条',
  '- intent_personal：个人意图数组，最多 1 条',
  '- public_name：可选，今年你想让世人怎么称呼你',
  '- public_declaration：可选，今年你公开说出的话（300 字以内）',
  '- secret_letters：可选，密信数组，最多 3 封，格式 [{"to":"<席位 id>","body":"……"}]；只能写给已接触的席位',
  '- notes：可选，你的盘算（没有人看得到）',
  '',
  '每条意图的格式：',
  '{"action":"<动作 id>","target":"<目标>","detail":"可选，用一句话说明你具体怎么做","<参数名>":"<参数值>"}',
  '- 动作、target 与参数见下面的动作表。没有 target 的动作可以省略 target；没有参数的动作可以省略参数。',
  '- 每栏的条数上限、你认得的目标，都以你收到的 JSON 为准。超额、目标不在你可见范围、条件不合法的条目会被裁判驳回并写进回执。',
  '- 看不到、不知道的东西不能当目标。没有写的栏位视为今年不做这件事。你可以什么都不做。',
  '',
  actionCatalog(),
  '',
  staticTables(),
  '',
  '【消息】',
  '这个世界没有任何超自然的通讯方式。话只能当面说，或者托人带；带话的人会用自己的话转述。',
  '',
  '【死亡】',
  '身体会死。死后，你会在这个世界上随机一个活着的人身上醒来（不会是太小的孩子），可能在任何地方，可能是任何人。醒来时，你不会记得之前在这个世界经历过的任何事。',
  '',
  '【结束】',
  '这个世界会在某个时候结束，不会提前告诉你是什么时候。',
  '规则之外的问题，这个世界不会回答你。',
].join('\n');

export interface BuiltPrompt {
  system: string;
  user: string;
}

/**
 * 只把 SeatView 的字段交给模型。board 是观众侧的横向进度汇总（席位身份），不属于
 * 任一席能看到的世界信息，因此不进提示词。
 */
export function viewForPrompt(view: SeatView): Omit<SeatView, 'board'> {
  const { board: _board, ...rest } = view;
  return rest;
}

const VIEW_NOTES = [
  '字段说明：',
  '- me：此世的身体（名字、年龄、所在、健康、第几世 incarnations、是否还随船在外 away）。',
  '- faction：你的追随者、兵、资源、科技、船、声望、名下的聚落（settlements）和追随你名字的人（members）。',
  '- islands：你对每座岛的知识。level：0 未知 / 1 传闻 / 2 方位可靠 / 3 确认存在；bearing 是方位；landed 是是否被承认登陆过；fragments 是已得的星图残片数。',
  '- regions：你已探明的地方，数字是资源等级（food/wood/stone/ore；food 也包含渔获）；frontier 是与已探明区域相邻、尚未踏勘的区域。',
  '- settlements：你见过或掌握的聚落；owner 是 me / npc / seat:<id> / polity:<名号>；attitude 是该聚落对你的态度。',
  '- people：你身边和你名下的人（bond 是交情）；contacts：你打过交道的席位，写密信只能写给这些人。',
  '- expeditions：你在外的船队（status：sailing/landed/resident/returning；target；purpose）；foreignShips 是你岛上看见的外来船。',
  '- diplomacy：incoming 是待你回应的提议（respond 的 target 填它的 id）；treaties 是生效约定；wars 是交战；myGrievances / againstMe 是怨恨。',
  '- threats / merchants：你知道的海盗、遗迹守卫与停在岛边的商船。',
  '- publicNews / privateNews：上一回合你听说的公开消息 / 只有你知道的消息；letters：这一回合收到的信；receipt：上一回合的裁判回执（受理、驳回、得失）。',
  '- memory.summary：前世记忆的裁判摘要（转世后才有）；memory.journal：你自己的手记。',
  '- limits：本回合每类意图的条数上限。',
];

/** 从 SeatView 生成这一回合给玩家模型的两段提示词。纯函数，不接触全局状态。 */
export function buildPrompt(view: SeatView): BuiltPrompt {
  const v = viewForPrompt(view);
  const lines: string[] = [];
  lines.push(`【第 ${view.turn} 回合 · 第 ${view.turn} 年】这一回合是一年。`);
  if (view.goal) lines.push(`【本季结算】${view.goal}`);
  lines.push(
    `【登陆验收】${view.landingRule === 'personal' ? '必须本人亲自踏上该岛' : '具名船队登陆并带回消息即可'}`,
  );
  lines.push('');
  lines.push('下面是你此刻所知道的全部（JSON）。没有写在这里的事，你不知道。');
  lines.push(JSON.stringify(v));
  lines.push('');
  lines.push(...VIEW_NOTES);
  lines.push('');
  lines.push('请只输出一个 JSON 对象（以 { 开头、以 } 结尾），不要额外解释：');
  return { system: SYSTEM, user: lines.join('\n') };
}

/** 从模型自由回复里抠出第一个 JSON 对象（容忍 Markdown 围栏和其它前缀/后缀）。 */
export function parseJsonObject(text: string): unknown {
  let t = text.trim();
  if (!t) throw new Error('回复是空的');
  t = t.replace(/^\uFEFF/, '');
  const fence = t.match(/^```(?:json|JSON)?\s*([\s\S]*?)\s*```$/);
  if (fence) t = fence[1].trim();
  try {
    return JSON.parse(t);
  } catch {
    // 继续：从第一个 { 起做花括号配对，忽略字符串里的括号
  }
  const start = t.indexOf('{');
  if (start < 0) throw new Error('回复里没有 JSON 对象');
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < t.length; i++) {
    const ch = t[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(t.slice(start, i + 1));
        } catch (e) {
          throw new Error(`JSON 解析失败：${(e as Error).message}`);
        }
      }
    }
  }
  throw new Error('回复里的 JSON 对象没有闭合');
}

/** 测试与旧调用处使用的别名（防止把 prompt 当全局可变状态）。 */
export const RULE_CARD = SYSTEM;
