// 主渲染：三级语义缩放（群岛版图 → 岛屿 → 人物），古舆图风格。
import { SEAT_META } from '../../shared/catalog.ts';
import {
  SEAT_IDS,
  type Character,
  type Expedition,
  type GameEvent,
  type SeatId,
  type Vec2,
} from '../../shared/types.ts';
import type { Store } from '../store.ts';
import type { Camera } from './camera.ts';
import { activeFx, drawFx, spawnFx, type ActiveFx } from './fx.ts';
import {
  boat,
  compassRose,
  crossedBlades,
  guardianIcon,
  makeCloudSprite,
  pirateFlag,
  ruinsIcon,
  scrollIcon,
  seal,
  settlementIcon,
  text,
  volcanoSmoke,
  vtext,
} from './glyphs.ts';
import { PAL, SEAL_CHAR, rgba, smoothstep } from './palette.ts';
import { drawMountain, paintIsland, type IslandArt } from './terrain.ts';

export interface HitTarget {
  x: number;
  y: number;
  r: number;
  kind: 'seat' | 'settlement' | 'expedition' | 'merchant' | 'threat' | 'island' | 'char';
  id: string;
}

interface Placed {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export const ZOOM_ISLAND = 0.42;
export const ZOOM_CLOSE = 2.1;

export class Renderer {
  ctx: CanvasRenderingContext2D;
  dpr = 1;
  arts = new Map<string, IslandArt>();
  hits: HitTarget[] = [];
  private seaPattern: CanvasPattern | null = null;
  private seaTile!: HTMLCanvasElement;
  private grainPattern: CanvasPattern | null = null;
  private clouds: HTMLCanvasElement[] = [];
  private fx: ActiveFx[] = [];
  private placed: Placed[] = [];
  private fogAlpha = new Map<string, number>();
  private shipAnim = new Map<string, { from: Vec2; to: Vec2; t0: number }>();
  focusSeat: SeatId | null = null;
  worldAlpha = 1;
  islandAlpha = 0;
  closeAlpha = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private cam: Camera,
    private store: Store,
  ) {
    this.ctx = canvas.getContext('2d', { alpha: false })!;
    this.makeTextures();
  }

  buildArt(): void {
    this.arts.clear();
    const map = this.store.map;
    for (const isl of map.islands) {
      this.arts.set(isl.id, paintIsland(isl, isl.regionIds.map((id) => map.regions[id])));
    }
  }

  resize(): void {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(2, window.devicePixelRatio || 1);
    this.canvas.width = Math.round(rect.width * this.dpr);
    this.canvas.height = Math.round(rect.height * this.dpr);
    this.cam.vw = rect.width;
    this.cam.vh = rect.height;
  }

