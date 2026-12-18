// 动作目录、科技、建筑、显示用中文标签。规则卡、意图校验、模拟玩家都以此为唯一来源。
import type {
  Biome,
  BuildingId,
  Dir8,
  ExpeditionPurpose,
  IntentField,
  PactKind,
  RegionFeature,
  ResKey,
  SeatId,
  SettlementKind,
  SpecialtyKey,
  TechId,
} from './types.ts';

// ───────────────────────── 席位外观（观众侧） ─────────────────────────

export interface SeatMeta {
  id: SeatId;
  label: string;
  nickname: string;
  color: string;
  colorName: string;
}

export const SEAT_META: Record<SeatId, SeatMeta> = {
  deepseek: { id: 'deepseek', label: 'DeepSeek', nickname: '大肥鱼', color: '#2a64ad', colorName: '石青' },
  gpt: { id: 'gpt', label: 'GPT', nickname: '龙娘', color: '#1f8a5f', colorName: '石绿' },
  claude: { id: 'claude', label: 'Claude', nickname: '小克', color: '#d0562c', colorName: '朱砂' },
  gemini: { id: 'gemini', label: 'Gemini', nickname: '哈基米', color: '#7a4fc2', colorName: '青莲' },
  grok: { id: 'grok', label: 'Grok', nickname: 'Grok 大小姐', color: '#c2386a', colorName: '胭脂' },
};

// ───────────────────────── 标签 ─────────────────────────

export const RES_LABEL: Record<ResKey, string> = {
  food: '粮',
  wood: '木',
  stone: '石',
  ore: '矿',
  shells: '贝',
};

export const BIOME_LABEL: Record<Biome, string> = {
  plains: '平原',
  forest: '林地',
  hills: '丘陵',
  mountains: '山地',
  marsh: '沼泽',
};

export const FEATURE_LABEL: Record<RegionFeature, string> = {
  ruins: '遗迹',
  temple: '神殿',
  pirate_cove: '海盗湾',
  harbor: '良港',
  volcano: '火山',
  spring: '温泉',
};

export const SETTLEMENT_LABEL: Record<SettlementKind, string> = {
  village: '农村',
  fishing: '渔村',
  hamlet: '猎户寨',
  temple: '神殿',
  pirate_cove: '海盗窝',
  trade_post: '商埠',
  founded: '新聚落',
};

export const PURPOSE_LABEL: Record<ExpeditionPurpose, string> = {
  explore: '探索',
  envoy: '出使',
  trade: '通商',
  settle: '拓殖',
  raid: '劫掠',
};

export const PACT_LABEL: Record<PactKind, string> = {
  non_aggression: '互不侵犯',
  alliance: '防御同盟',
  trade_route: '商路',
  intel_share: '情报共享',
  marriage: '联姻',
  hostage: '人质交换',
  peace: '议和',
  reparation: '索偿',
  barter: '一次性交易',
  custom: '自定约定',
};

export const DIR_LABEL: Record<Dir8, string> = {
  N: '北',
  NE: '东北',
  E: '东',
  SE: '东南',
  S: '南',
  SW: '西南',
  W: '西',
  NW: '西北',
};

/** 通商船队从各岛换回的特产 */
export const SPECIALTY_GOODS: Record<SpecialtyKey, ResKey> = {
  grain: 'food',
  timber: 'wood',
  ore: 'ore',
  fish: 'food',
  relic: 'shells',
};

export const KNOWLEDGE_LABEL = ['未知', '传闻', '方位可靠', '确认存在'] as const;

// ───────────────────────── 科技 ─────────────────────────

export interface TechSpec {
  id: TechId;
  label: string;
  cost: number;
  requires: TechId[];
  desc: string;
}

export const TECHS: Record<TechId, TechSpec> = {
  canoe: { id: 'canoe', label: '独木舟', cost: 6, requires: [], desc: '可造独木舟；近海可行，远海风险极高' },
  sail: { id: 'sail', label: '帆船', cost: 12, requires: ['canoe'], desc: '可造帆船（另需船坞），能横渡远海' },
  navigation: {
    id: 'navigation',
    label: '观星导航',
    cost: 14,
    requires: ['sail'],
    desc: '远航更快更稳；按可靠方位直航不迷途；观天更易得线索',
  },
  writing: { id: 'writing', label: '文字', cost: 10, requires: [], desc: '钻研更快；可建学塾；密信不易失落' },
  bronze: { id: 'bronze', label: '青铜', cost: 14, requires: [], desc: '兵力×1.5（练兵另耗矿）' },
  medicine: { id: 'medicine', label: '草药医术', cost: 8, requires: [], desc: '病死、老死概率降低三成' },
  masonry: { id: 'masonry', label: '石作', cost: 8, requires: [], desc: '可建寨墙；建筑省木' },
};

