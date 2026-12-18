// 岛屿成图：一次性把地形晕染、山形、苔点、河流、海岸墨线与晕线画进离屏画布。
import type { IslandStatic, RegionStatic } from '../../shared/types.ts';
import { PAL } from './palette.ts';

export const TEX_SCALE = 1.35;

export interface Mountain {
  x: number;
  y: number;
  s: number;
}

export interface IslandArt {
  island: IslandStatic;
  tex: HTMLCanvasElement;
  texX: number;
  texY: number;
  texScale: number;
  coastPath: Path2D;
  regionPaths: Map<string, Path2D>;
  borderPath: Path2D;
  mountains: Mountain[];
  trees: Float32Array;
  bbox: { minX: number; minY: number; maxX: number; maxY: number };
}

function decode(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function hash2(x: number, y: number): number {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function coastPathOf(isl: IslandStatic): Path2D {
  const p = new Path2D();
  for (const ring of isl.coast) {
    p.moveTo(ring[0], ring[1]);
    for (let i = 2; i < ring.length; i += 2) p.lineTo(ring[i], ring[i + 1]);
    p.closePath();
  }
  return p;
}

export function drawMountain(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, lw: number): void {
  const w = s * 0.62;
  const h = s * 0.56;
  const back = s > 22;
  if (back) {
    // 后面一座矮峰
    const bx = x - w * 0.55;
    const by = y + h * 0.05;
    const bw = w * 0.62;
    const bh = h * 0.68;
    ctx.beginPath();
    ctx.moveTo(bx - bw, by + bh * 0.4);
    ctx.quadraticCurveTo(bx - bw * 0.3, by - bh * 0.25, bx, by - bh);
    ctx.quadraticCurveTo(bx + bw * 0.35, by - bh * 0.3, bx + bw, by + bh * 0.4);
    ctx.closePath();
    ctx.fillStyle = '#dccaa2';
    ctx.fill();
    ctx.lineWidth = lw * 0.85;
    ctx.strokeStyle = 'rgba(44,38,31,0.7)';
    ctx.beginPath();
    ctx.moveTo(bx - bw, by + bh * 0.4);
    ctx.quadraticCurveTo(bx - bw * 0.3, by - bh * 0.25, bx, by - bh);
    ctx.quadraticCurveTo(bx + bw * 0.35, by - bh * 0.3, bx + bw * 0.8, by + bh * 0.25);
    ctx.stroke();
  }
  // 主峰底色
  ctx.beginPath();
  ctx.moveTo(x - w, y + h * 0.38);
  ctx.quadraticCurveTo(x - w * 0.35, y - h * 0.2, x, y - h);
  ctx.quadraticCurveTo(x + w * 0.4, y - h * 0.25, x + w, y + h * 0.38);
  ctx.closePath();
  const g = ctx.createLinearGradient(x, y - h, x, y + h * 0.4);
  g.addColorStop(0, '#d9cfb4');
  g.addColorStop(1, '#e8d6ad');
  ctx.fillStyle = g;
  ctx.fill();
  // 背光面（花青淡染）
  ctx.beginPath();
  ctx.moveTo(x, y - h);
  ctx.quadraticCurveTo(x + w * 0.4, y - h * 0.25, x + w, y + h * 0.38);
  ctx.lineTo(x + w * 0.12, y + h * 0.38);
  ctx.quadraticCurveTo(x + w * 0.05, y - h * 0.3, x, y - h);
  ctx.closePath();
  ctx.fillStyle = 'rgba(86,112,118,0.32)';
  ctx.fill();
  // 墨线轮廓（不画底边）
  ctx.lineWidth = lw;
  ctx.strokeStyle = PAL.ink;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x - w, y + h * 0.38);
  ctx.quadraticCurveTo(x - w * 0.35, y - h * 0.2, x, y - h);
  ctx.quadraticCurveTo(x + w * 0.4, y - h * 0.25, x + w, y + h * 0.38);
  ctx.stroke();
  // 皴擦
  ctx.lineWidth = lw * 0.7;
  ctx.strokeStyle = 'rgba(44,38,31,0.55)';
  ctx.beginPath();
  for (let k = 0; k < 3; k++) {
    const t = 0.22 + k * 0.2;
    const sx = x + w * 0.1 * t + w * 0.08;
    const sy = y - h + h * 1.25 * t;
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx + w * 0.28, sy + h * 0.28);
  }
  ctx.stroke();
}

