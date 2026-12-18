// 图例符号：聚落、船、印章、遗迹、海盗、云、罗盘……都用矢量画，屏幕尺寸恒定。
import type { SettlementKind } from '../../shared/types.ts';
import { PAL, rgba } from './palette.ts';

type C = CanvasRenderingContext2D;

export function text(
  ctx: C,
  str: string,
  x: number,
  y: number,
  o: { size?: number; color?: string; halo?: string | null; haloWidth?: number; align?: CanvasTextAlign; baseline?: CanvasTextBaseline; weight?: number; alpha?: number } = {},
): void {
  const size = o.size ?? 13;
  ctx.save();
  ctx.globalAlpha *= o.alpha ?? 1;
  ctx.font = `${o.weight ?? 400} ${size}px ${PAL.font}`;
  ctx.textAlign = o.align ?? 'center';
  ctx.textBaseline = o.baseline ?? 'middle';
  if (o.halo !== null) {
    ctx.lineJoin = 'round';
    ctx.lineWidth = o.haloWidth ?? Math.max(3, size * 0.32);
    ctx.strokeStyle = o.halo ?? rgba('#f4ecd9', 0.92);
    ctx.strokeText(str, x, y);
  }
  ctx.fillStyle = o.color ?? PAL.ink;
  ctx.fillText(str, x, y);
  ctx.restore();
}

/** 竖排文字（岛名用） */
export function vtext(ctx: C, str: string, x: number, y: number, size: number, color: string, alpha = 1): void {
  const chars = [...str];
  const total = chars.length * size * 1.08;
  chars.forEach((ch, i) => text(ctx, ch, x, y - total / 2 + size * 0.54 + i * size * 1.08, { size, color, weight: 700, alpha, haloWidth: size * 0.34 }));
}

export function seal(ctx: C, x: number, y: number, size: number, color: string, ch: string, alpha = 1): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  const r = size * 0.16;
  ctx.beginPath();
  ctx.roundRect(x - size / 2, y - size / 2, size, size, r);
  ctx.fillStyle = color;
  ctx.shadowColor = 'rgba(40,20,10,0.25)';
  ctx.shadowBlur = size * 0.15;
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1, size * 0.06);
  ctx.strokeStyle = 'rgba(255,248,235,0.75)';
  ctx.beginPath();
  ctx.roundRect(x - size / 2 + size * 0.09, y - size / 2 + size * 0.09, size - size * 0.18, size - size * 0.18, r * 0.6);
  ctx.stroke();
  ctx.restore();
  text(ctx, ch, x, y + size * 0.03, { size: size * 0.6, color: '#fff8ec', halo: null, weight: 700, alpha });
}

