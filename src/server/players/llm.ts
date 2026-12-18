// OpenAI 兼容 / Anthropic 两种 HTTP 适配器。无状态：每次调用都由引擎重新组装提示词。
import type { ProviderConfig } from '../config.ts';

export type DeltaFn = (ch: 'text' | 'thinking', d: string) => void;

export interface ModelReply {
  text: string;
  thinking: string;
}

export interface LlmCallOptions {
  system: string;
  prompt: string;
  timeoutMs: number;
  temperature: number;
  maxTokens: number;
  signal?: AbortSignal;
  onDelta?: DeltaFn;
}

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));

function joinUrl(base: string, suffix: string): string {
  return `${base.replace(/\/+$/, '')}/${suffix.replace(/^\/+/, '')}`;
}

function contentText(c: unknown): string {
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) {
    return c
      .map((b) => {
        if (typeof b === 'string') return b;
        if (b && typeof b === 'object' && 'text' in b) return String((b as { text?: unknown }).text ?? '');
        return '';
      })
      .join('');
  }
  if (c && typeof c === 'object' && 'text' in c) return String((c as { text?: unknown }).text ?? '');
  return '';
}

/**
 * 发一次 JSON 请求并读完全文，超时由这里的 AbortController 保证。
 * 外部 signal 用来在「新开一局」时打断正在进行的调用。
 */
async function postJson(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  timeoutMs: number,
  outer?: AbortSignal,
): Promise<unknown> {
  const ctl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctl.abort();
  }, Math.max(1, timeoutMs));
  const onAbort = () => ctl.abort();
  if (outer) {
    if (outer.aborted) ctl.abort();
    else outer.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctl.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`HTTP ${res.status}：${text.slice(0, 800)}`);
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new Error(`模型接口返回的不是 JSON：${text.slice(0, 300)}`);
    }
  } catch (e) {
    if (timedOut) throw new Error(`模型调用超时（${timeoutMs}ms）`);
    if (outer?.aborted && !timedOut) throw new Error('模型调用已被取消');
    throw new Error(`模型调用失败：${errText(e)}`);
  } finally {
    clearTimeout(timer);
    if (outer) outer.removeEventListener('abort', onAbort);
  }
}

function apiKey(provider: ProviderConfig): string {
  const name = provider.apiKeyEnv;
  if (!name) throw new Error('provider 没有配置 apiKeyEnv');
  const key = process.env[name];
  if (!key) throw new Error(`缺少环境变量 ${name}，无法调用 ${provider.label ?? provider.model ?? '模型'}`);
  return key;
}

export async function callOpenAI(provider: ProviderConfig, o: LlmCallOptions): Promise<ModelReply> {
  if (!provider.baseUrl || !provider.model) throw new Error('OpenAI 兼容 provider 缺少 baseUrl 或 model');
  const url = joinUrl(provider.baseUrl, 'chat/completions');
  const body: Record<string, unknown> = {
    model: provider.model,
    messages: [
      { role: 'system', content: o.system },
      { role: 'user', content: o.prompt },
    ],
    temperature: o.temperature,
    max_tokens: o.maxTokens,
    ...(provider.extraBody ?? {}),
  };
  if (provider.jsonMode) body.response_format = { type: 'json_object' };
  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey(provider)}`,
    ...(provider.extraHeaders ?? {}),
  };
  const data = (await postJson(url, headers, body, o.timeoutMs, o.signal)) as {
    error?: { message?: string };
    choices?: { message?: { content?: unknown; reasoning_content?: unknown; reasoning?: unknown } }[];
  };
  if (data.error) throw new Error(`模型接口报错：${data.error.message ?? JSON.stringify(data.error).slice(0, 300)}`);
  const msg = data.choices?.[0]?.message;
  if (!msg) throw new Error('模型接口没有返回 choices[0].message');
  const text = contentText(msg.content).trim();
  const thinking = String(msg.reasoning_content ?? msg.reasoning ?? '').trim();
  if (!text) throw new Error('模型没有返回正文');
  if (thinking && o.onDelta) o.onDelta('thinking', thinking);
  if (o.onDelta) o.onDelta('text', text);
  return { text, thinking };
}

export async function callAnthropic(provider: ProviderConfig, o: LlmCallOptions): Promise<ModelReply> {
  if (!provider.baseUrl || !provider.model) throw new Error('Anthropic provider 缺少 baseUrl 或 model');
  const base = provider.baseUrl.replace(/\/+$/, '');
  const url = /\/v1$/.test(base) ? `${base}/messages` : `${base}/v1/messages`;
  const body: Record<string, unknown> = {
    model: provider.model,
    max_tokens: o.maxTokens,
    temperature: o.temperature,
    system: o.system,
    messages: [{ role: 'user', content: o.prompt }],
    ...(provider.extraBody ?? {}),
  };
  const headers: Record<string, string> = {
    'x-api-key': apiKey(provider),
    'anthropic-version': '2023-06-01',
    ...(provider.extraHeaders ?? {}),
  };
  const data = (await postJson(url, headers, body, o.timeoutMs, o.signal)) as {
    error?: { message?: string };
    content?: { type?: string; text?: string; thinking?: string }[];
  };
  if (data.error) throw new Error(`模型接口报错：${data.error.message ?? JSON.stringify(data.error).slice(0, 300)}`);
  if (!Array.isArray(data.content)) throw new Error('Anthropic 接口没有返回 content 数组');
  const text = data.content
    .filter((b) => b?.type === 'text')
    .map((b) => b.text ?? '')
    .join('\n')
    .trim();
  const thinking = data.content
    .filter((b) => b?.type === 'thinking')
    .map((b) => b.thinking ?? '')
    .join('\n')
    .trim();
  if (!text) throw new Error('模型没有返回正文');
  if (thinking && o.onDelta) o.onDelta('thinking', thinking);
  if (o.onDelta) o.onDelta('text', text);
  return { text, thinking };
}
