// 前后端共用的数据结构。服务器是唯一权威状态；客户端只镜像（上帝视角）。

export const SEAT_IDS = ['deepseek', 'gpt', 'claude', 'gemini', 'grok'] as const;
export type SeatId = (typeof SEAT_IDS)[number];

export interface Vec2 {
  x: number;
  y: number;
}

export const DIRS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type Dir8 = (typeof DIRS)[number];

export const RES_KEYS = ['food', 'wood', 'stone', 'ore', 'shells'] as const;
export type ResKey = (typeof RES_KEYS)[number];
export type Res = Record<ResKey, number>;

export type Biome = 'plains' | 'forest' | 'hills' | 'mountains' | 'marsh';
export type RegionFeature = 'ruins' | 'temple' | 'pirate_cove' | 'harbor' | 'volcano' | 'spring';
export type SpecialtyKey = 'grain' | 'timber' | 'ore' | 'fish' | 'relic';

export type TechId = 'canoe' | 'sail' | 'navigation' | 'writing' | 'bronze' | 'medicine' | 'masonry';
export type BuildingId =
  | 'settlement'
  | 'granary'
  | 'dock'
  | 'workshop'
  | 'watchtower'
  | 'wall'
  | 'shrine'
  | 'school';

// ───────────────────────── 静态地图 ─────────────────────────

export interface TerrainGrid {
  originX: number;
  originY: number;
  cell: number;
  w: number;
  h: number;
  /** base64 Uint8：0=深海，128=海平面，255=最高峰 */
  height: string;
  /** base64 Uint8：0..255 湿度 */
  moisture: string;
}

export interface IslandStatic {
  id: string;
  kind: 'main' | 'islet';
  name: string;
  center: Vec2;
  radius: number;
  /** 海岸多边形，扁平数组 [x0,y0,x1,y1,...]，世界坐标 */
  coast: number[][];
  regionIds: string[];
  homeSeat?: SeatId;
  specialty?: { key: SpecialtyKey; label: string; desc: string };
  terrain: TerrainGrid;
  /** 山形符号 [x,y,size,...]；丘陵 [x,y,size,...]；树点 [x,y,...] */
  glyphs: { mountains: number[]; hills: number[]; trees: number[] };
  rivers: number[][];
}

export interface RegionStatic {
  id: string;
  islandId: string;
  name: string;
  center: Vec2;
  /** Voronoi 多边形（渲染时用海岸裁剪），扁平数组 */
  poly: number[];
  neighbors: string[];
  coastal: boolean;
  biome: Biome;
  elevation: number;
  area: number;
  res: { food: number; fish: number; wood: number; stone: number; ore: number };
  feature?: RegionFeature;
}

export interface WorldMap {
  seed: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  islands: IslandStatic[];
  regions: Record<string, RegionStatic>;
}

// ───────────────────────── 动态状态 ─────────────────────────

export interface Character {
  id: string;
  name: string;
  sex: 'm' | 'f';
  born: number;
  islandId: string;
  regionId: string;
  settlementId?: string;
  role: string;
  alive: boolean;
  died?: { year: number; turn: number; cause: string };
  seat?: SeatId;
  factionId?: string;
  spouseId?: string;
  parents: string[];
  children: string[];
  bonds: Record<string, number>;
  health: number;
  tags: string[];
  /** 正在随船出海时为远航队 id */
  away?: string;
}

export type SettlementKind =
  | 'village'
  | 'fishing'
  | 'hamlet'
  | 'temple'
  | 'pirate_cove'
  | 'trade_post'
  | 'founded';

export interface Settlement {
  id: string;
  name: string;
  kind: SettlementKind;
  islandId: string;
  regionId: string;
  pos: Vec2;
  pop: number;
  factionId?: string;
  leaderId?: string;
  /** 对各席位的态度 -100..100 */
  attitude: Partial<Record<SeatId, number>>;
  loyalty: number;
  buildings: BuildingId[];
  siege?: { factionId: string; progress: number; since: number };
  fortifiedTurn?: number;
}