export function settlementIcon(ctx: C, kind: SettlementKind, x: number, y: number, s: number, accent?: string): void {
  ctx.save();
  ctx.lineWidth = Math.max(1, s * 0.09);
  ctx.strokeStyle = PAL.ink;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const fill = accent ?? '#f3e8cf';
  const hut = (hx: number, hy: number, hs: number) => {
    ctx.beginPath();
    ctx.moveTo(hx - hs * 0.55, hy);
    ctx.lineTo(hx, hy - hs * 0.62);
    ctx.lineTo(hx + hs * 0.55, hy);
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.rect(hx - hs * 0.38, hy, hs * 0.76, hs * 0.42);
    ctx.fillStyle = '#f6eedc';
    ctx.fill();
    ctx.stroke();
  };
  switch (kind) {
    case 'village':
    case 'founded':
      hut(x - s * 0.32, y + s * 0.08, s * 0.62);
      hut(x + s * 0.3, y + s * 0.12, s * 0.55);
      hut(x, y - s * 0.12, s * 0.7);
      break;
    case 'fishing': {
      hut(x - s * 0.2, y - s * 0.05, s * 0.7);
      ctx.beginPath();
      ctx.moveTo(x - s * 0.1, y + s * 0.45);
      ctx.quadraticCurveTo(x + s * 0.35, y + s * 0.62, x + s * 0.6, y + s * 0.38);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + s * 0.3, y + s * 0.5);
      ctx.lineTo(x + s * 0.3, y + s * 0.05);
      ctx.lineTo(x + s * 0.55, y + s * 0.38);
      ctx.stroke();
      break;
    }
    case 'hamlet':
      hut(x, y, s * 0.72);
      ctx.beginPath();
      ctx.moveTo(x + s * 0.5, y + s * 0.3);
      ctx.lineTo(x + s * 0.5, y - s * 0.2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x + s * 0.5, y - s * 0.28, s * 0.18, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(70,74,46,0.7)';
      ctx.fill();
      break;
    case 'temple': {
      // 牌楼
      ctx.beginPath();
      ctx.moveTo(x - s * 0.6, y - s * 0.32);
      ctx.quadraticCurveTo(x, y - s * 0.52, x + s * 0.6, y - s * 0.32);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x - s * 0.45, y - s * 0.12);
      ctx.lineTo(x + s * 0.45, y - s * 0.12);
      ctx.moveTo(x - s * 0.32, y - s * 0.38);
      ctx.lineTo(x - s * 0.32, y + s * 0.42);
      ctx.moveTo(x + s * 0.32, y - s * 0.38);
      ctx.lineTo(x + s * 0.32, y + s * 0.42);
      ctx.stroke();
      ctx.fillStyle = rgba(PAL.vermilion, 0.8);
      ctx.fillRect(x - s * 0.1, y - s * 0.3, s * 0.2, s * 0.14);
      break;
    }
    case 'pirate_cove':
      pirateFlag(ctx, x, y, s);
      break;
    case 'trade_post': {
      hut(x - s * 0.15, y + s * 0.05, s * 0.68);
      ctx.beginPath();
      ctx.moveTo(x + s * 0.45, y + s * 0.45);
      ctx.lineTo(x + s * 0.45, y - s * 0.55);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(x + s * 0.45, y - s * 0.55);
      ctx.lineTo(x + s * 0.85, y - s * 0.42);
      ctx.lineTo(x + s * 0.45, y - s * 0.3);
      ctx.closePath();
      ctx.fillStyle = rgba(PAL.ochre, 0.9);
      ctx.fill();
      ctx.stroke();
      break;
    }
  }
  ctx.restore();
}

export function pirateFlag(ctx: C, x: number, y: number, s: number): void {
  ctx.save();
  ctx.lineWidth = Math.max(1, s * 0.09);
  ctx.strokeStyle = PAL.ink;
  ctx.beginPath();
  ctx.moveTo(x - s * 0.3, y + s * 0.5);
  ctx.lineTo(x - s * 0.3, y - s * 0.55);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - s * 0.3, y - s * 0.55);
  ctx.quadraticCurveTo(x + s * 0.2, y - s * 0.35, x + s * 0.55, y - s * 0.5);
  ctx.lineTo(x + s * 0.5, y - s * 0.05);
  ctx.quadraticCurveTo(x + s * 0.15, y + s * 0.05, x - s * 0.3, y - s * 0.12);
  ctx.closePath();
  ctx.fillStyle = '#2a2420';
  ctx.fill();
  ctx.fillStyle = '#efe5cf';
  ctx.beginPath();
  ctx.arc(x + s * 0.12, y - s * 0.3, s * 0.09, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export function ruinsIcon(ctx: C, x: number, y: number, s: number): void {
  ctx.save();
  ctx.lineWidth = Math.max(1, s * 0.1);
  ctx.strokeStyle = PAL.ink;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - s * 0.4, y + s * 0.45);
  ctx.lineTo(x - s * 0.4, y - s * 0.35);
  ctx.moveTo(x + s * 0.05, y + s * 0.45);
  ctx.lineTo(x + s * 0.05, y - s * 0.1);
  ctx.moveTo(x + s * 0.45, y + s * 0.45);
  ctx.lineTo(x + s * 0.45, y - s * 0.4);
  ctx.moveTo(x - s * 0.55, y - s * 0.42);
  ctx.lineTo(x - s * 0.05, y - s * 0.38);
  ctx.moveTo(x + s * 0.2, y - s * 0.48);
  ctx.lineTo(x + s * 0.6, y - s * 0.45);
  ctx.moveTo(x - s * 0.65, y + s * 0.47);
  ctx.lineTo(x + s * 0.65, y + s * 0.47);
  ctx.stroke();
  ctx.restore();
}

