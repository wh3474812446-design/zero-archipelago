// 玩家适配器出口。模拟玩家在 sim.ts；这里只做 provider → HTTP/CLI 适配器的分发。
import type { ProviderConfig } from '../config.ts';
import { callAnthropic, callOpenAI, type LlmCallOptions, type ModelReply } from './llm.ts';
import { callCli } from './cli.ts';

export type { LlmCallOptions, ModelReply } from './llm.ts';
export { buildPrompt, parseJsonObject, viewForPrompt } from './prompt.ts';
export { simAnswer, type SimAnswer } from './sim.ts';

/** 调用一个真模型 provider。type === 'sim' 由 game.ts 的模拟玩家处理（不需要走网络）。 */
export async function callProvider(provider: ProviderConfig, o: LlmCallOptions): Promise<ModelReply> {
  switch (provider.type) {
    case 'openai':
      return callOpenAI(provider, o);
    case 'anthropic':
      return callAnthropic(provider, o);
    case 'cli':
      return callCli(provider, o);
    case 'sim':
      throw new Error('模拟玩家不需要调用模型接口');
    default:
      throw new Error(`未知的 provider 类型：${String((provider as { type?: unknown }).type)}`);
  }
}
