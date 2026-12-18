// SSE 广播：服务器 → 所有浏览器。
import type { ServerResponse } from 'node:http';
import type { ServerMsg } from '../shared/types.ts';

export class Hub {
  private clients = new Set<ServerResponse>();

  add(res: ServerResponse, initial: ServerMsg[]): void {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(': connected\n\n');
    for (const m of initial) this.write(res, m);
    this.clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 15000);
    res.on('close', () => {
      clearInterval(ping);
      this.clients.delete(res);
    });
  }

  send(msg: ServerMsg): void {
    for (const c of this.clients) this.write(c, msg);
  }

  get size(): number {
    return this.clients.size;
  }

  private write(res: ServerResponse, msg: ServerMsg): void {
    res.write(`data: ${JSON.stringify(msg)}\n\n`);
  }
}
