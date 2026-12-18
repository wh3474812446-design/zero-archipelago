// 本机订阅 CLI 适配器：Claude Code（claude-stream-json）与 Codex（codex-json）。
// 只负责一次无状态调用；超时、并发和重试由上层引擎控制。
import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { ProviderConfig } from '../config.ts';
import type { LlmCallOptions, ModelReply } from './llm.ts';

function expandHome(p: string): string {
  if (p === '~') return homedir();
  if (p.startsWith('~/')) return join(homedir(), p.slice(2));
  return p;
}

type Json = Record<string, unknown>;

function linesOf(stdout: string): Json[] {
  const out: Json[] = [];
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('{')) continue;
    try {
      const v = JSON.parse(line) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) out.push(v as Json);
    } catch {
      // CLI 偶尔混入非 JSON 日志行，忽略这一行
    }
  }
  return out;
}

function textFromContent(content: unknown): { text: string; thinking: string } {
  let text = '';
  let thinking = '';
  if (!Array.isArray(content)) return { text, thinking };
  for (const block of content) {
    if (!block || typeof block !== 'object') continue;
    const b = block as Json;
    if (b.type === 'text' && typeof b.text === 'string') text += b.text;
    if (b.type === 'thinking' && typeof b.thinking === 'string') thinking += b.thinking;
  }
  return { text, thinking };
}

/** claude -p --output-format stream-json --include-partial-messages 的解析 */
function parseClaudeStream(stdout: string): ModelReply {
  const events = linesOf(stdout);
  let streamedText = '';
  let streamedThinking = '';
  let assistantText = '';
  let assistantThinking = '';
  let resultText = '';
  let lastError = '';
  for (const e of events) {
    if (e.type === 'stream_event') {
      const ev = e.event as Json | undefined;
      if (ev?.type === 'content_block_delta' && ev.delta && typeof ev.delta === 'object') {
        const d = ev.delta as Json;
        if (d.type === 'text_delta' && typeof d.text === 'string') streamedText += d.text;
        if (d.type === 'thinking_delta' && typeof d.thinking === 'string') streamedThinking += d.thinking;
      }
    } else if (e.type === 'assistant' && e.message && typeof e.message === 'object') {
      const bits = textFromContent((e.message as Json).content);
      // 每一条 assistant 是一条完整快照，不是增量；保留最后一条
      if (bits.text) assistantText = bits.text;
      if (bits.thinking) assistantThinking = bits.thinking;
    } else if (e.type === 'result') {
      if (typeof e.result === 'string') resultText = e.result;
      if (e.is_error && typeof e.result === 'string') lastError = e.result;
    } else if (e.type === 'error' && typeof e.error === 'string') {
      lastError = e.error;
    }
  }
  const text = (resultText || streamedText || assistantText).trim();
  const thinking = (streamedThinking || assistantThinking).trim();
  if (!text && lastError) throw new Error(`Claude CLI：${lastError.slice(0, 500)}`);
  if (!text) throw new Error('Claude CLI 没有返回正文');
  return { text, thinking };
}

/** codex exec --json 的解析（逐行事件流，取 agent_message） */
function parseCodexJson(stdout: string): ModelReply {
  const events = linesOf(stdout);
  const texts: string[] = [];
  const thoughts: string[] = [];
  for (const e of events) {
    const item = (e.item ?? e.message) as Json | undefined;
    if (e.type === 'item.completed' && item) {
      if (item.type === 'agent_message' && typeof item.text === 'string') texts.push(item.text);
      if (item.type === 'reasoning' || item.type === 'reasoning_summary') {
        if (typeof item.text === 'string') thoughts.push(item.text);
      }
    }
    if (e.type === 'agent_message' && typeof e.text === 'string') texts.push(e.text);
    if (e.type === 'error' && typeof e.message === 'string') throw new Error(`Codex CLI：${e.message.slice(0, 500)}`);
  }
  const text = texts.join('\n').trim();
  if (!text) throw new Error('Codex CLI 没有返回正文');
  return { text, thinking: thoughts.join('\n').trim() };
}

function parseOutput(format: ProviderConfig['outputFormat'], stdout: string): ModelReply {
  if (format === 'claude-stream-json') return parseClaudeStream(stdout);
  if (format === 'codex-json') return parseCodexJson(stdout);
  const text = stdout.trim();
  if (!text) throw new Error('CLI 没有返回正文');
  return { text, thinking: '' };
}

export function callCli(provider: ProviderConfig, o: LlmCallOptions): Promise<ModelReply> {
  return new Promise((resolve, reject) => {
    if (!provider.command) {
      reject(new Error('CLI provider 缺少 command'));
      return;
    }
    const args = [...(provider.args ?? [])];
    if (provider.promptVia === 'arg') args.push(o.prompt);
    const cmd = expandHome(provider.command);
    let child;
    try {
      child = spawn(cmd, args, { env: process.env, cwd: process.cwd(), stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (e) {
      reject(new Error(`无法启动 CLI（${cmd}）：${(e as Error).message}`));
      return;
    }
    let out = '';
    let err = '';
    let done = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, Math.max(1, o.timeoutMs));
    const onAbort = () => child.kill('SIGKILL');
    if (o.signal) {
      if (o.signal.aborted) onAbort();
      else o.signal.addEventListener('abort', onAbort, { once: true });
    }
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      o.signal?.removeEventListener('abort', onAbort);
      fn();
    };
    child.stdout?.on('data', (b: Buffer) => {
      out += b.toString('utf8');
      if (out.length > 32 * 1024 * 1024) child.kill('SIGKILL');
    });
    child.stderr?.on('data', (b: Buffer) => {
      err += b.toString('utf8');
      if (err.length > 64 * 1024) err = err.slice(-64 * 1024);
    });
    child.on('error', (e) => finish(() => reject(new Error(`无法启动 CLI（${cmd}）：${e.message}`))));
    child.on('close', (code, sig) => {
      finish(() => {
        if (timedOut) return reject(new Error(`CLI 调用超时（${o.timeoutMs}ms）`));
        if (o.signal?.aborted) return reject(new Error('CLI 调用已被取消'));
        if (code !== 0) {
          return reject(new Error(`CLI 退出码 ${code ?? sig}：${(err || out).trim().slice(-600) || '无输出'}`));
        }
        try {
          const reply = parseOutput(provider.outputFormat, out);
          if (reply.thinking && o.onDelta) o.onDelta('thinking', reply.thinking);
          if (o.onDelta) o.onDelta('text', reply.text);
          resolve(reply);
        } catch (e) {
          reject(e instanceof Error ? e : new Error(String(e)));
        }
      });
    });
    if (provider.promptVia !== 'arg') {
      child.stdin?.end(o.prompt, 'utf8');
    } else {
      child.stdin?.end();
    }
  });
}
