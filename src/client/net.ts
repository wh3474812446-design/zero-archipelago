// 与服务器通信：SSE 实时流 + 控制指令。
import type { GameState, ServerMsg, WorldMap } from '../shared/types.ts';

export async function fetchInitial(): Promise<{ map: WorldMap; state: GameState }> {
  const [mapRes, stateRes] = await Promise.all([fetch('/api/map'), fetch('/api/state')]);
  if (!mapRes.ok || !stateRes.ok) throw new Error(`读取地图/状态失败：${mapRes.status} / ${stateRes.status}`);
  return { map: (await mapRes.json()) as WorldMap, state: (await stateRes.json()) as GameState };
}

export function connectStream(onMsg: (m: ServerMsg) => void, onStatus: (ok: boolean) => void): EventSource {
  const es = new EventSource('/api/stream');
  es.onopen = () => onStatus(true);
  es.onerror = () => onStatus(false);
  es.onmessage = (ev) => {
    try {
      onMsg(JSON.parse(ev.data) as ServerMsg);
    } catch (e) {
      console.error('无法解析服务器消息', e, ev.data?.slice?.(0, 200));
    }
  };
  return es;
}

export async function control(action: string, body: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
  const res = await fetch('/api/control', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, ...body }),
  });
  const data = (await res.json()) as Record<string, unknown>;
  if (!res.ok || data.ok === false) throw new Error(String(data.error ?? `操作失败（${res.status}）`));
  return data;
}