export function drawHill(ctx: CanvasRenderingContext2D, x: number, y: number, s: number, lw: number): void {
  ctx.lineWidth = lw;
  ctx.strokeStyle = 'rgba(44,38,31,0.62)';
  ctx.beginPath();
  ctx.moveTo(x - s * 0.7, y + s * 0.12);
  ctx.quadraticCurveTo(x - s * 0.1, y - s * 0.55, x + s * 0.7, y + s * 0.1);
  ctx.stroke();
  ctx.lineWidth = lw * 0.7;
  ctx.strokeStyle = 'rgba(44,38,31,0.38)';
  ctx.beginPath();
  ctx.moveTo(x + s * 0.12, y - s * 0.16);
  ctx.lineTo(x + s * 0.3, y + s * 0.06);
  ctx.moveTo(x + s * 0.32, y - s * 0.08);
  ctx.lineTo(x + s * 0.46, y + s * 0.08);
  ctx.stroke();
}

export function drawTree(ctx: CanvasRenderingContext2D, x: number, y: number, s: number): void {
  ctx.strokeStyle = 'rgba(58,48,34,0.7)';
  ctx.lineWidth = s * 0.22;
  ctx.beginPath();
  ctx.moveTo(x, y + s * 0.9);
  ctx.lineTo(x, y);
  ctx.stroke();
  ctx.fillStyle = 'rgba(66,78,52,0.72)';
  ctx.beginPath();
  ctx.arc(x, y - s * 0.15, s * 0.62, 0, Math.PI * 2);
  ctx.arc(x - s * 0.45, y + s * 0.2, s * 0.42, 0, Math.PI * 2);
  ctx.arc(x + s * 0.45, y + s * 0.18, s * 0.42, 0, Math.PI * 2);
  ctx.fill();
}