  private makeTextures(): void {
    // 海水纹
    const tw = 180;
    const th = 90;
    const sea = document.createElement('canvas');
    sea.width = tw;
    sea.height = th;
    const sc = sea.getContext('2d')!;
    sc.strokeStyle = 'rgba(63,91,107,0.13)';
    sc.lineWidth = 1.1;
    const R = 26;
    for (let row = -1; row < 4; row++) {
      for (let col = -1; col < 5; col++) {
        const cx = col * (tw / 3.5) + (row % 2 ? tw / 7 : 0);
        const cy = row * (th / 3) + 18;
        for (let k = 0; k < 3; k++) {
          sc.beginPath();
          sc.arc(cx, cy, R - k * 8, Math.PI * 1.08, Math.PI * 1.92);
          sc.stroke();
        }
      }
    }
    this.seaTile = sea;
    this.seaPattern = this.ctx.createPattern(sea, 'repeat');
    // 纸纹
    const g = document.createElement('canvas');
    g.width = 256;
    g.height = 256;
    const gc = g.getContext('2d')!;
    const img = gc.createImageData(256, 256);
    let seed = 1234567;
    const rnd = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };
    for (let i = 0; i < img.data.length; i += 4) {
      const v = 200 + rnd() * 55;
      img.data[i] = v;
      img.data[i + 1] = v - 6;
      img.data[i + 2] = v - 16;
      img.data[i + 3] = 255;
    }
    gc.putImageData(img, 0, 0);
    gc.strokeStyle = 'rgba(120,96,60,0.12)';
    for (let i = 0; i < 70; i++) {
      gc.lineWidth = 0.5 + rnd();
      gc.beginPath();
      const x = rnd() * 256;
      const y = rnd() * 256;
      gc.moveTo(x, y);
      gc.quadraticCurveTo(x + rnd() * 30 - 15, y + rnd() * 30 - 15, x + rnd() * 50 - 25, y + rnd() * 50 - 25);
      gc.stroke();
    }
    this.grainPattern = this.ctx.createPattern(g, 'repeat');
    this.clouds = [11, 23, 37, 51].map((s) => makeCloudSprite(s));
  }

  // ───────────── 主循环 ─────────────

  frame(now: number): void {
    const { ctx, cam } = this;
    const z = cam.zoom;
    this.worldAlpha = 1 - smoothstep(ZOOM_ISLAND * 0.75, ZOOM_ISLAND * 1.25, z);
    this.islandAlpha = smoothstep(ZOOM_ISLAND * 0.75, ZOOM_ISLAND * 1.25, z);
    this.closeAlpha = smoothstep(ZOOM_CLOSE * 0.8, ZOOM_CLOSE * 1.1, z);
    this.hits = [];
    this.placed = [];

    // 新事件 → 动效
    while (this.store.fxQueue.length) {
      const e = this.store.fxQueue.shift()!;
      const f = spawnFx(e, now);
      if (f) this.fx.push(f);
    }

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    this.drawSea(now);
    this.drawFrame();
    this.drawIslands();
    if (z > 1.3) this.drawCrispInk();
    this.drawTerritory();
    this.drawFog(now);
    this.drawRoutes(now);
    this.drawFeatures(now);
    this.drawSettlements();
    this.drawShips(now);
    this.drawCharacters(now);
    this.drawWorldLayer();
    this.fx = activeFx(this.fx, now);
    drawFx(ctx, this.fx, now, (p) => this.cam.toScreen(p), z);
    this.drawPaperOverlay();
  }

  private worldTransform(): void {
    const { cam } = this;
    this.ctx.setTransform(
      this.dpr * cam.zoom,
      0,
      0,
      this.dpr * cam.zoom,
      this.dpr * (cam.vw / 2 - cam.x * cam.zoom),
      this.dpr * (cam.vh / 2 - cam.y * cam.zoom),
    );
  }

  private screenTransform(): void {
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  private visible(b: { minX: number; minY: number; maxX: number; maxY: number }): boolean {
    const a = this.cam.toWorld(0, 0);
    const c = this.cam.toWorld(this.cam.vw, this.cam.vh);
    return !(b.maxX < a.x || b.minX > c.x || b.maxY < a.y || b.minY > c.y);
  }

  private onScreen(p: Vec2, margin = 40): boolean {
    return p.x > -margin && p.y > -margin && p.x < this.cam.vw + margin && p.y < this.cam.vh + margin;
  }

  private tryPlace(x: number, y: number, w: number, h: number): boolean {
    const r = { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 };
    for (const p of this.placed) if (r.x0 < p.x1 && r.x1 > p.x0 && r.y0 < p.y1 && r.y1 > p.y0) return false;
    this.placed.push(r);
    return true;
  }

  private reserve(x: number, y: number, w: number, h: number): void {
    this.placed.push({ x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 });
  }

  // ───────────── 海与纸 ─────────────

  private drawSea(now: number): void {
    const { ctx, cam } = this;
    ctx.fillStyle = PAL.sea;
    ctx.fillRect(0, 0, cam.vw, cam.vh);
    if (this.seaPattern) {
      const s = 0.55 + Math.min(1.2, cam.zoom) * 0.55;
      const ox = (-cam.x * cam.zoom) % (this.seaTile.width * s);
      const oy = (-cam.y * cam.zoom) % (this.seaTile.height * s);
      const drift = Math.sin(now * 0.0004) * 3;
      this.seaPattern.setTransform(new DOMMatrix().translateSelf(ox + drift, oy).scaleSelf(s, s));
      ctx.fillStyle = this.seaPattern;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
    }
  }

  private drawPaperOverlay(): void {
    const { ctx, cam } = this;
    this.screenTransform();
    if (this.grainPattern) {
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      ctx.globalAlpha = 0.16;
      ctx.fillStyle = this.grainPattern;
      ctx.fillRect(0, 0, cam.vw, cam.vh);
      ctx.restore();
    }
    const g = ctx.createRadialGradient(cam.vw / 2, cam.vh / 2, Math.min(cam.vw, cam.vh) * 0.35, cam.vw / 2, cam.vh / 2, Math.max(cam.vw, cam.vh) * 0.75);
    g.addColorStop(0, 'rgba(120,88,50,0)');
    g.addColorStop(1, 'rgba(110,80,45,0.22)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, cam.vw, cam.vh);
  }

  private drawFrame(): void {
    const { ctx, cam } = this;
    const b = this.store.map.bounds;
    const a = Math.max(0.25, this.worldAlpha);
    const tl = cam.toScreen({ x: b.minX, y: b.minY });
    const br = cam.toScreen({ x: b.maxX, y: b.maxY });
    ctx.save();
    ctx.globalAlpha = a;
    ctx.strokeStyle = PAL.ink;
    ctx.lineWidth = 2.2;
    ctx.strokeRect(tl.x, tl.y, br.x - tl.x, br.y - tl.y);
    ctx.lineWidth = 0.9;
    const inset = 7;
    ctx.strokeRect(tl.x + inset, tl.y + inset, br.x - tl.x - inset * 2, br.y - tl.y - inset * 2);
    // 刻度
    ctx.lineWidth = 1;
    const step = 400 * cam.zoom;
    if (step > 12) {
      ctx.beginPath();
      for (let x = tl.x + step; x < br.x - 4; x += step) {
        ctx.moveTo(x, tl.y);
        ctx.lineTo(x, tl.y + inset);
        ctx.moveTo(x, br.y);
        ctx.lineTo(x, br.y - inset);
      }
      for (let y = tl.y + step; y < br.y - 4; y += step) {
        ctx.moveTo(tl.x, y);
        ctx.lineTo(tl.x + inset, y);
        ctx.moveTo(br.x, y);
        ctx.lineTo(br.x - inset, y);
      }
      ctx.stroke();
    }
    ctx.restore();
    // 题签与罗盘
    const sz = Math.max(110, 560 * cam.zoom);
    if (this.worldAlpha > 0.05) {
      const tx = tl.x + 40 * cam.zoom + sz * 0.22;
      const ty = tl.y + 70 * cam.zoom + sz * 0.5;
      ctx.save();
      ctx.globalAlpha = a;
      ctx.fillStyle = 'rgba(246,238,220,0.92)';
      ctx.strokeStyle = PAL.ink;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(tx - sz * 0.17, ty - sz * 0.62, sz * 0.34, sz * 1.24, sz * 0.03);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      vtext(ctx, '零号群岛舆图', tx, ty - sz * 0.05, sz * 0.15, PAL.ink, a);
      seal(ctx, tx, ty + sz * 0.5, sz * 0.13, PAL.vermilion, '一', a);
      compassRose(ctx, br.x - 150 * cam.zoom, br.y - 170 * cam.zoom, 100 * cam.zoom, a * 0.9);
    }
  }

  // ───────────── 岛屿 ─────────────

  private drawIslands(): void {
    const { ctx } = this;
    this.worldTransform();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    for (const art of this.arts.values()) {
      if (!this.visible(art.bbox)) continue;
      ctx.drawImage(art.tex, art.texX, art.texY, art.tex.width / art.texScale, art.tex.height / art.texScale);
    }
    // 任何缩放下海岸都要有清楚的墨线（屏幕宽度恒定）
    if (this.cam.zoom < 1.3) {
      ctx.lineJoin = 'round';
      for (const art of this.arts.values()) {
        if (!this.visible(art.bbox)) continue;
        ctx.strokeStyle = 'rgba(44,38,31,0.85)';
        ctx.lineWidth = 1.25 / this.cam.zoom;
        ctx.stroke(art.coastPath);
      }
    }
    this.screenTransform();
  }

  /** 放大后用矢量重描海岸与山形，保持笔触锐利 */
  private drawCrispInk(): void {
    const { ctx, cam } = this;
    const a = smoothstep(1.3, 1.9, cam.zoom);
    this.worldTransform();
    ctx.save();
    ctx.globalAlpha = a;
    const tlw = cam.toWorld(-60, -60);
    const brw = cam.toWorld(cam.vw + 60, cam.vh + 60);
    for (const art of this.arts.values()) {
      if (!this.visible(art.bbox)) continue;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(44,38,31,0.9)';
      ctx.lineWidth = 1.6 / cam.zoom + 0.6;
      ctx.stroke(art.coastPath);
      for (const m of art.mountains) {
        if (m.x < tlw.x || m.x > brw.x || m.y < tlw.y || m.y > brw.y) continue;
        drawMountain(ctx, m.x, m.y, m.s, Math.max(0.5, 1.3 / cam.zoom + 0.5));
      }
    }
    ctx.restore();
    this.screenTransform();
  }

  // ───────────── 势力疆界、区域界线、迷雾 ─────────────

  private factionColor(factionId: string | undefined): string | null {
    if (!factionId) return null;
    const f = this.store.state.factions[factionId];
    if (!f) return null;
    if (f.seat) return SEAT_META[f.seat].color;
    return '#8a7a62';
  }

  private drawTerritory(): void {
    const { ctx, cam } = this;
    const s = this.store.state;
    this.worldTransform();
    // 区域虚线
    if (this.islandAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = this.islandAlpha * 0.55;
      ctx.strokeStyle = PAL.ink;
      ctx.lineWidth = 1 / cam.zoom;
      ctx.setLineDash([1.5 / cam.zoom, 4 / cam.zoom]);
      for (const art of this.arts.values()) {
        if (!this.visible(art.bbox) || art.island.kind !== 'main') continue;
        ctx.save();
        ctx.clip(art.coastPath);
        ctx.stroke(art.borderPath);
        ctx.restore();
      }
      ctx.restore();
    }
    // 控制区晕染
    const byIsland = new Map<string, { regionId: string; color: string }[]>();
    for (const st of Object.values(s.settlements)) {
      const color = this.factionColor(st.factionId);
      if (!color) continue;
      const list = byIsland.get(st.islandId) ?? [];
      list.push({ regionId: st.regionId, color });
      byIsland.set(st.islandId, list);
    }
    for (const [islandId, list] of byIsland) {
      const art = this.arts.get(islandId);
      if (!art || !this.visible(art.bbox)) continue;
      ctx.save();
      ctx.clip(art.coastPath);
      for (const { regionId, color } of list) {
        const p = art.regionPaths.get(regionId);
        if (!p) continue;
        ctx.fillStyle = rgba(color, 0.2 + this.worldAlpha * 0.12);
        ctx.fill(p);
        ctx.strokeStyle = rgba(color, 0.85);
        ctx.lineWidth = 2.2 / cam.zoom;
        ctx.setLineDash([6 / cam.zoom, 3 / cam.zoom]);
        ctx.stroke(p);
        ctx.setLineDash([]);
      }
      ctx.restore();
    }
    this.screenTransform();
  }

  private drawFog(now: number): void {
    const { ctx, cam } = this;
    const persp = this.store.perspective;
    const s = this.store.state;
    const seat = persp === 'dm' ? null : s.seats[persp];
    // 迷雾目标透明度（视角切换、发现新岛时淡入淡出）
    for (const isl of this.store.map.islands) {
      const known = !seat || (seat.knowledge[isl.id]?.level ?? 0) >= 3;
      const target = known ? 0 : 1;
      const cur = this.fogAlpha.get(isl.id) ?? target;
      this.fogAlpha.set(isl.id, cur + (target - cur) * 0.06);
    }
    if (!seat) {
      // 上帝视角：不遮挡，仅在每岛上留极淡的水汽
      for (const isl of this.store.map.islands) if ((this.fogAlpha.get(isl.id) ?? 0) > 0.01) this.drawCloudBank(isl.id, this.fogAlpha.get(isl.id)!, now);
      return;
    }
    // 已知岛上未踏勘区域：薄雾
    const explored = new Set(seat.explored);
    this.worldTransform();
    ctx.save();
    for (const art of this.arts.values()) {
      const isl = art.island;
      if (!this.visible(art.bbox)) continue;
      if ((seat.knowledge[isl.id]?.level ?? 0) < 3) continue;
      ctx.save();
      ctx.clip(art.coastPath);
      for (const rid of isl.regionIds) {
        if (explored.has(rid)) continue;
        const p = art.regionPaths.get(rid);
        if (!p) continue;
        ctx.fillStyle = 'rgba(244,238,224,0.72)';
        ctx.fill(p);
      }
      ctx.restore();
    }
    ctx.restore();
    this.screenTransform();
    for (const isl of this.store.map.islands) {
      const a = this.fogAlpha.get(isl.id) ?? 0;
      if (a > 0.01) this.drawCloudBank(isl.id, a, now);
    }
    // 方位线索：从本岛画一条指向传闻方位的虚线
    const home = this.store.map.islands.find((i) => i.id === seat.homeIslandId)!;
    const hs = cam.toScreen(home.center);
    for (const isl of this.store.map.islands) {
      const k = seat.knowledge[isl.id];
      if (!k || k.level === 0 || k.level >= 3 || !k.bearing) continue;
      const ang = ['E', 'SE', 'S', 'SW', 'W', 'NW', 'N', 'NE'].indexOf(k.bearing) * (Math.PI / 4);
      const len = 900 * cam.zoom;
      const ex = hs.x + Math.cos(ang) * len;
      const ey = hs.y + Math.sin(ang) * len;
      ctx.save();
      ctx.strokeStyle = rgba(seat.color, 0.6);
      ctx.setLineDash([6, 6]);
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(hs.x + Math.cos(ang) * 520 * cam.zoom, hs.y + Math.sin(ang) * 520 * cam.zoom);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
      text(ctx, `${k.level === 1 ? '传闻' : '方位'}：${isl.name}？`, ex, ey - 12, { size: 13, color: seat.color, weight: 700 });
    }
  }

  private drawCloudBank(islandId: string, alpha: number, now: number): void {
    const { ctx, cam } = this;
    const isl = this.store.map.islands.find((i) => i.id === islandId)!;
    const c = cam.toScreen(isl.center);
    const r = isl.radius * cam.zoom * 1.25;
    if (!this.onScreen(c, r * 1.6)) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    const g = ctx.createRadialGradient(c.x, c.y, r * 0.2, c.x, c.y, r * 1.25);
    g.addColorStop(0, 'rgba(246,241,229,0.98)');
    g.addColorStop(0.72, 'rgba(246,241,229,0.92)');
    g.addColorStop(1, 'rgba(246,241,229,0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(c.x, c.y, r * 1.25, 0, Math.PI * 2);
    ctx.fill();
    const n = isl.kind === 'main' ? 9 : 3;
    for (let i = 0; i < n; i++) {
      const sprite = this.clouds[(i + isl.id.charCodeAt(1)) % this.clouds.length];
      const ang = (i / n) * Math.PI * 2 + isl.id.charCodeAt(1);
      const rr = i === 0 ? 0 : r * (0.35 + ((i * 37) % 10) / 22);
      const drift = Math.sin(now * 0.00018 + i) * r * 0.05;
      const w = r * (isl.kind === 'main' ? 0.95 : 1.4);
      const h = w * 0.5;
      ctx.drawImage(sprite, c.x + Math.cos(ang) * rr - w / 2 + drift, c.y + Math.sin(ang) * rr * 0.75 - h / 2, w, h);
    }
    ctx.restore();
  }

  // ───────────── 地物与聚落 ─────────────

  private drawFeatures(now: number): void {
    const { ctx, cam } = this;
    const s = this.store.state;
    const a = this.islandAlpha;
    if (a < 0.02) return;
    const size = Math.max(12, Math.min(24, 12 + cam.zoom * 5));
    ctx.save();
    ctx.globalAlpha = a;
    const settledRegions = new Set(Object.values(s.settlements).map((x) => x.regionId));
    for (const r of Object.values(this.store.map.regions)) {
      if (!r.feature || r.feature === 'temple' || r.feature === 'harbor' || r.feature === 'pirate_cove') continue;
      if (!this.regionVisible(r.id)) continue;
      const off = settledRegions.has(r.id) ? { x: -size * 1.4, y: size * 0.6 } : { x: 0, y: 0 };
      const p = cam.toScreen(r.center);
      if (!this.onScreen(p)) continue;
      const x = p.x + off.x;
      const y = p.y + off.y;
      if (r.feature === 'ruins') {
        ruinsIcon(ctx, x, y, size);
        if ((s.ruins[r.id] ?? 0) <= 0) text(ctx, '已掘空', x, y + size * 0.9, { size: 10, color: PAL.inkSoft });
      } else if (r.feature === 'volcano') volcanoSmoke(ctx, x, y - size * 0.2, size * 1.4, now);
      else if (r.feature === 'spring') {
        ctx.strokeStyle = PAL.indigo;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        for (let k = 0; k < 3; k++) {
          ctx.moveTo(x - size * 0.3 + k * size * 0.3, y + size * 0.3);
          ctx.quadraticCurveTo(x - size * 0.45 + k * size * 0.3, y, x - size * 0.3 + k * size * 0.3, y - size * 0.35);
        }
        ctx.stroke();
      }
    }
    for (const th of Object.values(s.threats)) {
      if (!th.active || !this.regionVisible(th.regionId)) continue;
      const r = this.store.map.regions[th.regionId];
      const p = cam.toScreen(r.center);
      if (!this.onScreen(p)) continue;
      const x = p.x + size * 1.3;
      const y = p.y - size * 0.6;
      if (th.kind === 'pirates') pirateFlag(ctx, x, y, size);
      else guardianIcon(ctx, x, y, size * 0.9);
      this.hits.push({ x, y, r: size * 0.7, kind: 'threat', id: th.id });
      if (cam.zoom > 0.9 && this.tryPlace(x, y + size * 0.95, th.name.length * 11 + 30, 14))
        text(ctx, `${th.name}·${th.strength}`, x, y + size * 0.95, { size: 11, color: '#5a1e12' });
    }
    ctx.restore();
  }

  regionVisible(regionId: string): boolean {
    const persp = this.store.perspective;
    if (persp === 'dm') return true;
    return this.store.state.seats[persp].explored.includes(regionId);
  }

  private drawSettlements(): void {
    const { ctx, cam } = this;
    const s = this.store.state;
    const a = this.islandAlpha;
    if (a < 0.02) return;
    const size = Math.max(14, Math.min(30, 13 + cam.zoom * 7));
    ctx.save();
    ctx.globalAlpha = a;
    const list = Object.values(s.settlements).filter((x) => this.regionVisible(x.regionId));
    list.sort((p, q) => q.pop - p.pop);
    // 区域名（低优先级，先占位置的是人物与聚落，所以最后画）
    const regionLabels: [string, Vec2][] = [];
    for (const st of list) {
      const p = cam.toScreen(st.pos);
      if (!this.onScreen(p)) continue;
      const color = this.factionColor(st.factionId);
      settlementIcon(ctx, st.kind, p.x, p.y, size, color ? rgba(color, 0.85) : undefined);
      this.reserve(p.x, p.y, size * 1.3, size * 1.1);
      this.hits.push({ x: p.x, y: p.y, r: size * 0.7, kind: 'settlement', id: st.id });
      const label = cam.zoom > 1.0 ? `${st.name} · ${Math.round(st.pop)}人` : st.name;
      const ly = p.y + size * 0.78 + 7;
      const w = label.length * 12.5 + 8;
      if (this.tryPlace(p.x, ly, w, 15)) {
        text(ctx, label, p.x, ly, { size: 12.5, color: color ?? PAL.ink, weight: color ? 700 : 400 });
      }
      if (st.siege) crossedBlades(ctx, p.x + size * 0.7, p.y - size * 0.6, size * 0.5);
    }
    if (cam.zoom > 0.55) {
      for (const r of Object.values(this.store.map.regions)) {
        if (!this.regionVisible(r.id)) continue;
        const isl = this.arts.get(r.islandId);
        if (!isl || isl.island.kind !== 'main') {
          if (cam.zoom < 1) continue;
        }
        regionLabels.push([r.name, r.center]);
      }
      for (const [name, c] of regionLabels) {
        const p = cam.toScreen(c);
        if (!this.onScreen(p)) continue;
        const y = p.y - size * 0.95 - 6;
        if (this.tryPlace(p.x, y, name.length * 14 + 6, 16))
          text(ctx, name, p.x, y, { size: 14, color: 'rgba(92,52,24,0.9)', weight: 700, alpha: Math.min(1, (cam.zoom - 0.55) * 3) });
      }
    }
    ctx.restore();
  }

  // ───────────── 航线与船 ─────────────

  private shipPos(id: string, target: Vec2, now: number): Vec2 {
    const a = this.shipAnim.get(id);
    if (!a || a.to.x !== target.x || a.to.y !== target.y) {
      const from = a ? this.lerpShip(a, now) : target;
      this.shipAnim.set(id, { from, to: target, t0: now });
      return from;
    }
    return this.lerpShip(a, now);
  }

  private lerpShip(a: { from: Vec2; to: Vec2; t0: number }, now: number): Vec2 {
    const t = Math.min(1, (now - a.t0) / 2600);
    const e = t * t * (3 - 2 * t);
    return { x: a.from.x + (a.to.x - a.from.x) * e, y: a.from.y + (a.to.y - a.from.y) * e };
  }

  private drawRoutes(now: number): void {
    const { ctx, cam } = this;
    const s = this.store.state;
    const persp = this.store.perspective;
    // 席位之间的接触 / 盟约 / 战争（世界层）
    if (this.worldAlpha > 0.05) {
      ctx.save();
      ctx.globalAlpha = this.worldAlpha;
      const posOf = (seat: SeatId) => {
        const c = s.chars[s.seats[seat].charId];
        return cam.toScreen(c ? this.charWorldPos(c) : { x: 0, y: 0 });
      };
      const drawn = new Set<string>();
      for (const a of SEAT_IDS) {
        for (const b of Object.keys(s.seats[a].contacts) as SeatId[]) {
          const key = [a, b].sort().join('-');
          if (drawn.has(key)) continue;
          drawn.add(key);
          if (persp !== 'dm' && persp !== a && persp !== b) continue;
          const pa = posOf(a);
          const pb = posOf(b);
          const war = Object.values(s.wars).find((w) => w.status === 'active' && ((w.a === a && w.b === b) || (w.a === b && w.b === a)));
          const treaty = Object.values(s.treaties).find(
            (t) => t.status === 'active' && t.parties.includes(a) && t.parties.includes(b) && (persp === 'dm' || t.public || t.parties.includes(persp as SeatId)),
          );
          ctx.lineWidth = war ? 2.4 : treaty ? 2 : 1.2;
          ctx.setLineDash(war ? [10, 6] : treaty ? [] : [3, 6]);
          if (war) ctx.strokeStyle = rgba(PAL.vermilion, 0.85);
          else if (treaty) {
            const g = ctx.createLinearGradient(pa.x, pa.y, pb.x, pb.y);
            g.addColorStop(0, rgba(SEAT_META[a].color, 0.8));
            g.addColorStop(1, rgba(SEAT_META[b].color, 0.8));
            ctx.strokeStyle = g;
          } else ctx.strokeStyle = 'rgba(44,38,31,0.4)';
          ctx.beginPath();
          const mx = (pa.x + pb.x) / 2;
          const my = (pa.y + pb.y) / 2;
          const nx = -(pb.y - pa.y) * 0.12;
          const ny = (pb.x - pa.x) * 0.12;
          ctx.moveTo(pa.x, pa.y);
          ctx.quadraticCurveTo(mx + nx, my + ny, pb.x, pb.y);
          ctx.stroke();
          ctx.setLineDash([]);
          const cx = (pa.x + 2 * (mx + nx) + pb.x) / 4;
          const cy = (pa.y + 2 * (my + ny) + pb.y) / 4;
          if (war) crossedBlades(ctx, cx, cy, 14);
          else if (treaty) scrollIcon(ctx, cx, cy, 18, PAL.ink);
        }
      }
      ctx.restore();
    }
    // 远航航迹
    for (const e of Object.values(s.expeditions)) {
      if (e.status === 'home' || e.status === 'lost') continue;
      if (persp !== 'dm' && e.seat !== persp) continue;
      const color = e.seat ? SEAT_META[e.seat].color : '#8a7a62';
      const from = cam.toScreen(e.legFrom);
      const to = cam.toScreen(e.legTo);
      ctx.save();
      ctx.strokeStyle = rgba(color, 0.7);
      ctx.lineWidth = 1.6;
      ctx.setLineDash([5, 5]);
      ctx.lineDashOffset = -now * 0.01;
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.lineTo(to.x, to.y);
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawShips(now: number): void {
    const { ctx, cam } = this;
    const s = this.store.state;
    const persp = this.store.perspective;
    const size = Math.max(16, Math.min(30, 14 + cam.zoom * 8));
    for (const e of Object.values(s.expeditions)) {
      if (e.status === 'home' || e.status === 'lost') continue;
      if (persp !== 'dm' && e.seat !== persp) {
        // 他席船只：只有停在本席所知岛屿附近才看得见
        if (!(e.islandId && this.regionVisible(e.regionId ?? ''))) continue;
      }
      const wp = this.shipPos(e.id, e.pos, now);
      const p = cam.toScreen(wp);
      if (!this.onScreen(p)) continue;
      const color = e.seat ? SEAT_META[e.seat].color : '#8a7a62';
      const facing = Math.atan2(e.legTo.y - e.legFrom.y, e.legTo.x - e.legFrom.x);
      const bob = Math.sin(now * 0.003 + e.id.length) * 1.5;
      boat(ctx, p.x, p.y + bob, size, color, facing);
      this.hits.push({ x: p.x, y: p.y, r: size * 0.7, kind: 'expedition', id: e.id });
      if (this.islandAlpha > 0.3 || this.worldAlpha > 0.5) {
        const label = cam.zoom > 0.7 ? `${e.name}${e.status === 'resident' ? '（驻）' : ''}` : e.name.slice(0, 4);
        if (this.tryPlace(p.x, p.y + size * 0.6, label.length * 12 + 6, 14))
          text(ctx, label, p.x, p.y + size * 0.62, { size: 11.5, color, weight: 700 });
      }
    }
    for (const m of Object.values(s.merchants)) {
      const wp = this.shipPos(m.id, m.pos, now);
      const p = cam.toScreen(wp);
      if (!this.onScreen(p)) continue;
      const facing = Math.atan2(m.to.y - m.from.y, m.to.x - m.from.x);
      boat(ctx, p.x, p.y + Math.sin(now * 0.0025 + 3) * 1.5, size * 0.9, '#c9a46a', facing, 0.95);
      this.hits.push({ x: p.x, y: p.y, r: size * 0.7, kind: 'merchant', id: m.id });
      if (cam.zoom > 0.6 && this.tryPlace(p.x, p.y + size * 0.6, 70, 14)) text(ctx, `商船「${m.name}」`, p.x, p.y + size * 0.6, { size: 11, color: '#7a5a2a' });
    }
  }

  // ───────────── 人物 ─────────────

  charWorldPos(c: Character): Vec2 {
    const s = this.store.state;
    if (c.away && s.expeditions[c.away]) return s.expeditions[c.away].pos;
    if (c.settlementId && s.settlements[c.settlementId]) {
      const p = s.settlements[c.settlementId].pos;
      return { x: p.x + 16, y: p.y - 10 };
    }
    return this.store.map.regions[c.regionId]?.center ?? { x: 0, y: 0 };
  }

  private drawCharacters(now: number): void {
    const { ctx, cam } = this;
    const s = this.store.state;
    const persp = this.store.perspective;
    // 具名 NPC（近景）
    if (this.closeAlpha > 0.02) {
      ctx.save();
      ctx.globalAlpha = this.closeAlpha;
      const groups = new Map<string, Character[]>();
      for (const c of Object.values(s.chars)) {
        if (!c.alive || c.seat || !c.settlementId || c.away) continue;
        if (!this.regionVisible(c.regionId)) continue;
        const g = groups.get(c.settlementId) ?? [];
        g.push(c);
        groups.set(c.settlementId, g);
      }
      for (const [sid, list] of groups) {
        const st = s.settlements[sid];
        const base = cam.toScreen(st.pos);
        if (!this.onScreen(base, 120)) continue;
        list.forEach((c, i) => {
          const ang = Math.PI * 0.65 + i * 0.55;
          const x = base.x + Math.cos(ang) * 46;
          const y = base.y + Math.sin(ang) * 40;
          const fc = c.factionId ? this.factionColor(c.factionId) : null;
          ctx.beginPath();
          ctx.arc(x, y, 4.5, 0, Math.PI * 2);
          ctx.fillStyle = fc ?? '#6d5a40';
          ctx.fill();
          ctx.strokeStyle = '#f4ead2';
          ctx.lineWidth = 1.2;
          ctx.stroke();
          this.hits.push({ x, y, r: 7, kind: 'char', id: c.id });
          if (this.tryPlace(x + 4, y + 12, c.name.length * 11 + 34, 13))
            text(ctx, `${c.name}·${c.role}`, x + 4, y + 12, { size: 10.5, color: PAL.inkSoft });
        });
      }
      ctx.restore();
    }
    // 五家角色
    for (const seatId of SEAT_IDS) {
      const seat = s.seats[seatId];
      if (persp !== 'dm' && persp !== seatId) {
        const c0 = s.chars[seat.charId];
        if (!c0 || !this.regionVisible(c0.regionId)) continue;
      }
      const c = s.chars[seat.charId];
      if (!c) continue;
      const wp = this.shipPos(`char-${seatId}`, this.charWorldPos(c), now);
      const p = cam.toScreen(wp);
      if (!this.onScreen(p, 200)) continue;
      const meta = SEAT_META[seatId];
      const r = this.worldAlpha > 0.5 ? 8 : 12 + this.closeAlpha * 4;
      const thinking = seat.rt.status === 'thinking' || seat.rt.status === 'waiting';
      // 思考中：呼吸光圈
      if (thinking) {
        const k = (now % 1600) / 1600;
        ctx.save();
        ctx.strokeStyle = rgba(meta.color, 0.6 * (1 - k));
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r + 4 + k * 14, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      ctx.save();
      ctx.shadowColor = 'rgba(30,20,10,0.35)';
      ctx.shadowBlur = 6;
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = meta.color;
      ctx.fill();
      ctx.restore();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fbf3e2';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r + 1.6, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = PAL.ink;
      ctx.stroke();
      text(ctx, c.name.slice(0, 1), p.x, p.y + 0.5, { size: r * 1.05, color: '#fff9ee', halo: null, weight: 700 });
      this.reserve(p.x, p.y, r * 2.4, r * 2.4);
      this.hits.push({ x: p.x, y: p.y, r: r + 4, kind: 'seat', id: seatId });
      // 岛屿层：头顶一句“正在干嘛”
      if (this.islandAlpha > 0.05 && this.closeAlpha < 0.98) this.drawBubble(seatId, p, r, now, this.islandAlpha * (1 - this.closeAlpha));
      if (this.islandAlpha > 0.3) {
        const nm = `${c.name}（${meta.label}）`;
        text(ctx, nm, p.x, p.y + r + 11, { size: 12.5, color: meta.color, weight: 700, alpha: this.islandAlpha });
      }
    }
  }

  bubbleText(seatId: SeatId, now: number): { icon: string; line: string } {
    const s = this.store.state;
    const seat = s.seats[seatId];
    const live = this.store.live[seatId];
    const dots = '.'.repeat(1 + Math.floor((now / 400) % 3));
    switch (seat.rt.status) {
      case 'waiting':
        return { icon: '◔', line: `研墨${dots}` };
      case 'thinking': {
        const raw = (live?.text || live?.thinking || '').replace(/```[\s\S]*$/m, '').replace(/\s+/g, ' ').trim();
        const tail = raw.slice(-15);
        return { icon: '✎', line: tail ? `落笔：${tail}` : `落笔中${dots}` };
      }
      case 'submitted': {
        const acts = seat.lastIntent?.actions.map((a) => a.action) ?? [];
        return { icon: '✓', line: `已封缄 · ${acts.length} 条意图` };
      }
      case 'error':
        return { icon: '✗', line: `出错：${(seat.rt.error ?? '').slice(0, 12)}` };
      default: {
        const rc = seat.lastReceipt;
        if (s.phase === 'resolving') return { icon: '⚖', line: '裁判结算中' };
        if (rc && rc.private_delta.length) return { icon: '◇', line: rc.private_delta[rc.private_delta.length - 1].slice(0, 16) };
        return { icon: '·', line: '待命' };
      }
    }
  }

  private drawBubble(seatId: SeatId, p: Vec2, r: number, now: number, alpha: number): void {
    const { ctx } = this;
    const { icon, line } = this.bubbleText(seatId, now);
    const meta = SEAT_META[seatId];
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = `400 12.5px ${PAL.font}`;
    const label = `${icon} ${line}`;
    const w = ctx.measureText(label).width + 16;
    const h = 22;
    const x = p.x - w / 2;
    const y = p.y - r - h - 10;
    this.reserve(p.x, y + h / 2, w, h);
    ctx.fillStyle = 'rgba(251,246,234,0.94)';
    ctx.strokeStyle = rgba(meta.color, 0.9);
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 6);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(p.x - 5, y + h);
    ctx.lineTo(p.x, y + h + 6);
    ctx.lineTo(p.x + 5, y + h);
    ctx.closePath();
    ctx.fillStyle = 'rgba(251,246,234,0.94)';
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = PAL.ink;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, p.x, y + h / 2 + 0.5);
    ctx.restore();
  }

  // ───────────── 世界层：岛名、印章、进度环 ─────────────

  private drawWorldLayer(): void {
    const { ctx, cam } = this;
    const s = this.store.state;
    const persp = this.store.perspective;
    const a = this.worldAlpha;
    for (const isl of this.store.map.islands) {
      const known = persp === 'dm' || (s.seats[persp].knowledge[isl.id]?.level ?? 0) >= 1;
      if (!known) continue;
      const c = cam.toScreen(isl.center);
      if (isl.kind === 'main') {
        const lx = c.x - isl.radius * cam.zoom * 1.05 - 18;
        const size = Math.max(16, Math.min(34, 22 + cam.zoom * 30));
        const nameAlpha = Math.max(a, 0.0);
        if (nameAlpha > 0.02) {
          vtext(ctx, isl.name, lx, c.y, size, PAL.ink, nameAlpha);
          if (isl.specialty) text(ctx, isl.specialty.label, lx, c.y + size * 1.9, { size: size * 0.48, color: PAL.ochre, weight: 700, alpha: nameAlpha });
        }
        this.hits.push({ x: c.x, y: c.y, r: isl.radius * cam.zoom, kind: 'island', id: isl.id });
      } else if (a > 0.05 || cam.zoom > 0.3) {
        text(ctx, isl.name, c.x, c.y + isl.radius * cam.zoom + 12, { size: 12.5, color: PAL.inkSoft, alpha: Math.max(a, 0.6) });
      }
    }
    if (a < 0.03) return;
    // 每席印章 + 进度环（外岛 知存在/登陆）
    for (const seatId of SEAT_IDS) {
      if (persp !== 'dm' && persp !== seatId) continue;
      const seat = s.seats[seatId];
      const c = s.chars[seat.charId];
      if (!c) continue;
      const p = cam.toScreen(this.charWorldPos(c));
      const meta = SEAT_META[seatId];
      const size = 30;
      const cx = p.x;
      const cy = p.y - 34;
      const others = this.store.map.islands.filter((i) => i.kind === 'main' && i.id !== seat.homeIslandId);
      ctx.save();
      ctx.globalAlpha = a;
      others.forEach((isl, i) => {
        const k = seat.knowledge[isl.id];
        const a0 = -Math.PI / 2 + i * (Math.PI / 2) + 0.12;
        const a1 = a0 + Math.PI / 2 - 0.24;
        ctx.beginPath();
        ctx.arc(cx, cy, size * 0.82, a0, a1);
        ctx.lineWidth = 5;
        ctx.strokeStyle = k?.landed ? meta.color : k && k.level >= 3 ? rgba(meta.color, 0.45) : 'rgba(44,38,31,0.16)';
        ctx.stroke();
      });
      ctx.restore();
      seal(ctx, cx, cy, size, meta.color, SEAL_CHAR[seatId] ?? '?', a);
      const known = others.filter((i) => (seat.knowledge[i.id]?.level ?? 0) >= 3).length;
      const landed = others.filter((i) => seat.knowledge[i.id]?.landed).length;
      text(ctx, `${meta.label} · 知${known}/4 登${landed}/4`, cx, cy - size * 0.95 - 4, { size: 12, color: meta.color, weight: 700, alpha: a });
      if (seat.finishedTurn) text(ctx, '★ 终局达成', cx, cy + size * 0.95, { size: 12, color: PAL.vermilion, weight: 700, alpha: a });
    }
  }

  // 供外部（DOM 卡片）查询屏幕位置
  seatScreenPos(seatId: SeatId): Vec2 | null {
    const s = this.store.state;
    const c = s.chars[s.seats[seatId].charId];
    if (!c) return null;
    const a = this.shipAnim.get(`char-${seatId}`);
    const wp = a ? this.lerpShip(a, performance.now()) : this.charWorldPos(c);
    return this.cam.toScreen(wp);
  }

  hitTest(x: number, y: number): HitTarget | null {
    let best: HitTarget | null = null;
    let bd = Infinity;
    for (const h of this.hits) {
      if (h.kind === 'island') continue;
      const d = Math.hypot(h.x - x, h.y - y);
      if (d < h.r + 4 && d < bd) {
        bd = d;
        best = h;
      }
    }
    if (best) return best;
    for (const h of this.hits) if (h.kind === 'island' && Math.hypot(h.x - x, h.y - y) < h.r) return h;
    return null;
  }

  pushFx(e: GameEvent): void {
    const f = spawnFx(e, performance.now());
    if (f) this.fx.push(f);
  }
}

export type { Expedition };
