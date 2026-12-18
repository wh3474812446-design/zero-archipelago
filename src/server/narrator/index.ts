// 旁白：只读本年已结算的公开信息，写一篇编年。它不改任何判定，也不把文字回喂给玩家。
import type { GameEvent, GameState, Narration } from '../../shared/types.ts';
import type { GameConfig } from '../config.ts';
import { callProvider } from '../players/index.ts';
import { parseJsonObject } from '../players/prompt.ts';

export interface NarrateResult {
  n: Narration;
  prompt?: string;
  raw?: string;
}

function publicLines(s: GameState, turn: number): string[] {
  const evs = s.events
    .filter((e) => e.turn === turn && e.vis.scope === 'public')
    .sort((a, b) => b.drama - a.drama)
    .slice(0, 8);
  const lines: string[] = evs.map((e) => e.text);
  for (const d of s.declarations.filter((x) => x.turn === turn)) {
    const who = s.seats[d.seat].publicName || s.chars[s.seats[d.seat].charId]?.name || s.seats[d.seat].label;
    lines.push(`【公开宣言】${who}：${d.text}`);
  }
  for (const m of s.milestones.filter((x) => x.turn === turn)) if (!lines.includes(m.text)) lines.push(m.text);
  return lines;
}

function headlineOf(ev: GameEvent | undefined, turn: number): string {
  if (!ev) return `第 ${turn} 年 · 风平浪静`;
  const first = ev.text.split(/[。！？\n]/)[0]?.trim() ?? '';
  if (!first) return `第 ${turn} 年`;
  return first.length > 26 ? `${first.slice(0, 26)}…` : first;
}

/** 免费模拟旁白：把本年公开事件拼成年鉴。只用公开层。 */
export function simNarration(s: GameState, turn: number): Narration {
  const lines = publicLines(s, turn);
  const top = s.events
    .filter((e) => e.turn === turn && e.vis.scope === 'public')
    .sort((a, b) => b.drama - a.drama)[0];
  const headline = headlineOf(top, turn);
  const body = lines.length
    ? lines.slice(0, 6).join('\n')
    : `第 ${turn} 年，群岛风平浪静，各岛的人们照常过日子。`;
  return { turn, year: s.year, headline, text: body, by: 'sim', status: 'done' };
}

function buildNarrationPrompt(s: GameState, turn: number): { system: string; prompt: string } {
  const system = [
    '你是《零号群岛》的旁白，负责把一年的公开战报写成编年。',
    '只可使用给出的公开信息；不得改写裁定、不得编造没有发生的事、不得透露任何私密消息。',
    '只输出一个 JSON 对象：{"headline":"20字以内的标题","text":"100到250字的简体中文编年正文"}。',
  ].join('\n');
  const lines = publicLines(s, turn);
  const prompt = [
    `第 ${turn} 年的公开战报如下：`,
    ...(lines.length ? lines.map((x) => `- ${x}`) : ['（这一年没有公开事件）']),
    '',
    '请写这一年的编年。',
  ].join('\n');
  return { system, prompt };
}

export async function narrate(s: GameState, cfg: GameConfig, signal?: AbortSignal): Promise<NarrateResult> {
  const turn = s.turn;
  const provider = cfg.providers[cfg.narrator.player];
  if (!provider) throw new Error(`旁白 provider 不存在：${cfg.narrator.player}`);
  if (provider.type === 'sim') {
    return { n: simNarration(s, turn) };
  }
  const { system, prompt } = buildNarrationPrompt(s, turn);
  try {
    const reply = await callProvider(provider, {
      system,
      prompt,
      timeoutMs: cfg.llm.timeoutMs,
      temperature: cfg.llm.temperature,
      maxTokens: Math.min(cfg.llm.maxTokens, 1200),
      signal,
    });
    let parsed: unknown;
    try {
      parsed = parseJsonObject(reply.text);
    } catch (e) {
      return {
        n: {
          turn,
          year: s.year,
          headline: `第 ${turn} 年`,
          text: '',
          by: 'llm',
          status: 'error',
          error: `旁白输出不是合法 JSON：${(e as Error).message}`,
        },
        prompt,
        raw: reply.text,
      };
    }
    const o = (parsed ?? {}) as { headline?: unknown; text?: unknown };
    const headline = typeof o.headline === 'string' ? o.headline.trim().slice(0, 40) : '';
    const text = typeof o.text === 'string' ? o.text.trim() : '';
    if (!headline || !text) {
      return {
        n: { turn, year: s.year, headline: headline || `第 ${turn} 年`, text, by: 'llm', status: 'error', error: '旁白 JSON 缺少 headline 或 text' },
        prompt,
        raw: reply.text,
      };
    }
    return { n: { turn, year: s.year, headline, text, by: 'llm', status: 'done' }, prompt, raw: reply.text };
  } catch (e) {
    return {
      n: { turn, year: s.year, headline: `第 ${turn} 年`, text: '', by: 'llm', status: 'error', error: (e as Error).message },
      prompt,
    };
  }
}