export function paintIsland(isl: IslandStatic, regions: RegionStatic[]): IslandArt {
  const tg = isl.terrain;
  const hBytes = decode(tg.height);
  const mBytes = decode(tg.moisture);
  const worldW = tg.w * tg.cell;
  const worldH = tg.h * tg.cell;
  const texScale = Math.min(TEX_SCALE, 2048 / worldW);
  const W = Math.ceil(worldW * texScale);
  const H = Math.ceil(worldH * texScale);
  const texX = tg.originX;
  const texY = tg.originY;

  // 高度/湿度（-1..1 / 0..1）
  const hf = new Float32Array(tg.w * tg.h);
  const mf = new Float32Array(tg.w * tg.h);
  for (let k = 0; k < hf.length; k++) {
    hf[k] = (hBytes[k] - 128) / 127;
    mf[k] = mBytes[k] / 255;
  }
  // 光照（左上来光）
  const lit = new Float32Array(tg.w * tg.h);
  for (let j = 1; j < tg.h - 1; j++) {
    for (let i = 1; i < tg.w - 1; i++) {
      const k = j * tg.w + i;
      const dx = Math.max(0, hf[k + 1]) - Math.max(0, hf[k - 1]);
      const dy = Math.max(0, hf[k + tg.w]) - Math.max(0, hf[k - tg.w]);
      lit[k] = Math.max(-1, Math.min(1, (dx + dy) * 0.707 * 7));
    }
  }

  const seaCv = document.createElement('canvas');
  seaCv.width = W;
  seaCv.height = H;
  const landCv = document.createElement('canvas');
  landCv.width = W;
  landCv.height = H;
  const seaImg = seaCv.getContext('2d')!.createImageData(W, H);
  const landImg = landCv.getContext('2d')!.createImageData(W, H);
  const sp = seaImg.data;
  const lp = landImg.data;
  const inv = 1 / (tg.cell * texScale);
  for (let y = 0; y < H; y++) {
    const gy = y * inv;
    const j0 = Math.min(tg.h - 2, Math.floor(gy));
    const fy = gy - j0;
    for (let x = 0; x < W; x++) {
      const gx = x * inv;
      const i0 = Math.min(tg.w - 2, Math.floor(gx));
      const fx = gx - i0;
      const k = j0 * tg.w + i0;
      const a = (1 - fx) * (1 - fy);
      const b = fx * (1 - fy);
      const c = (1 - fx) * fy;
      const d = fx * fy;
      const h = hf[k] * a + hf[k + 1] * b + hf[k + tg.w] * c + hf[k + tg.w + 1] * d;
      const o = (y * W + x) * 4;
      if (h <= 0) {
        // 浅海：极淡花青，越近岸越明显
        const t = Math.max(0, Math.min(1, (h + 0.45) / 0.45));
        sp[o] = 146;
        sp[o + 1] = 170;
        sp[o + 2] = 170;
        sp[o + 3] = Math.round(t * t * 78);
        if (h < -0.08) continue; // 陆地色向外多铺一点，裁剪时不留缝
      }
      const n = hash2(x, y) - 0.5;
      const m = mf[k] * a + mf[k + 1] * b + mf[k + tg.w] * c + mf[k + tg.w + 1] * d;
      const l = lit[k] * a + lit[k + 1] * b + lit[k + tg.w] * c + lit[k + tg.w + 1] * d;
      const e = Math.max(0, Math.min(1, h));
      // 浅绛：低地淡赭 → 丘陵赭石 → 高山花青灰
      let r: number;
      let g: number;
      let bl: number;
      if (e < 0.3) {
        const t = e / 0.3;
        r = 233 - 10 * t;
        g = 214 - 16 * t;
        bl = 168 - 18 * t;
      } else if (e < 0.6) {
        const t = (e - 0.3) / 0.3;
        r = 223 - 22 * t;
        g = 198 - 30 * t;
        bl = 150 - 28 * t;
      } else {
        const t = Math.min(1, (e - 0.6) / 0.35);
        r = 201 - 52 * t;
        g = 168 - 6 * t;
        bl = 122 + 32 * t;
      }
      // 湿润低地偏草绿（林地、沼泽）
      const wet = Math.max(0, m - 0.48) * 1.5 * (1 - e * 0.8);
      r -= 34 * wet;
      g -= 8 * wet;
      bl -= 34 * wet;
      // 海岸一圈略深（岸边晕）
      if (h < 0.04) {
        r -= 14;
        g -= 16;
        bl -= 16;
      }
      const shade = 1 + l * 0.24 + n * 0.04;
      lp[o] = Math.max(0, Math.min(255, r * shade));
      lp[o + 1] = Math.max(0, Math.min(255, g * shade));
      lp[o + 2] = Math.max(0, Math.min(255, bl * shade));
      lp[o + 3] = 255;
    }
  }
  seaCv.getContext('2d')!.putImageData(seaImg, 0, 0);
  landCv.getContext('2d')!.putImageData(landImg, 0, 0);

  const tex = document.createElement('canvas');
  tex.width = W;
  tex.height = H;
  const ctx = tex.getContext('2d')!;
  const coastPath = coastPathOf(isl);
  const toTex = () => ctx.setTransform(texScale, 0, 0, texScale, -texX * texScale, -texY * texScale);

  // 1) 浅海晕 + 海岸晕线（只在海里）
  ctx.drawImage(seaCv, 0, 0);
  {
    const rings = document.createElement('canvas');
    rings.width = W;
    rings.height = H;
    const rc = rings.getContext('2d')!;
    rc.setTransform(texScale, 0, 0, texScale, -texX * texScale, -texY * texScale);
    rc.lineJoin = 'round';
    const ringDefs = isl.kind === 'main' ? [44, 27, 14] : [26, 15, 8];
    const alphas = [0.2, 0.3, 0.42];
    ringDefs.forEach((dist, idx) => {
      rc.globalCompositeOperation = 'source-over';
      rc.strokeStyle = `rgba(63,91,107,${alphas[idx]})`;
      rc.lineWidth = dist * 2;
      rc.stroke(coastPath);
      rc.globalCompositeOperation = 'destination-out';
      rc.lineWidth = dist * 2 - 2.2;
      rc.stroke(coastPath);
    });
    rc.globalCompositeOperation = 'destination-out';
    rc.fill(coastPath);
    ctx.drawImage(rings, 0, 0);
  }

  // 2) 陆地晕染（裁到海岸线内）
  ctx.save();
  toTex();
  ctx.clip(coastPath);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(landCv, 0, 0);
  ctx.restore();

  // 3) 河流
  ctx.save();
  toTex();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const rv of isl.rivers) {
    const p = new Path2D();
    p.moveTo(rv[0], rv[1]);
    for (let i = 2; i < rv.length; i += 2) p.lineTo(rv[i], rv[i + 1]);
    ctx.strokeStyle = 'rgba(63,91,107,0.18)';
    ctx.lineWidth = 6;
    ctx.stroke(p);
    ctx.strokeStyle = 'rgba(52,78,92,0.75)';
    ctx.lineWidth = 2.1;
    ctx.stroke(p);
  }
  ctx.restore();

  // 4) 丘陵与林木
  ctx.save();
  toTex();
  const hl = isl.glyphs.hills;
  ctx.lineCap = 'round';
  for (let i = 0; i < hl.length; i += 3) drawHill(ctx, hl[i], hl[i + 1], hl[i + 2], 1.1);
  const tr = isl.glyphs.trees;
  for (let i = 0; i < tr.length; i += 2) drawTree(ctx, tr[i], tr[i + 1], 3.2 + hash2(tr[i], tr[i + 1]) * 1.8);
  ctx.restore();

  // 5) 山形
  const mt = isl.glyphs.mountains;
  const mountains: Mountain[] = [];
  for (let i = 0; i < mt.length; i += 3) mountains.push({ x: mt[i], y: mt[i + 1], s: mt[i + 2] });
  mountains.sort((p, q) => p.y - q.y);
  ctx.save();
  toTex();
  for (const m of mountains) drawMountain(ctx, m.x, m.y, m.s, 1.25);
  ctx.restore();

  // 6) 海岸墨线
  ctx.save();
  toTex();
  ctx.lineJoin = 'round';
  ctx.strokeStyle = 'rgba(44,38,31,0.14)';
  ctx.lineWidth = 5.5;
  ctx.stroke(coastPath);
  ctx.strokeStyle = 'rgba(44,38,31,0.88)';
  ctx.lineWidth = 1.9;
  ctx.stroke(coastPath);
  ctx.restore();

  // 区域多边形（世界坐标）
  const regionPaths = new Map<string, Path2D>();
  const borderPath = new Path2D();
  for (const r of regions) {
    const p = new Path2D();
    p.moveTo(r.poly[0], r.poly[1]);
    for (let i = 2; i < r.poly.length; i += 2) p.lineTo(r.poly[i], r.poly[i + 1]);
    p.closePath();
    regionPaths.set(r.id, p);
    borderPath.addPath(p);
  }

  return {
    island: isl,
    tex,
    texX,
    texY,
    texScale,
    coastPath,
    regionPaths,
    borderPath,
    mountains,
    trees: new Float32Array(isl.glyphs.trees),
    bbox: { minX: texX, minY: texY, maxX: texX + worldW, maxY: texY + worldH },
  };
}