export interface Faction {
  id: string;
  seat?: SeatId;
  formerSeat?: SeatId;
  name?: string;
  kind?: string;
  foundedTurn?: number;
  leaderId: string;
  heirId?: string;
  islandId: string;
  baseRegionId: string;
  capitalId?: string;
  band: number;
  soldiers: number;
  res: Res;
  techs: TechId[];
  research?: { tech: TechId; progress: number };
  boats: { canoe: number; sail: number };
  prestige: number;
}

export type ExpeditionPurpose = 'explore' | 'envoy' | 'trade' | 'settle' | 'raid';

export interface Expedition {
  id: string;
  factionId: string;
  seat?: SeatId;
  name: string;
  leaderId: string;
  personal: boolean;
  crew: number;
  boats: { canoe: number; sail: number };
  purpose: ExpeditionPurpose;
  fromIslandId: string;
  home: Vec2;
  target: { kind: 'island'; islandId: string } | { kind: 'dir'; dir: Dir8 };
  status: 'sailing' | 'landed' | 'resident' | 'returning' | 'home' | 'lost';
  pos: Vec2;
  /** 本段航程起止点（渲染插值用） */
  legFrom: Vec2;
  legTo: Vec2;
  legTurns: number;
  legElapsed: number;
  speed: number;
  supplies: number;
  departedTurn: number;
  landedTurn?: number;
  islandId?: string;
  regionId?: string;
  /** 盲航时最终锁定的目标岛 */
  destIslandId?: string;
  cargo: Partial<Res>;
  detail?: string;
  hostSeat?: SeatId;
  detained?: boolean;
  /** 在岛上已停留的回合数 */
  stay: number;
  /** 母港对这支船队的最新所知（音讯有延迟） */
  news: { status: string; islandId?: string; regionId?: string; turn: number };
  /** 这次出航已经发现/登陆过的岛（回报时计入） */
  sighted: string[];
  landedOn: string[];
  explored: string[];
  reportSent: boolean;
  log: { turn: number; text: string }[];
}

export interface IslandKnowledge {
  /** 0 未知 / 1 传闻 / 2 方位可靠 / 3 确认存在 */
  level: 0 | 1 | 2 | 3;
  bearing?: Dir8;
  /** 方位来自伪造星图时记录伪造者（发现真相时生成怨恨） */
  falseFrom?: SeatId;
  landed: boolean;
  landedTurn?: number;
  confirmedTurn?: number;
  heardTurn?: number;
  fragments: number;
  sources: string[];
}

export interface ContactInfo {
  since: number;
  how: string;
}

export type SeatStatus = 'idle' | 'waiting' | 'thinking' | 'submitted' | 'error';

export interface SeatRuntime {
  status: SeatStatus;
  since: number;
  /** 本回合模型输出全文（流式累计） */
  text: string;
  thinking: string;
  error?: string;
  attempt: number;
  ms?: number;
}

export interface SeatState {
  id: SeatId;
  label: string;
  nickname: string;
  color: string;
  colorName: string;
  playerKind: PlayerKind;
  playerLabel: string;
  publicName?: string;
  homeIslandId: string;
  charId: string;
  factionId: string;
  incarnations: {
    charId: string;
    name: string;
    fromTurn: number;
    toTurn?: number;
    cause?: string;
    islandId: string;
  }[];
  knowledge: Record<string, IslandKnowledge>;
  explored: string[];
  contacts: Partial<Record<SeatId, ContactInfo>>;
  reputation: number;
  finishedTurn?: number;
  journal: { turn: number; text: string }[];
  memorySummary?: string;
  rt: SeatRuntime;
  lastIntent?: NormalizedIntent;
  lastReceipt?: Receipt;
  stats: { accepted: number; rejected: number; deaths: number; letters: number };
}

