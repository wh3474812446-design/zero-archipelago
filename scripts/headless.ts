// 无界面整季模拟：强制全部使用免费的模拟玩家，打印每年的编年标题与最终名次。
// 用法：npm run sim -- [--seed=N] [--turns=N] [--quiet] [--no-review] [--keep]
// 默认写临时存档、结束后删除；不会触碰 data/saves 里的正式存档，也不会调用任何真模型。
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadConfig } from '../src/server/config.ts';
import { Game } from '../src/server/game.ts';
import { Storage } from '../src/server/storage.ts';

function argValue(args: string[], name: string): string | undefined {
  const withEq = args.find((a) => a.startsWith(`--${name}=`));
  if (withEq) return withEq.slice(name.length + 3);
  const i = args.indexOf(`--${name}`);
  if (i >= 0 && args[i + 1] && !args[i + 1].startsWith('--')) return args[i + 1];
  return undefined;
}

function main(): Promise<number> {
  const args = process.argv.slice(2);
  const quiet = args.includes('--quiet');
  const keep = args.includes('--keep');
  const cfg = loadConfig();

  // 无界面模拟强制使用模拟玩家；即使 .env 里配了真模型 key 也不会走网络
  cfg.providers.sim ??= { type: 'sim' };
  for (const s of Object.keys(cfg.seats) as (keyof typeof cfg.seats)[]) cfg.seats[s] = { player: 'sim' };
  cfg.narrator = { player: 'sim' };
  if (args.includes('--no-review')) cfg.review.enabled = false;
  cfg.pacing = { ...cfg.pacing, speed: 1, simTypingCps: 1e9, minThinkMs: 0, betweenTurnsMs: 0 };
  const turns = argValue(args, 'turns');
  if (turns !== undefined) cfg.maxTurns = Number(turns);
  const seedArg = argValue(args, 'seed');
  if (seedArg !== undefined) cfg.seed = Number(seedArg);
  if (!Number.isInteger(cfg.seed) || cfg.seed < 0) throw new Error('--seed 必须是非负整数');
  if (!Number.isInteger(cfg.maxTurns) || cfg.maxTurns < 1) throw new Error('--turns 必须是正整数');

  const dir = mkdtempSync(join(tmpdir(), 'zero-archipelago-sim-'));
  const storage = new Storage(dir);
  const game = Game.boot(cfg, storage, (m) => {
    if (!quiet && m.t === 'toast' && m.level === 'error') console.error(`[toast] ${m.text}`);
  });
  const started = Date.now();
  return (async () => {
    try {
      if (!quiet) {
        console.log(`零号群岛 · 无界面模拟  seed=${cfg.seed}  maxTurns=${cfg.maxTurns}`);
        console.log(`五家：${Object.values(game.state.seats).map((s) => `${s.label}=${s.playerLabel}`).join('，')}\n`);
      }
      while (!game.state.ended) {
        if (game.state.turn >= game.state.maxTurns) throw new Error('回合数已到上限但未结束（引擎未触发终局）');
        await game.takeTurn();
        const n = game.state.chronicle[game.state.chronicle.length - 1];
        if (!quiet) console.log(`第 ${String(game.state.turn).padStart(2)} 年｜${n?.headline ?? '（无旁白）'}`);
      }
      const s = game.state;
      const secs = ((Date.now() - started) / 1000).toFixed(1);
      console.log(`\n终局：${s.ended?.reason}`);
      console.log(`名次：${s.ended?.ranking.map((x, i) => `${i + 1}. ${s.seats[x].label}`).join('，')}`);
      const mainIds = new Set(Object.values(s.seats).map((x) => x.homeIslandId));
      for (const [id, st] of Object.entries(s.seats)) {
        const ids = [...mainIds].filter((x) => x !== st.homeIslandId);
        const known = ids.filter((x) => (st.knowledge[x]?.level ?? 0) >= 3).length;
        const landed = ids.filter((x) => st.knowledge[x]?.landed).length;
        console.log(`  ${st.label.padEnd(8)} 知 ${known}/4  登 ${landed}/4  第 ${st.incarnations.length} 世  终局年 ${st.finishedTurn ?? '—'}`);
      }
      console.log(`用时 ${secs}s  回合 ${s.turn}/${s.maxTurns}  事件 ${s.events.length}  编年 ${s.chronicle.length}`);
      if (keep) console.log(`临时存档保留在：${dir}`);
      return 0;
    } finally {
      if (!keep) rmSync(dir, { recursive: true, force: true });
    }
  })();
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((e) => {
    console.error('模拟失败：', e);
    process.exitCode = 1;
  });