export function guardianIcon(ctx: C, x: number, y: number, s: number): void {
  ctx.save();
  ctx.lineWidth = Math.max(1, s * 0.09);
  ctx.strokeStyle = PAL.ink;
  ctx.fillStyle = '#d9cdb1';
  ctx.beginPath();
  ctx.ellipse(x, y, s * 0.36, s * 0.46, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - s * 0.18, y - s * 0.08);
  ctx.lineTo(x - s * 0.05, y - s * 0.08);
  ctx.moveTo(x + s * 0.05, y - s * 0.08);
  ctx.lineTo(x + s * 0.18, y - s * 0.08);
  ctx.moveTo(x - s * 0.12, y + s * 0.2);
  ctx.lineTo(x + s * 0.12, y + s * 0.2);
  ctx.stroke();
  ctx.restore();
}

export function volcanoSmoke(ctx: C, x: number, y: number, s: number, t: number): void {
  ctx.save();
  for (let i = 0; i < 4; i++) {
    const k = (t * 0.00025 + i / 4) % 1;
    ctx.globalAlpha = 0.35 * (1 - k);
    ctx.fillStyle = '#6f6a62';
    ctx.beginPath();
    ctx.arc(x + Math.sin(k * 6 + i) * s * 0.3 + k * s * 0.6, y - s * 0.5 - k * s * 1.6, s * (0.18 + k * 0.4), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

export function boat(ctx: C, x: number, y: number, s: number, sailColor: string, facing: number, alpha = 1): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  if (Math.cos(facing) < 0) ctx.scale(-1, 1);
  ctx.lineWidth = Math.max(1, s * 0.08);
  ctx.strokeStyle = PAL.ink;
  ctx.lineJoin = 'round';
  // 船身
  ctx.beginPath();
  ctx.moveTo(-s * 0.62, -s * 0.02);
  ctx.quadraticCurveTo(-s * 0.1, s * 0.4, s * 0.62, -s * 0.06);
  ctx.lineTo(s * 0.5, s * 0.08);
  ctx.quadraticCurveTo(0, s * 0.32, -s * 0.5, s * 0.06);
  ctx.closePath();
  ctx.fillStyle = '#7a5a3a';
  ctx.fill();
  ctx.stroke();
  // 帆（硬帆，带帆骨）
  ctx.beginPath();
  ctx.moveTo(-s * 0.05, -s * 0.05);
  ctx.lineTo(-s * 0.05, -s * 0.85);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(-s * 0.02, -s * 0.82);
  ctx.quadraticCurveTo(s * 0.4, -s * 0.7, s * 0.42, -s * 0.12);
  ctx.lineTo(-s * 0.02, -s * 0.12);
  ctx.closePath();
  ctx.fillStyle = sailColor;
  ctx.fill();
  ctx.stroke();
  ctx.lineWidth = Math.max(0.6, s * 0.04);
  ctx.strokeStyle = 'rgba(255,248,235,0.6)';
  ctx.beginPath();
  for (let k = 1; k < 4; k++) {
    const yy = -s * 0.82 + k * s * 0.17;
    ctx.moveTo(0, yy);
    ctx.lineTo(s * 0.36 - (3 - k) * s * 0.02, yy + s * 0.02);
  }
  ctx.stroke();
  // 水纹
  ctx.strokeStyle = 'rgba(63,91,107,0.55)';
  ctx.lineWidth = Math.max(0.8, s * 0.05);
  ctx.beginPath();
  ctx.moveTo(-s * 0.9, s * 0.22);
  ctx.quadraticCurveTo(-s * 0.7, s * 0.12, -s * 0.5, s * 0.24);
  ctx.moveTo(s * 0.55, s * 0.2);
  ctx.quadraticCurveTo(s * 0.75, s * 0.1, s * 0.95, s * 0.22);
  ctx.stroke();
  ctx.restore();
}

/** 祥云：圆的并集 + 墨线勾边 + 如意卷 */
export function makeCloudSprite(seed: number, w = 260, h = 130): HTMLCanvasElement {
  const cv = document.createElement('canvas');
  cv.width = w;
  cv.height = h;
  const ctx = cv.getContext('2d')!;
  let s = seed;
  const rnd = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const circles: [number, number, number][] = [];
  const n = 6 + Math.floor(rnd() * 4);
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const cx = w * 0.14 + t * w * 0.72 + (rnd() - 0.5) * 18;
    const bump = Math.sin(t * Math.PI);
    const r = h * (0.16 + bump * 0.16 + rnd() * 0.06);
    const cy = h * 0.6 - bump * h * 0.12 + (rnd() - 0.5) * 10;
    circles.push([cx, cy, r]);
  }
  ctx.fillStyle = 'rgba(44,38,31,0.5)';
  for (const [x, y, r] of circles) {
    ctx.beginPath();
    ctx.arc(x, y, r + 1.8, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = PAL.cloudFill;
  for (const [x, y, r] of circles) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  // 平底
  ctx.fillStyle = PAL.cloudFill;
  ctx.fillRect(w * 0.1, h * 0.62, w * 0.8, h * 0.2);
  ctx.strokeStyle = 'rgba(44,38,31,0.5)';
  ctx.lineWidth = 1.8;
  ctx.beginPath();
  ctx.moveTo(w * 0.1, h * 0.82);
  ctx.lineTo(w * 0.9, h * 0.82);
  ctx.stroke();
  // 如意卷纹
  ctx.strokeStyle = 'rgba(63,91,107,0.55)';
  ctx.lineWidth = 1.6;
  for (const [x, y, r] of circles.filter((_, i) => i % 2 === 1)) {
    ctx.beginPath();
    for (let a = 0; a < Math.PI * 3.2; a += 0.15) {
      const rr = r * 0.55 * (1 - a / (Math.PI * 3.6));
      const px = x + Math.cos(a + 2) * rr;
      const py = y + Math.sin(a + 2) * rr * 0.8;
      if (a === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  return cv;
}

export function crossedBlades(ctx: C, x: number, y: number, s: number, color = PAL.vermilion): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1.5, s * 0.14);
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - s * 0.5, y - s * 0.5);
  ctx.lineTo(x + s * 0.5, y + s * 0.5);
  ctx.moveTo(x + s * 0.5, y - s * 0.5);
  ctx.lineTo(x - s * 0.5, y + s * 0.5);
  ctx.stroke();
  ctx.restore();
}

export function scrollIcon(ctx: C, x: number, y: number, s: number, color: string): void {
  ctx.save();
  ctx.fillStyle = '#f4ead2';
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(1, s * 0.1);
  ctx.beginPath();
  ctx.roundRect(x - s * 0.55, y - s * 0.32, s * 1.1, s * 0.64, s * 0.12);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - s * 0.3, y - s * 0.08);
  ctx.lineTo(x + s * 0.3, y - s * 0.08);
  ctx.moveTo(x - s * 0.3, y + s * 0.1);
  ctx.lineTo(x + s * 0.2, y + s * 0.1);
  ctx.stroke();
  ctx.restore();
}

export function compassRose(ctx: C, x: number, y: number, r: number, alpha = 1): void {
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.translate(x, y);
  ctx.strokeStyle = PAL.ink;
  ctx.lineWidth = Math.max(1, r * 0.02);
  ctx.beginPath();
  ctx.arc(0, 0, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(0, 0, r * 0.82, 0, Math.PI * 2);
  ctx.stroke();
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4 - Math.PI / 2;
    const long = i % 2 === 0;
    const len = long ? r * 0.78 : r * 0.5;
    const wid = long ? r * 0.12 : r * 0.08;
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(a + Math.PI / 2) * wid, Math.sin(a + Math.PI / 2) * wid);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = i === 0 ? PAL.vermilion : long ? PAL.ink : 'rgba(44,38,31,0.6)';
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(Math.cos(a) * len, Math.sin(a) * len);
    ctx.lineTo(Math.cos(a - Math.PI / 2) * wid, Math.sin(a - Math.PI / 2) * wid);
    ctx.lineTo(0, 0);
    ctx.closePath();
    ctx.fillStyle = '#f4ead2';
    ctx.fill();
    ctx.stroke();
  }
  const labels = ['北', '东', '南', '西'];
  labels.forEach((l, i) => {
    const a = (i * Math.PI) / 2 - Math.PI / 2;
    text(ctx, l, Math.cos(a) * r * 1.2, Math.sin(a) * r * 1.2, { size: r * 0.28, weight: 700, color: i === 0 ? PAL.vermilion : PAL.ink });
  });
  ctx.restore();
}