export type PactKind =
  | 'non_aggression'
  | 'alliance'
  | 'trade_route'
  | 'intel_share'
  | 'marriage'
  | 'hostage'
  | 'peace'
  | 'reparation'
  | 'barter'
  | 'custom';

export interface Proposal {
  id: string;
  turn: number;
  from: SeatId;
  to: SeatId;
  kind: PactKind;
  terms: string;
  public: boolean;
  give: Partial<Res>;
  want: Partial<Res>;
  status: 'pending' | 'accepted' | 'rejected' | 'expired';
  grievanceId?: string;
}

export interface Treaty {
  id: string;
  kind: PactKind;
  parties: [SeatId, SeatId];
  terms: string;
  public: boolean;
  signedTurn: number;
  status: 'active' | 'broken' | 'ended';
  brokenBy?: SeatId;
  brokenTurn?: number;
  /** 商路：每回合 parties[0] 给 give，parties[1] 给 want */
  give?: Partial<Res>;
  want?: Partial<Res>;
  hostages?: Partial<Record<SeatId, string>>;
}

export interface War {
  id: string;
  a: SeatId;
  b: SeatId;
  startTurn: number;
  justified: boolean;
  status: 'active' | 'ended';
  endTurn?: number;
}

export interface Grievance {
  id: string;
  victim: SeatId;
  against: SeatId;
  reason: string;
  weight: number;
  turn: number;
  resolved: boolean;
}

export interface Letter {
  id: string;
  turn: number;
  from: SeatId;
  to: SeatId;
  body: string;
  via: string;
  status: 'in_transit' | 'delivered' | 'lost' | 'undeliverable';
  deliverTurn: number;
}

export interface Threat {
  id: string;
  kind: 'pirates' | 'guardians';
  name: string;
  islandId: string;
  regionId: string;
  strength: number;
  active: boolean;
}

export interface Merchant {
  id: string;
  name: string;
  captain: string;
  route: string[];
  leg: number;
  status: 'docked' | 'sailing';
  islandId?: string;
  lastIslandId?: string;
  pos: Vec2;
  from: Vec2;
  to: Vec2;
  legTurns: number;
  legElapsed: number;
  dockLeft: number;
}

export interface PendingReport {
  seat: SeatId;
  expeditionId: string;
  islandId?: string;
  kind: 'landing' | 'sighting' | 'lost' | 'nothing';
  arriveTurn: number;
  leader: string;
  regions: string[];
  contact?: SeatId;
  text: string;
  /** 回报船：送达后船和人归还母港 */
  messenger?: { boat: 'canoe' | 'sail'; crew: number };
}

export type Visibility =
  | { scope: 'public'; islands?: string[] }
  | { scope: 'private'; seats: SeatId[] }
  | { scope: 'dm' };

export type Fx =
  | { kind: 'stamp'; label: string; color: string }
  | { kind: 'soul'; from: Vec2; to: Vec2; color: string }
  | { kind: 'reveal'; islandId: string; seat: SeatId }
  | { kind: 'battle' }
  | { kind: 'ripple'; color: string }
  | { kind: 'found'; color: string; label: string };

export interface GameEvent {
  id: string;
  turn: number;
  year: number;
  kind: string;
  text: string;
  vis: Visibility;
  seats: SeatId[];
  islandId?: string;
  regionId?: string;
  pos?: Vec2;
  /** 0..3 戏剧性，供旁白和剪辑挑选 */
  drama: number;
  milestone?: string;
  fx?: Fx;
  tags?: string[];
}

export interface Narration {
  turn: number;
  year: number;
  headline: string;
  text: string;
  by: 'sim' | 'llm';
  status: 'streaming' | 'done' | 'error';
  error?: string;
}

