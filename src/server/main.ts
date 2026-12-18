// 启动入口：一个进程同时提供游戏 API、SSE 实时推送和前端页面（开发期挂 Vite 中间件）。
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { loadConfig } from './config.ts';
import { Game } from './game.ts';
import { Hub } from './hub.ts';
import { Storage } from './storage.ts';

const ROOT = process.cwd();
const cfg = loadConfig();
const hub = new Hub();
const storage = new Storage(resolve(ROOT, 'data'));
const game = Game.boot(cfg, storage, (m) => hub.send(m));

const json = (res: ServerResponse, code: number, body: unknown) => {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
};

const readBody = (req: IncomingMessage): Promise<Record<string, unknown>> =>
  new Promise((ok, fail) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      if (!data) return ok({});
      try {
        ok(JSON.parse(data));
      } catch (e) {
        fail(new Error(`请求体不是合法 JSON：${(e as Error).message}`));
      }
    });
    req.on('error', fail);
  });

async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const p = url.pathname;
  if (p === '/api/map' && req.method === 'GET') {
    json(res, 200, game.map);
    return true;
  }
  if (p === '/api/state' && req.method === 'GET') {
    json(res, 200, game.state);
    return true;
  }
  if (p === '/api/stream' && req.method === 'GET') {
    hub.add(res, game.snapshotMessages());
    return true;
  }
  if (p === '/api/control' && req.method === 'POST') {
    try {
      const body = await readBody(req);
      const result = await game.control(String(body.action ?? ''), body);
      json(res, 200, { ok: true, ...result });
    } catch (e) {
      json(res, 400, { ok: false, error: (e as Error).message });
    }
    return true;
  }
  if (p.startsWith('/api/log/') && req.method === 'GET') {
    const turn = Number(p.slice('/api/log/'.length));
    const log = storage.readTurnLog(game.state.id, turn);
    if (!log) json(res, 404, { ok: false, error: `没有第 ${turn} 回合的日志` });
    else json(res, 200, log);
    return true;
  }
  if (p === '/api/export/chronicle.md' && req.method === 'GET') {
    res.writeHead(200, {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename="chronicle-${game.state.id}.md"`,
    });
    res.end(game.exportChronicle());
    return true;
  }
  return false;
}

const DIST = resolve(ROOT, 'dist/client');
const useDist = process.env.NODE_ENV === 'production' && existsSync(join(DIST, 'index.html'));
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
};

async function main() {
  let vite: import('vite').ViteDevServer | undefined;
  if (!useDist) {
    const { createServer: createVite } = await import('vite');
    vite = await createVite({
      configFile: resolve(ROOT, 'vite.config.ts'),
      server: { middlewareMode: true, hmr: { port: cfg.port + 1 } },
      appType: 'spa',
    });
  }
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) {
        if (!(await api(req, res, url))) json(res, 404, { ok: false, error: '没有这个接口' });
        return;
      }
      if (vite) {
        vite.middlewares(req, res, () => {
          res.statusCode = 404;
          res.end('not found');
        });
        return;
      }
      let file = join(DIST, decodeURIComponent(url.pathname));
      if (!file.startsWith(DIST) || !existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
      res.writeHead(200, { 'Content-Type': MIME[extname(file)] ?? 'application/octet-stream' });
      res.end(readFileSync(file));
    } catch (e) {
      console.error('[server]', e);
      if (!res.headersSent) json(res, 500, { ok: false, error: (e as Error).message });
    }
  });
  server.listen(cfg.port, () => {
    console.log(`\n零号群岛 已启动 → http://localhost:${cfg.port}\n`);
    console.log(`  存档目录：data/saves/${game.state.id}`);
    console.log(`  玩家：${Object.values(game.state.seats).map((s) => `${s.label}=${s.playerLabel}`).join('，')}\n`);
  });
  const shutdown = () => {
    game.stopForShutdown();
    server.close();
    vite?.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((e) => {
  console.error('启动失败：', e);
  process.exit(1);
});
