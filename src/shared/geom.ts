// 几何工具：方位、多边形、等值线。前后端共用。
import { DIRS, type Dir8, type Vec2 } from './types.ts';

/** 世界坐标 y 轴朝下：北 = -y */
export function dirFromVec(dx: number, dy: number): Dir8 {
  const ang = Math.atan2(dy, dx); // 0=东，π/2=南
  const deg = ((ang * 180) / Math.PI + 360) % 360;
  const idx = Math.round(deg / 45) % 8; // 0=E,1=SE,2=S,3=SW,4=W,5=NW,6=N,7=NE
  const order: Dir8[] = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
  return order[idx];
}

export function dirAngle(dir: Dir8): number {
  const order: Dir8[] = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'];
  return (order.indexOf(dir) * Math.PI) / 4;
}

export function dirVec(dir: Dir8): Vec2 {
  const a = dirAngle(dir);
  return { x: Math.cos(a), y: Math.sin(a) };
}

export function isDir(s: string): s is Dir8 {
  return (DIRS as readonly string[]).includes(s);
}

export function angleDiff(a: number, b: number): number {
  let d = Math.abs(a - b) % (Math.PI * 2);
  if (d > Math.PI) d = Math.PI * 2 - d;
  return d;
}

export function dist(a: Vec2, b: Vec2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpVec(a: Vec2, b: Vec2, t: number): Vec2 {
  return { x: lerp(a.x, b.x, t), y: lerp(a.y, b.y, t) };
}

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function pointInPoly(x: number, y: number, poly: number[]): boolean {
  let inside = false;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = poly[i * 2];
    const yi = poly[i * 2 + 1];
    const xj = poly[j * 2];
    const yj = poly[j * 2 + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

export function polyArea(poly: number[]): number {
  let a = 0;
  const n = poly.length / 2;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    a += poly[j * 2] * poly[i * 2 + 1] - poly[i * 2] * poly[j * 2 + 1];
  }
  return a / 2;
}

/** 用半平面 (p-m)·n <= 0 裁剪凸多边形（Voronoi 用） */
export function clipHalfPlane(poly: Vec2[], m: Vec2, n: Vec2): Vec2[] {
  const out: Vec2[] = [];
  const side = (p: Vec2) => (p.x - m.x) * n.x + (p.y - m.y) * n.y;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const sa = side(a);
    const sb = side(b);
    if (sa <= 0) out.push(a);
    if ((sa <= 0) !== (sb <= 0)) {
      const t = sa / (sa - sb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}

/** Chaikin 平滑（闭合多边形） */
export function chaikin(pts: Vec2[], iterations: number): Vec2[] {
  let cur = pts;
  for (let it = 0; it < iterations; it++) {
    const next: Vec2[] = [];
    for (let i = 0; i < cur.length; i++) {
      const a = cur[i];
      const b = cur[(i + 1) % cur.length];
      next.push({ x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 });
      next.push({ x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 });
    }
    cur = next;
  }
  return cur;
}

/** Ramer–Douglas–Peucker 简化（闭合多边形按开放折线处理，首尾保留） */
export function simplify(pts: Vec2[], eps: number): Vec2[] {
  if (pts.length < 4) return pts;
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const stack: [number, number][] = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop()!;
    const a = pts[s];
    const b = pts[e];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1e-9;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const p = pts[i];
      const d = Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > eps && idx > 0) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

export function flatten(pts: Vec2[], round = 1): number[] {
  const out: number[] = [];
  const f = 10 ** round;
  for (const p of pts) out.push(Math.round(p.x * f) / f, Math.round(p.y * f) / f);
  return out;
}

export function unflatten(flat: number[]): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < flat.length; i += 2) out.push({ x: flat[i], y: flat[i + 1] });
  return out;
}

/**
 * 等值线（marching squares）。grid 为 w*h 的值，返回闭合多边形（网格坐标）。
 * 要求网格边界一圈都低于阈值（调用方负责留边），这样所有等值线都闭合。
 */
export function contours(grid: ArrayLike<number>, w: number, h: number, level: number): Vec2[][] {
  const v = (i: number, j: number) => grid[j * w + i];
  // 边的交点：水平边 (i,j)-(i+1,j) 编号 key = (j*w+i)*2；竖直边 (i,j)-(i,j+1) 编号 key = (j*w+i)*2+1
  const pointOf = (key: number): Vec2 => {
    const cellIdx = key >> 1;
    const i = cellIdx % w;
    const j = (cellIdx - i) / w;
    if ((key & 1) === 0) {
      const a = v(i, j);
      const b = v(i + 1, j);
      const t = (level - a) / (b - a);
      return { x: i + t, y: j };
    }
    const a = v(i, j);
    const b = v(i, j + 1);
    const t = (level - a) / (b - a);
    return { x: i, y: j + t };
  };
  const adj = new Map<number, number[]>();
  const link = (a: number, b: number) => {
    let la = adj.get(a);
    if (!la) adj.set(a, (la = []));
    la.push(b);
    let lb = adj.get(b);
    if (!lb) adj.set(b, (lb = []));
    lb.push(a);
  };
  for (let j = 0; j < h - 1; j++) {
    for (let i = 0; i < w - 1; i++) {
      const tl = v(i, j) > level ? 1 : 0;
      const tr = v(i + 1, j) > level ? 1 : 0;
      const br = v(i + 1, j + 1) > level ? 1 : 0;
      const bl = v(i, j + 1) > level ? 1 : 0;
      const c = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (c === 0 || c === 15) continue;
      const top = (j * w + i) * 2;
      const bottom = ((j + 1) * w + i) * 2;
      const left = (j * w + i) * 2 + 1;
      const right = (j * w + i + 1) * 2 + 1;
      switch (c) {
        case 1:
        case 14:
          link(left, bottom);
          break;
        case 2:
        case 13:
          link(bottom, right);
          break;
        case 3:
        case 12:
          link(left, right);
          break;
        case 4:
        case 11:
          link(top, right);
          break;
        case 6:
        case 9:
          link(top, bottom);
          break;
        case 7:
        case 8:
          link(left, top);
          break;
        case 5:
        case 10: {
          const center = (v(i, j) + v(i + 1, j) + v(i + 1, j + 1) + v(i, j + 1)) / 4 > level;
          if ((c === 5) === center) {
            link(left, top);
            link(bottom, right);
          } else {
            link(left, bottom);
            link(top, right);
          }
          break;
        }
      }
    }
  }
  const visited = new Set<number>();
  const result: Vec2[][] = [];
  for (const start of adj.keys()) {
    if (visited.has(start)) continue;
    const ring: number[] = [start];
    visited.add(start);
    let prev = -1;
    let cur = start;
    for (;;) {
      const nbrs = adj.get(cur)!;
      let next = -1;
      for (const n of nbrs) {
        if (n !== prev && !visited.has(n)) {
          next = n;
          break;
        }
      }
      if (next === -1) break;
      visited.add(next);
      ring.push(next);
      prev = cur;
      cur = next;
    }
    if (ring.length >= 3) result.push(ring.map(pointOf));
  }
  return result;
}