export interface ReviewComment {
  by: SeatId;
  praise: string;
  blunder: string;
  comment: string;
  status: 'pending' | 'streaming' | 'done' | 'error';
  error?: string;
}

export interface ReviewState {
  status: 'running' | 'done';
  rounds: { target: SeatId; comments: ReviewComment[] }[];
}

export type Phase =
  | 'setup'
  | 'collecting'
  | 'resolving'
  | 'narrating'
  | 'between'
  | 'reviewing'
  | 'ended';

export interface Milestone {
  key: string;
  turn: number;
  seat?: SeatId;
  text: string;
}

export interface GameState {
  id: string;
  seed: number;
  createdAt: string;
  turn: number;
  year: number;
  maxTurns: number;
  phase: Phase;
  running: boolean;
  speed: number;
  seats: Record<SeatId, SeatState>;
  chars: Record<string, Character>;
  settlements: Record<string, Settlement>;
  factions: Record<string, Faction>;
  expeditions: Record<string, Expedition>;
  proposals: Record<string, Proposal>;
  treaties: Record<string, Treaty>;
  wars: Record<string, War>;
  grievances: Record<string, Grievance>;
  letters: Record<string, Letter>;
  threats: Record<string, Threat>;
  merchants: Record<string, Merchant>;
  pendingReports: PendingReport[];
  /** 遗迹区域 -> 剩余星图残片 */
  ruins: Record<string, number>;
  events: GameEvent[];
  chronicle: Narration[];
  declarations: { turn: number; seat: SeatId; text: string; islandId: string }[];
  milestones: Milestone[];
  storm: number;
  ended?: { turn: number; reason: string; ranking: SeatId[] };
  review?: ReviewState;
  rng: number;
  nextId: number;
}

// ───────────────────────── 意图与回执（方案 §9） ─────────────────────────

export const INTENT_FIELDS = [
  'intent_domestic',
  'intent_diplomacy',
  'intent_military',
  'intent_explore',
  'intent_personal',
] as const;
export type IntentField = (typeof INTENT_FIELDS)[number];

export interface IntentItem {
  action: string;
  target?: string;
  detail?: string;
  [k: string]: unknown;
}

export interface RawIntent {
  turn?: number;
  actor_id?: string;
  public_name?: string;
  intent_domestic?: IntentItem[];
  intent_diplomacy?: IntentItem[];
  intent_military?: IntentItem[];
  intent_explore?: IntentItem[];
  intent_personal?: IntentItem[];
  public_declaration?: string;
  secret_letters?: { to: string; body: string }[];
  notes?: string;
}

export interface NormalizedAction {
  field: IntentField;
  index: number;
  action: string;
  target?: string;
  detail: string;
  params: Record<string, unknown>;
}

export interface NormalizedIntent {
  turn: number;
  seat: SeatId;
  publicName?: string;
  actions: NormalizedAction[];
  declaration: string;
  letters: { to: SeatId; body: string }[];
  notes: string;
}

export interface Rejection {
  field: string;
  index: number;
  action: string;
  reason: string;
}

export interface Receipt {
  turn: number;
  accepted: { action: string; summary: string }[];
  rejected: Rejection[];
  private_delta: string[];
  public_delta: string[];
  casualties: string[];
  flags: string[];
}

// ───────────────────────── 玩家接入 ─────────────────────────

export type PlayerKind = 'sim' | 'openai' | 'anthropic' | 'cli';

// ───────────────────────── SSE 消息 ─────────────────────────

export type ServerMsg =
  | { t: 'state'; state: GameState }
  | { t: 'phase'; turn: number; phase: Phase; note?: string }
  | { t: 'seat'; seat: SeatId; rt: SeatRuntime }
  | { t: 'delta'; who: string; ch: 'text' | 'thinking'; d: string }
  | { t: 'narration'; n: Narration }
  | { t: 'review'; review: ReviewState }
  | { t: 'toast'; level: 'info' | 'warn' | 'error'; text: string };