// ───────────────────────── 建筑 ─────────────────────────

export interface BuildingSpec {
  id: BuildingId;
  label: string;
  cost: Partial<Record<ResKey, number>>;
  requiresTech?: TechId;
  coastal?: boolean;
  desc: string;
}

export const BUILDINGS: Record<BuildingId, BuildingSpec> = {
  settlement: {
    id: 'settlement',
    label: '新聚落',
    cost: { wood: 10, food: 6 },
    desc: '在无人居住的已探明区域建新聚落（需追随者≥8，分出一半人定居）',
  },
  granary: { id: 'granary', label: '粮仓', cost: { wood: 8, stone: 4 }, desc: '存粮几乎不腐，聚落产粮+15%' },
  dock: { id: 'dock', label: '船坞', cost: { wood: 12 }, coastal: true, desc: '造帆船必需；须在沿海聚落' },
  workshop: { id: 'workshop', label: '工坊', cost: { wood: 8, stone: 6 }, desc: '每次钻研+2；劳作+15%' },
  watchtower: { id: 'watchtower', label: '瞭望台', cost: { wood: 6, stone: 4 }, desc: '观天望海更易得线索；防御+10%' },
  wall: { id: 'wall', label: '寨墙', cost: { stone: 16 }, requiresTech: 'masonry', desc: '防御+60%' },
  shrine: { id: 'shrine', label: '祭坛', cost: { stone: 6, shells: 4 }, desc: '每年声望+1；岛上聚落态度缓升' },
  school: { id: 'school', label: '学塾', cost: { wood: 6, stone: 4 }, requiresTech: 'writing', desc: '每次钻研+2；每年声望+1' },
};

// ───────────────────────── 动作目录 ─────────────────────────

export type TargetKind =
  | 'region'
  | 'settlement'
  | 'char'
  | 'seat'
  | 'trade_partner'
  | 'island_or_dir'
  | 'proposal'
  | 'treaty'
  | 'threat'
  | 'expedition'
  | 'tech'
  | 'building';

export interface ParamSpec {
  key: string;
  type: 'string' | 'int' | 'bool' | 'enum' | 'res';
  required?: boolean;
  options?: readonly string[];
  min?: number;
  max?: number;
  desc: string;
}

export interface ActionSpec {
  id: string;
  field: IntentField;
  label: string;
  desc: string;
  target?: { kind: TargetKind; required: boolean; desc: string };
  params: ParamSpec[];
  /** 投胎为孩童（<14 岁）时不可用 */
  adultOnly?: boolean;
}

export const FIELD_LABEL: Record<IntentField, string> = {
  intent_domestic: '内政',
  intent_diplomacy: '外交',
  intent_military: '军事',
  intent_explore: '探索',
  intent_personal: '个人',
};

/** 每类每回合最多几条意图 */
export const FIELD_LIMIT: Record<IntentField, number> = {
  intent_domestic: 2,
  intent_diplomacy: 2,
  intent_military: 1,
  intent_explore: 2,
  intent_personal: 1,
};

export const LETTER_LIMIT = 3;

const RESOURCE_OPTS = ['food', 'wood', 'stone', 'ore'] as const;
const PACT_OPTS = [
  'non_aggression',
  'alliance',
  'trade_route',
  'intel_share',
  'marriage',
  'hostage',
  'peace',
  'reparation',
  'custom',
] as const;

