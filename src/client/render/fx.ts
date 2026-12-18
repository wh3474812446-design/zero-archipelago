// 动效：盖章、魂魄转生、登陆涟漪、交兵、立国。
import type { GameEvent, Vec2 } from '../../shared/types.ts';
import { seal, text } from './glyphs.ts';
import { PAL, rgba } from './palette.ts';

export interface ActiveFx {
  e: GameEvent;
  t0: number;
  dur: number;
}

export function spawnFx(e: GameEvent, now: number): ActiveFx | null {
  if (!e.fx) return null;
  const dur = e.fx.kind === 'soul' ? 3400 : e.fx.kind === 'stamp' || e.fx.kind === 'found' ? 3600 : 2400;
  return { e, t0: now, dur };
}

export function activeFx(list: ActiveFx[], now: number): ActiveFx[] {
  return list.filter((f) => now - f.t0 < f.dur);
}

export function drawFx(ctx: CanvasRenderingContext2D, list: ActiveFx[], now: number, toScreen: (p: Vec2) => Vec2, zoom: number): void {
  for (const f of list) {
    const fx = f.e.fx!;
    const t = (now - f.t0) / f.dur;
    const pos = f.e.pos ? toScreen(f.e.pos) : null;
    ctx.save();
    switch (fx.kind) {
      case 'stamp':
      case 'found': {
        if (!pos) break;
        const color = fx.color;
        const label = fx.label;
        const inT = Math.min(1, t / 0.12);
        const scale = 2.4 - 1.4 * (1 - Math.pow(1 - inT, 3));
        const alpha = t < 0.8 ? 1 : 1 - (t - 0.8) / 0.2;
        const size = (fx.kind === 'found' ? 54 : 44) * scale;
        ctx.globalAlpha = alpha * 0.25;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y - 40, size * 0.9 * (1 + t * 0.3), 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
        const chars = [...label];
        if (chars.length <= 2) seal(ctx, pos.x, pos.y - 40, size, color, label, alpha);
        else {
          ctx.globalAlpha = alpha;
          ctx.fillStyle = color;
          const w = Math.max(size * 1.6, chars.length * size * 0.42 + 20);
          ctx.beginPath();
          ctx.roundRect(pos.x - w / 2, pos.y - 40 - size * 0.38, w, size * 0.76, 8);
          ctx.fill();
          ctx.globalAlpha = 1;
          text(ctx, label, pos.x, pos.y - 40, { size: size * 0.4, color: '#fff8ec', halo: null, weight: 700, alpha });
        }
        break;
      }
      case 'soul': {
        const a = toScreen(fx.from);
        const b = toScreen(fx.to);
        const mid = { x: (a.x + b.x) / 2, y: Math.min(a.y, b.y) - 160 - Math.hypot(b.x - a.x, b.y - a.y) * 0.25 };
        const k = Math.min(1, t / 0.85);
        const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
        const at = (u: number) => ({
          x: (1 - u) * (1 - u) * a.x + 2 * (1 - u) * u * mid.x + u * u * b.x,
          y: (1 - u) * (1 - u) * a.y + 2 * (1 - u) * u * mid.y + u * u * b.y,
        });
        for (let i = 0; i < 14; i++) {
          const u = Math.max(0, e - i * 0.02);
          const p = at(u);
          ctx.globalAlpha = (1 - i / 14) * (t < 0.9 ? 1 : 1 - (t - 0.9) / 0.1);
          const r = 9 - i * 0.5;
          const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r * 2.2);
          g.addColorStop(0, 'rgba(255,252,240,1)');
          g.addColorStop(0.4, rgba(fx.color, 0.8));
          g.addColorStop(1, rgba(fx.color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(p.x, p.y, r * 2.2, 0, Math.PI * 2);
          ctx.fill();
        }
        if (k >= 1) {
          const rt = (t - 0.85) / 0.15;
          ctx.globalAlpha = 1 - rt;
          ctx.strokeStyle = fx.color;
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.arc(b.x, b.y, 12 + rt * 40, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.globalAlpha = Math.min(1, t * 4) * (t < 0.85 ? 1 : 1 - (t - 0.85) / 0.15);
        text(ctx, '转 生', b.x, b.y - 46, { size: 22, color: fx.color, weight: 700 });
        break;
      }
      case 'ripple': {
        if (!pos) break;
        for (let i = 0; i < 3; i++) {
          const u = (t * 1.4 - i * 0.18);
          if (u < 0 || u > 1) continue;
          ctx.globalAlpha = 1 - u;
          ctx.strokeStyle = fx.color;
          ctx.lineWidth = 2.4;
          ctx.beginPath();
          ctx.ellipse(pos.x, pos.y, 10 + u * 60, 6 + u * 36, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
        break;
      }
      case 'battle': {
        if (!pos) break;
        for (let i = 0; i < 6; i++) {
          const ang = i * 1.05 + f.t0 * 0.001;
          const u = Math.min(1, t * 2);
          ctx.globalAlpha = (1 - t) * 0.85;
          ctx.fillStyle = PAL.vermilion;
          ctx.beginPath();
          ctx.arc(pos.x + Math.cos(ang) * u * 26, pos.y + Math.sin(ang) * u * 18, 5 * (1 - t) + 2, 0, Math.PI * 2);
          ctx.fill();
        }
        break;
      }
      case 'reveal':
        break;
    }
    ctx.restore();
  }
  void zoom;
}
