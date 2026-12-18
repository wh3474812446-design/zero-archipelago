// 读取 config/game.config.json（支持 // 注释）。配置错误直接抛错，不用默认值掩盖。
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { SEAT_IDS, type SeatId } from '../shared/types.ts';

export interface ProviderConfig {
  type: 'sim' | 'openai' | 'anthropic' | 'cli';
  /** openai / anthropic */
  baseUrl?: string;
  model?: string;
  apiKeyEnv?: string;
  /** 额外请求体字段（如 reasoning_effort、thinking 等），原样并入 */
  extraBody?: Record<string, unknown>;
  extraHeaders?: Record<string, string>;
  /** openai：是否强制 JSON 输出（response_format） */
  jsonMode?: boolean;
  /** cli */
  command?: string;
  args?: string[];
  promptVia?: 'stdin' | 'arg';
  outputFormat?: 'text' | 'claude-stream-json' | 'codex-json';
  /** 显示名（不填用 model） */
  label?: string;
}

export interface GameConfig {
  seed: number;
  maxTurns: number;
  islandNames: string[];
  heroNames: Partial<Record<SeatId, string>>;
  revealGoal: boolean;
  landingRule: 'named-party' | 'personal';
  reincarnation: { inFaction: number; sameIsland: number; otherIsland: number };
  pacing: { speed: number; simTypingCps: number; minThinkMs: number; betweenTurnsMs: number };
  llm: { timeoutMs: number; maxRetries: number; temperature: number; maxTokens: number };
  seats: Record<SeatId, { player: string }>;
  narrator: { player: string };
  review: { enabled: boolean; targets: 'all' | SeatId[] };
  providers: Record<string, ProviderConfig>;
  port: number;
}

export const CONFIG_PATH = resolve(process.cwd(), 'config/game.config.json');

export function stripJsonComments(text: string): string {
  let out = '';
  let inStr = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      out += c;
      if (c === '\\') {
        out += text[++i] ?? '';
      } else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      out += c;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      out += '\n';
    } else if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
    } else out += c;
  }
  // 允许尾逗号
  return out.replace(/,(\s*[}\]])/g, '$1');
}

export function loadConfig(path = CONFIG_PATH): GameConfig {
  if (!existsSync(path)) throw new Error(`找不到配置文件：${path}`);
  let raw: unknown;
  try {
    raw = JSON.parse(stripJsonComments(readFileSync(path, 'utf8')));
  } catch (e) {
    throw new Error(`配置文件不是合法 JSON：${path}\n${(e as Error).message}`);
  }
  return validateConfig(raw);
}

export function validateConfig(raw: unknown): GameConfig {
  const c = raw as GameConfig;
  const fail = (m: string): never => {
    throw new Error(`配置错误：${m}`);
  };
  if (typeof c !== 'object' || !c) fail('顶层必须是对象');
  if (!Number.isInteger(c.seed)) fail('seed 必须是整数');
  if (!Number.isInteger(c.maxTurns) || c.maxTurns < 1) fail('maxTurns 必须是正整数');
  if (!c.providers || typeof c.providers !== 'object') fail('缺少 providers');
  for (const [k, p] of Object.entries(c.providers)) {
    if (!['sim', 'openai', 'anthropic', 'cli'].includes(p.type)) fail(`providers.${k}.type 只能是 sim/openai/anthropic/cli`);
    if ((p.type === 'openai' || p.type === 'anthropic') && (!p.baseUrl || !p.model || !p.apiKeyEnv))
      fail(`providers.${k} 需要 baseUrl、model、apiKeyEnv`);
    if (p.type === 'cli' && !p.command) fail(`providers.${k} 需要 command`);
  }
  for (const s of SEAT_IDS) {
    const seat = c.seats?.[s];
    if (!seat?.player) fail(`seats.${s}.player 未配置`);
    if (!c.providers[seat.player]) fail(`seats.${s}.player = "${seat.player}" 在 providers 里不存在`);
  }
  if (!c.narrator?.player || !c.providers[c.narrator.player]) fail('narrator.player 未配置或不存在');
  const w = c.reincarnation;
  if (!w || [w.inFaction, w.sameIsland, w.otherIsland].some((x) => typeof x !== 'number' || x < 0))
    fail('reincarnation 三个权重必须是非负数');
  c.islandNames ??= [];
  c.heroNames ??= {};
  c.revealGoal ??= true;
  c.landingRule ??= 'named-party';
  c.review ??= { enabled: true, targets: 'all' };
  c.port ??= 5280;
  if (!c.pacing) fail('缺少 pacing');
  if (!c.llm) fail('缺少 llm');
  return c;
}