export const ACTIONS: ActionSpec[] = [
  // ── 个人 ──
  {
    id: 'travel',
    field: 'intent_personal',
    label: '迁移',
    desc: '本人迁往本岛另一个已探明区域。',
    target: { kind: 'region', required: true, desc: '本岛已探明区域' },
    params: [],
  },
  {
    id: 'befriend',
    field: 'intent_personal',
    label: '结交',
    desc: '与同区域的具名人物结交；交情≥40 时对方会追随你（加入你的势力）。',
    target: { kind: 'char', required: true, desc: '同区域的具名人物' },
    params: [],
  },
  {
    id: 'marry',
    field: 'intent_personal',
    label: '婚配',
    desc: '与同区域、未婚成年、交情≥30 的具名人物成婚；之后每年可能得子女。',
    target: { kind: 'char', required: true, desc: '具名人物' },
    params: [],
    adultOnly: true,
  },
  {
    id: 'mentor',
    field: 'intent_personal',
    label: '收徒/收养',
    desc: '收同区域未满 25 岁的具名人物为徒或养子女，对方加入你的势力。',
    target: { kind: 'char', required: true, desc: '具名人物' },
    params: [],
    adultOnly: true,
  },
  {
    id: 'designate_heir',
    field: 'intent_personal',
    label: '立嗣',
    desc: '指定你势力中的具名人物为继承人（你死后若意识没有投回本势力，由其接掌）。',
    target: { kind: 'char', required: true, desc: '你势力中的具名人物' },
    params: [],
  },
  {
    id: 'rest',
    field: 'intent_personal',
    label: '休养',
    desc: '休养身体，健康+25。',
    params: [],
  },
  // ── 内政 ──
  {
    id: 'gather',
    field: 'intent_domestic',
    label: '劳作',
    desc: '带追随者在某区域采集一种资源（沿海区域采粮会按渔获计）。产量≈3+追随者×0.5×资源等级/3。',
    target: { kind: 'region', required: true, desc: '本岛已探明、不归他人控制的区域' },
    params: [{ key: 'resource', type: 'enum', required: true, options: RESOURCE_OPTS, desc: '采什么' }],
  },
  {
    id: 'build',
    field: 'intent_domestic',
    label: '建造',
    desc: '在你控制的聚落修建设施；或在无人的已探明区域建新聚落（target=settlement，region 填区域）。',
    target: { kind: 'building', required: true, desc: '建筑 id' },
    params: [
      { key: 'settlement', type: 'string', desc: '在哪个你控制的聚落建（默认都城）' },
      { key: 'region', type: 'string', desc: '仅新建聚落时：选哪个区域' },
    ],
    adultOnly: true,
  },
  {
    id: 'recruit',
    field: 'intent_domestic',
    label: '招揽',
    desc: '从本岛某聚落招揽人手成为追随者（对方态度≥0）。人数随声望、态度增加；每 2 人耗粮 1。',
    target: { kind: 'settlement', required: true, desc: '本岛已知聚落' },
    params: [],
  },
  {
    id: 'research',
    field: 'intent_domestic',
    label: '钻研',
    desc: '钻研一项技术，进度累积，满额即掌握。每次进度≈4（工坊、学塾、文字、人口加成）。',
    target: { kind: 'tech', required: true, desc: '科技 id' },
    params: [],
  },
  {
    id: 'govern',
    field: 'intent_domestic',
    label: '施政',
    desc: '施政安民：所选聚落忠诚与对你的态度上升，声望+1。耗粮 4（粮不足则耗贝 2）。',
    target: { kind: 'settlement', required: true, desc: '你控制或你居住的聚落' },
    params: [],
  },
  {
    id: 'found_polity',
    field: 'intent_domestic',
    label: '立号建制',
    desc: '以你为首立下名号（部落/城邦/国……由你定）。要求：控制≥1 个聚落且总人口≥25。可再用来更名或升格。',
    params: [
      { key: 'name', type: 'string', required: true, desc: '名号' },
      { key: 'kind', type: 'string', desc: '体制：部落/城邦/王国/联盟……' },
    ],
    adultOnly: true,
  },
  // ── 外交 ──
  {
    id: 'negotiate',
    field: 'intent_diplomacy',
    label: '交涉',
    desc: '与 NPC 聚落交涉。gift 赠礼（填 give）；persuade 游说；annex 请其归附（态度≥55 才可能成）；demand 武力威逼。',
    target: { kind: 'settlement', required: true, desc: '已知的 NPC 聚落' },
    params: [
      { key: 'mode', type: 'enum', required: true, options: ['gift', 'persuade', 'annex', 'demand'], desc: '方式' },
      { key: 'give', type: 'res', desc: '赠礼，如 {"food":6,"shells":2}' },
    ],
  },
  {
    id: 'trade',
    field: 'intent_diplomacy',
    label: '交易',
    desc: '以物易物：对象可以是本岛聚落、靠在你岛上的商船（可买星图 buy_map=true，贝 12）、或已接触的席位（变成提议，下回合对方回应）。',
    target: { kind: 'trade_partner', required: true, desc: '聚落 id / 商船 id / 席位 id' },
    params: [
      { key: 'give', type: 'res', desc: '给出' },
      { key: 'want', type: 'res', desc: '换取' },
      { key: 'buy_map', type: 'bool', desc: '向商船买一份星图' },
    ],
  },
  {
    id: 'propose',
    field: 'intent_diplomacy',
    label: '提议约定',
    desc: '向已接触的席位提出约定，对方下回合回应；双方同一回合互提同类约定则当场成立。trade_route 为每回合按 give/want 互换。',
    target: { kind: 'seat', required: true, desc: '已接触的席位 id' },
    params: [
      { key: 'kind', type: 'enum', required: true, options: PACT_OPTS, desc: '约定种类' },
      { key: 'terms', type: 'string', desc: '条款文字' },
      { key: 'public', type: 'bool', desc: '是否公开（默认公开）' },
      { key: 'give', type: 'res', desc: '你方给出' },
      { key: 'want', type: 'res', desc: '你方换取' },
    ],
  },
  {
    id: 'respond',
    field: 'intent_diplomacy',
    label: '回应提议',
    desc: '接受或拒绝别人给你的提议。',
    target: { kind: 'proposal', required: true, desc: '提议 id' },
    params: [{ key: 'accept', type: 'bool', required: true, desc: '是否接受' }],
  },
  {
    id: 'break_treaty',
    field: 'intent_diplomacy',
    label: '毁约',
    desc: '撕毁一项约定：对方获得怨恨（索偿理由），你的信誉-15。',
    target: { kind: 'treaty', required: true, desc: '约定 id' },
    params: [],
  },
  {
    id: 'demand',
    field: 'intent_diplomacy',
    label: '声讨索偿',
    desc: '就对方给你造成的怨恨公开索偿；对方拒绝则你获得正当开战理由。',
    target: { kind: 'seat', required: true, desc: '席位 id' },
    params: [
      { key: 'want', type: 'res', desc: '索要的赔偿' },
      { key: 'terms', type: 'string', desc: '声讨文字' },
    ],
  },
  {
    id: 'share_map',
    field: 'intent_diplomacy',
    label: '赠送星图',
    desc: '把你确认过的岛屿方位告诉已接触的席位；falsify=true 则给出假方位（被识破会结怨）。',
    target: { kind: 'seat', required: true, desc: '席位 id' },
    params: [
      { key: 'islands', type: 'string', required: true, desc: '岛屿 id，多个用逗号分隔' },
      { key: 'falsify', type: 'bool', desc: '是否造假' },
    ],
  },
  {
    id: 'expel',
    field: 'intent_diplomacy',
    label: '驱逐/扣留',
    desc: '驱逐或扣留停在你所在岛上的外来船队或使节。扣留会让对方结怨。',
    target: { kind: 'expedition', required: true, desc: '船队 id' },
    params: [{ key: 'mode', type: 'enum', required: true, options: ['expel', 'detain'], desc: '驱逐或扣留' }],
  },
  // ── 军事 ──
  {
    id: 'train',
    field: 'intent_military',
    label: '练兵',
    desc: '把追随者训练成兵（最多追随者一半）。每人耗粮 1；掌握青铜后每人另耗矿 0.5。',
    params: [{ key: 'count', type: 'int', required: true, min: 1, max: 200, desc: '人数' }],
    adultOnly: true,
  },
  {
    id: 'fortify',
    field: 'intent_military',
    label: '布防',
    desc: '本回合加强你控制的某聚落防御（×1.3）。',
    target: { kind: 'settlement', required: true, desc: '你控制的聚落' },
    params: [],
  },
  {
    id: 'raid',
    field: 'intent_military',
    label: '劫掠',
    desc: '对某聚落有限劫掠：抢物不占领。目标须在你势力所在岛，或你有船队停在该岛。',
    target: { kind: 'settlement', required: true, desc: '聚落 id' },
    params: [{ key: 'personal', type: 'bool', desc: '是否亲自带队（有阵亡风险）' }],
    adultOnly: true,
  },
  {
    id: 'attack',
    field: 'intent_military',
    label: '攻伐',
    desc: '围攻某聚落，围攻进度满 100 即攻占（通常需多回合，双方都有伤亡）。对席位势力动手而未宣战＝不义之战。',
    target: { kind: 'settlement', required: true, desc: '聚落 id' },
    params: [{ key: 'personal', type: 'bool', desc: '是否亲征（有阵亡风险）' }],
    adultOnly: true,
  },
  {
    id: 'declare_war',
    field: 'intent_military',
    label: '宣战',
    desc: '公开宣战。你对其怨恨合计≥25 才算师出有名，否则信誉-20 且对方结怨。',
    target: { kind: 'seat', required: true, desc: '席位 id' },
    params: [],
    adultOnly: true,
  },
  {
    id: 'spy',
    field: 'intent_military',
    label: '刺探',
    desc: '派密探刺探对方势力实情。须与对方同岛，或你有船队/使节在对方岛上。败露会结怨。',
    target: { kind: 'seat', required: true, desc: '席位 id' },
    params: [],
  },
  {
    id: 'assassinate',
    field: 'intent_military',
    label: '行刺',
    desc: '刺杀某人（须在其岛上有人）。成功率低；败露则信誉大降、对方结深怨。',
    target: { kind: 'char', required: true, desc: '人物 id' },
    params: [],
    adultOnly: true,
  },
  {
    id: 'incite',
    field: 'intent_military',
    label: '煽动',
    desc: '煽动他方控制的聚落离心（忠诚-20，过低会叛离）。须有人在该岛。',
    target: { kind: 'settlement', required: true, desc: '他方控制的聚落' },
    params: [],
  },
  {
    id: 'suppress',
    field: 'intent_military',
    label: '清剿',
    desc: '清剿海盗或遗迹守卫。多个席位同一回合清剿同一目标时合兵计算，战利品均分。',
    target: { kind: 'threat', required: true, desc: '威胁 id' },
    params: [{ key: 'personal', type: 'bool', desc: '是否亲自带队' }],
    adultOnly: true,
  },
  // ── 探索 ──
  {
    id: 'scout',
    field: 'intent_explore',
    label: '踏勘',
    desc: '踏勘与已探明区域相邻的未知区域（填 auto 由裁判就近选），揭示地貌、聚落、遗迹。',
    target: { kind: 'region', required: true, desc: '区域 id 或 auto' },
    params: [],
  },
  {
    id: 'observe',
    field: 'intent_explore',
    label: '观天望海',
    desc: '观察海鸟、漂流物、烟柱与星象，寻找海外陆地的线索（有瞭望台、观星导航更易）。',
    params: [],
  },
  {
    id: 'excavate',
    field: 'intent_explore',
    label: '发掘',
    desc: '发掘遗迹，可能得到指向某座岛的星图残片；同一座岛凑齐 2 片即确认其存在。有守卫时先清剿或冒险。',
    target: { kind: 'region', required: true, desc: '有遗迹的区域（外岛须有你的船队在场）' },
    params: [],
  },
  {
    id: 'build_boat',
    field: 'intent_explore',
    label: '造船',
    desc: '独木舟：木 4，载 6 人；帆船：木 12，载 15 人，需帆船技术与船坞。',
    params: [
      { key: 'kind', type: 'enum', required: true, options: ['canoe', 'sail'], desc: '船型' },
      { key: 'count', type: 'int', required: true, min: 1, max: 10, desc: '数量' },
    ],
  },
  {
    id: 'voyage',
    field: 'intent_explore',
    label: '远航',
    desc: '派具名船队出海。target 填岛屿 id（须方位可靠）或方向 dir:N/NE/E/SE/S/SW/W/NW。≥2 条船时登陆后会派一条船先回报。leader=self 为本人出海（登陆即算本人登陆，但可能死在海上）。',
    target: { kind: 'island_or_dir', required: true, desc: '岛屿 id 或 dir:方向' },
    params: [
      { key: 'leader', type: 'string', required: true, desc: '领队：你势力中的人物 id/名字，新名字会从追随者中提拔，或 self' },
      { key: 'crew', type: 'int', required: true, min: 2, max: 300, desc: '船员人数（来自追随者）' },
      { key: 'canoe', type: 'int', min: 0, max: 20, desc: '独木舟数' },
      { key: 'sail', type: 'int', min: 0, max: 20, desc: '帆船数' },
      {
        key: 'purpose',
        type: 'enum',
        required: true,
        options: ['explore', 'envoy', 'trade', 'settle', 'raid'],
        desc: '目的：探索/出使/通商/拓殖/劫掠',
      },
      { key: 'supplies', type: 'int', min: 0, max: 2000, desc: '携带口粮（默认 船员×3）' },
    ],
  },
  {
    id: 'recall',
    field: 'intent_explore',
    label: '召回',
    desc: '召回在外的船队或使节。',
    target: { kind: 'expedition', required: true, desc: '你的船队 id' },
    params: [],
  },
];

export const ACTION_BY_ID: Record<string, ActionSpec> = Object.fromEntries(ACTIONS.map((a) => [a.id, a]));

export function actionLabel(id: string): string {
  return ACTION_BY_ID[id]?.label ?? id;
}

export function resText(r: Partial<Record<ResKey, number>>): string {
  const parts: string[] = [];
  for (const k of Object.keys(r) as ResKey[]) {
    const v = r[k];
    if (v) parts.push(`${RES_LABEL[k] ?? k}${Math.round(v)}`);
  }
  return parts.join(' ') || '无';
}
