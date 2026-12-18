// 世界生成：五座隔离大岛 + 若干无人小岛。地形、区域（Voronoi）、资源禀赋、遗迹等全部由种子决定。
import { chaikin, clipHalfPlane, contours, flatten, simplify } from '../../shared/geom.ts';
import { Rng, hashSeed } from '../../shared/rng.ts';
import type {
  Biome,
  IslandStatic,
  RegionFeature,
  RegionStatic,
  SpecialtyKey,
  Vec2,
  WorldMap,
} from '../../shared/types.ts';
import { ISLET_NAMES, MAIN_ISLAND_NAMES, NamePool } from './names.ts';
import { Noise2D } from './noise.ts';

export const CELL = 8;

export const SPECIALTIES: Record<SpecialtyKey, { label: string; desc: string }> = {
  grain: { label: '粮岛', desc: '沃野连片、产粮丰厚，但林木稀少' },
  timber: { label: '林岛', desc: '古木参天，最宜造舟楫；平地少、粮偏紧' },
  ore: { label: '矿岛', desc: '山多石料与铜苗；近海鱼少' },
  fish: { label: '渔岛', desc: '鱼群丰饶、良港众多；山石匮乏' },
  relic: { label: '遗迹岛', desc: '上古遗迹密布，星图残片多；土地贫瘠' },
};

export interface WorldGenOptions {
  seed: number;
  islandNames?: string[];
}

interface IslandBuild {
  island: IslandStatic;
  regions: RegionStatic[];
  /** 区域 -> 遗迹残片数量（setup 用） */
  ruins: Record<string, number>;
}

export function generateWorld(opts: WorldGenOptions): WorldMap & { ruinFragments: Record<string, number> } {
  const rng = new Rng(hashSeed('world', opts.seed));
  const names = new NamePool(new Rng(hashSeed('names', opts.seed)));
  const regionNamesTaken = new Set<string>();

  const islandNames = rng.shuffle([...MAIN_ISLAND_NAMES]);
  if (opts.islandNames) opts.islandNames.forEach((n, i) => n && (islandNames[i] = n));
  const specialties = rng.shuffle<SpecialtyKey>(['grain', 'timber', 'ore', 'fish', 'relic']);

  const islands: IslandStatic[] = [];
  const regions: Record<string, RegionStatic> = {};
  const ruinFragments: Record<string, number> = {};

  const ringR = 1450;
  const baseAngle = -Math.PI / 2 + rng.range(-0.3, 0.3);
  const mainCenters: Vec2[] = [];
  for (let i = 0; i < 5; i++) {
    const a = baseAngle + (i * Math.PI * 2) / 5 + rng.range(-0.1, 0.1);
    const rr = ringR + rng.range(-110, 110);
    const center = { x: Math.cos(a) * rr, y: Math.sin(a) * rr };
    mainCenters.push(center);
    const radius = rng.range(430, 510);
    const built = buildIsland({
      id: `I${i + 1}`,
      kind: 'main',
      name: islandNames[i],
      center,
      radius,
      seed: hashSeed('island', opts.seed, i),
      specialty: specialties[i],
      names,
      regionNamesTaken,
    });
    islands.push(built.island);
    for (const r of built.regions) regions[r.id] = r;
    Object.assign(ruinFragments, built.ruins);
  }

  // 小岛：在相邻大岛之间、以及群岛中心附近
  const isletNames = rng.shuffle([...ISLET_NAMES]);
  const isletSpots: Vec2[] = [];
  for (let i = 0; i < 5; i++) {
    const a = mainCenters[i];
    const b = mainCenters[(i + 1) % 5];
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const out = rng.range(-0.22, 0.12);
    isletSpots.push({ x: mid.x * (1 + out) + rng.range(-60, 60), y: mid.y * (1 + out) + rng.range(-60, 60) });
  }
  isletSpots.push({ x: rng.range(-120, 120), y: rng.range(-120, 120) });
  const isletFeatures: (RegionFeature | undefined)[] = rng.shuffle([
    'ruins',
    'ruins',
    'ruins',
    'pirate_cove',
    'spring',
    undefined,
  ]);
  isletSpots.forEach((spot, i) => {
    const built = buildIsland({
      id: `X${i + 1}`,
      kind: 'islet',
      name: isletNames[i],
      center: spot,
      radius: rng.range(60, 90),
      seed: hashSeed('islet', opts.seed, i),
      names,
      regionNamesTaken,
      isletFeature: isletFeatures[i],
    });
    islands.push(built.island);
    for (const r of built.regions) regions[r.id] = r;
    Object.assign(ruinFragments, built.ruins);
  });

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const isl of islands) {
    minX = Math.min(minX, isl.center.x - isl.radius * 1.5);
    minY = Math.min(minY, isl.center.y - isl.radius * 1.5);
    maxX = Math.max(maxX, isl.center.x + isl.radius * 1.5);
    maxY = Math.max(maxY, isl.center.y + isl.radius * 1.5);
  }
  const pad = 260;
  return {
    seed: opts.seed,
    bounds: { minX: minX - pad, minY: minY - pad, maxX: maxX + pad, maxY: maxY + pad },
    islands,
    regions,
    ruinFragments,
  };
}

interface BuildArgs {
  id: string;
  kind: 'main' | 'islet';
  name: string;
  center: Vec2;
  radius: number;
  seed: number;
  specialty?: SpecialtyKey;
  names: NamePool;
  regionNamesTaken: Set<string>;
  isletFeature?: RegionFeature;
}

function buildIsland(a: BuildArgs): IslandBuild {
  const rng = new Rng(a.seed);
  const noise = new Noise2D(hashSeed(a.seed, 'n'));
  const moistNoise = new Noise2D(hashSeed(a.seed, 'm'));
  const r = a.radius;
  const half = r * 1.5;
  const w = Math.ceil((half * 2) / CELL) + 3;
  const h = w;
  const originX = a.center.x - half;
  const originY = a.center.y - half;
  const isMain = a.kind === 'main';

  // ── 高度场 ──
  const H = new Float32Array(w * h);
  const ox = rng.range(0, 100);
  const oy = rng.range(0, 100);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = originX + i * CELL;
      const y = originY + j * CELL;
      const dx = (x - a.center.x) / r;
      const dy = (y - a.center.y) / r;
      const wx = dx + 0.32 * noise.noise(dx * 1.4 + ox, dy * 1.4 + oy);
      const wy = dy + 0.32 * noise.noise(dx * 1.4 + oy + 7, dy * 1.4 + ox + 3);
      const theta = Math.atan2(dy, dx);
      const rmod = 1 + (isMain ? 0.24 : 0.15) * noise.noise(Math.cos(theta) * 1.6 + ox, Math.sin(theta) * 1.6 + oy);
      const dw = Math.hypot(wx, wy) / rmod;
      const base = 1 - Math.pow(dw, 2.3);
      const detail = noise.fbm(dx * 2.4 + ox, dy * 2.4 + oy, 5) * 0.3;
      const inland = Math.max(0, Math.min(1, base * 1.6));
      const ridge = isMain ? noise.ridge(dx * 1.5 + oy, dy * 1.5 + ox, 4) * 0.62 * inland * inland : 0;
      let v = base * 0.85 + detail + ridge - 0.1;
      if (i < 2 || j < 2 || i > w - 3 || j > h - 3) v = -1;
      H[j * w + i] = v;
    }
  }

  // 只保留最大连通陆地
  keepLargestLand(H, w, h);

  let maxLand = 0.01;
  for (let k = 0; k < H.length; k++) if (H[k] > maxLand) maxLand = H[k];
  const hn = (k: number) => (H[k] > 0 ? H[k] / maxLand : 0);

  const heightBytes = new Uint8Array(w * h);
  const moistBytes = new Uint8Array(w * h);
  const M = new Float32Array(w * h);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      const v = H[k];
      const s = v > 0 ? 128 + (v / maxLand) * 127 : 128 + Math.max(-1, v / 0.7) * 127;
      heightBytes[k] = Math.max(0, Math.min(255, Math.round(s)));
      const dx = (originX + i * CELL - a.center.x) / r;
      const dy = (originY + j * CELL - a.center.y) / r;
      const m = 0.5 + 0.5 * moistNoise.fbm(dx * 1.8 + 11, dy * 1.8 + 5, 4);
      M[k] = m;
      moistBytes[k] = Math.max(0, Math.min(255, Math.round(m * 255)));
    }
  }

  // ── 海岸线 ──
  const rings = contours(H, w, h, 0)
    .map((ring) => ring.map((p) => ({ x: originX + p.x * CELL, y: originY + p.y * CELL })))
    .filter((ring) => ring.length > 6)
    .map((ring) => simplify(chaikin(ring, 2), 0.9));
  rings.sort((p, q) => q.length - p.length);
  const coast = rings.map((ring) => flatten(ring, 1));

  // ── 区域 ──
  const landCells: number[] = [];
  for (let k = 0; k < H.length; k++) if (H[k] > 0) landCells.push(k);
  const cellPos = (k: number): Vec2 => ({ x: originX + (k % w) * CELL, y: originY + Math.floor(k / w) * CELL });

  const landArea = landCells.length * CELL * CELL;
  const targetArea = 46000;
  let K = isMain ? Math.max(8, Math.min(13, Math.round(landArea / targetArea))) : 1;

  let seeds: Vec2[] = [];
  if (K === 1) {
    seeds = [centroidOf(landCells.map(cellPos))];
  } else {
    // 最佳候选采样，让区域中心分布均匀
    seeds.push(cellPos(rng.pick(landCells)));
    while (seeds.length < K) {
      let best: Vec2 | null = null;
      let bestD = -1;
      for (let t = 0; t < 40; t++) {
        const p = cellPos(rng.pick(landCells));
        let d = Infinity;
        for (const s of seeds) d = Math.min(d, Math.hypot(s.x - p.x, s.y - p.y));
        if (d > bestD) {
          bestD = d;
          best = p;
        }
      }
      seeds.push(best!);
    }
  }

  // 分配格子到最近种子；过小的区域并入邻居
  let assign = new Int16Array(w * h).fill(-1);
  const doAssign = () => {
    assign = new Int16Array(w * h).fill(-1);
    for (const k of landCells) {
      const p = cellPos(k);
      let bi = 0;
      let bd = Infinity;
      for (let s = 0; s < seeds.length; s++) {
        const d = (seeds[s].x - p.x) ** 2 + (seeds[s].y - p.y) ** 2;
        if (d < bd) {
          bd = d;
          bi = s;
        }
      }
      assign[k] = bi;
    }
  };
  doAssign();
  for (let guard = 0; guard < 10 && seeds.length > 1; guard++) {
    const counts = new Array(seeds.length).fill(0);
    for (const k of landCells) counts[assign[k]]++;
    const minCells = isMain ? 260 : 1;
    const small = counts.findIndex((c) => c < minCells);
    if (small === -1) break;
    seeds.splice(small, 1);
    doAssign();
  }
  K = seeds.length;

  const regionCells: number[][] = Array.from({ length: K }, () => []);
  for (const k of landCells) regionCells[assign[k]].push(k);

  // Voronoi 多边形
  const bboxPoly: Vec2[] = [
    { x: originX - 40, y: originY - 40 },
    { x: originX + w * CELL + 40, y: originY - 40 },
    { x: originX + w * CELL + 40, y: originY + h * CELL + 40 },
    { x: originX - 40, y: originY + h * CELL + 40 },
  ];
  const vorPolys: Vec2[][] = seeds.map((s, si) => {
    let poly = bboxPoly;
    for (let sj = 0; sj < seeds.length; sj++) {
      if (sj === si) continue;
      const o = seeds[sj];
      const m = { x: (s.x + o.x) / 2, y: (s.y + o.y) / 2 };
      const n = { x: o.x - s.x, y: o.y - s.y };
      poly = clipHalfPlane(poly, m, n);
    }
    return poly;
  });

  // 邻接
  const nbr: Set<number>[] = Array.from({ length: K }, () => new Set());
  const coastalFlag = new Array(K).fill(false);
  for (const k of landCells) {
    const i = k % w;
    const j = Math.floor(k / w);
    const ra = assign[k];
    for (const [di, dj] of [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ]) {
      const kk = (j + dj) * w + (i + di);
      if (H[kk] <= 0) coastalFlag[ra] = true;
      else if (assign[kk] !== ra) nbr[ra].add(assign[kk]);
    }
  }

  const regionList: RegionStatic[] = [];
  const order = seeds.map((_, i) => i);
  // 区域编号按从北到南、从西到东，方便模型读
  order.sort((p, q) => seeds[p].y - seeds[q].y || seeds[p].x - seeds[q].x);
  const idOf = (si: number) => `${a.id}-R${String(order.indexOf(si) + 1).padStart(2, '0')}`;

  for (const si of order) {
    const cells = regionCells[si];
    const pts = cells.map(cellPos);
    const mean = centroidOf(pts);
    // 标注点：区域内离均值最近的格子
    let label = pts[0];
    let ld = Infinity;
    for (const p of pts) {
      const d = (p.x - mean.x) ** 2 + (p.y - mean.y) ** 2;
      if (d < ld) {
        ld = d;
        label = p;
      }
    }
    let elev = 0;
    let moist = 0;
    for (const k of cells) {
      elev += hn(k);
      moist += M[k];
    }
    elev /= cells.length;
    moist /= cells.length;
    const coastal = coastalFlag[si];
    let biome: Biome;
    if (elev > 0.6) biome = 'mountains';
    else if (elev > 0.4) biome = 'hills';
    else if (moist > 0.6 && elev < 0.24) biome = 'marsh';
    else if (moist > 0.5) biome = 'forest';
    else biome = 'plains';
    if (!isMain) biome = rng.pick(['plains', 'forest', 'hills'] as Biome[]);

    const res = baseResources(biome, coastal, rng);
    const reg: RegionStatic = {
      id: idOf(si),
      islandId: a.id,
      name: a.names.region(biome, coastal, a.regionNamesTaken),
      center: { x: Math.round(label.x + CELL / 2), y: Math.round(label.y + CELL / 2) },
      poly: flatten(vorPolys[si], 1),
      neighbors: [...nbr[si]].map(idOf),
      coastal,
      biome,
      elevation: Math.round(elev * 100) / 100,
      area: cells.length * CELL * CELL,
      res,
    };
    regionList.push(reg);
  }

  // ── 资源禀赋（故意不均） ──
  if (a.specialty) applySpecialty(a.specialty, regionList, rng);

  // ── 地物 ──
  const ruins: Record<string, number> = {};
  const free = () => regionList.filter((x) => !x.feature);
  if (isMain) {
    const nRuins = a.specialty === 'relic' ? 3 : 1;
    for (let n = 0; n < nRuins; n++) {
      const cand = free().filter((x) => x.biome !== 'marsh');
      if (!cand.length) break;
      const reg = rng.pick(cand);
      reg.feature = 'ruins';
      ruins[reg.id] = a.specialty === 'relic' ? rng.int(2, 3) : rng.int(1, 2);
    }
    const templeCand = free().filter((x) => x.biome === 'hills' || x.biome === 'mountains' || x.biome === 'forest');
    const t = rng.pick(templeCand.length ? templeCand : free());
    t.feature = 'temple';
    const coastFree = free().filter((x) => x.coastal);
    coastFree.sort((p, q) => q.res.fish - p.res.fish);
    const nHarbor = a.specialty === 'fish' ? 2 : 1;
    for (let n = 0; n < nHarbor && coastFree.length; n++) coastFree.shift()!.feature = 'harbor';
    if (a.specialty !== 'grain' && rng.chance(0.75)) {
      const pc = free().filter((x) => x.coastal);
      if (pc.length) rng.pick(pc).feature = 'pirate_cove';
    }
    if (rng.chance(0.4)) {
      const peaks = free().filter((x) => x.biome === 'mountains');
      if (peaks.length) peaks.sort((p, q) => q.elevation - p.elevation)[0].feature = 'volcano';
    }
    if (rng.chance(0.5)) {
      const f = free().filter((x) => x.biome !== 'marsh');
      if (f.length) rng.pick(f).feature = 'spring';
    }
  } else if (a.isletFeature) {
    regionList[0].feature = a.isletFeature;
    if (a.isletFeature === 'ruins') ruins[regionList[0].id] = rng.int(1, 2);
  }

  // ── 山形符号、丘陵符号与树点（古舆图式：山只在高处成列，林地成簇） ──
  const mountains: number[] = [];
  const hills: number[] = [];
  const trees: number[] = [];
  const mPts: Vec2[] = [];
  const shuffled = rng.shuffle([...landCells]);
  // 先高后低，让主峰优先占位
  const byElev = [...landCells].sort((p, q) => hn(q) - hn(p));
  for (const k of byElev) {
    const e = hn(k);
    if (e < 0.5) break;
    const p = cellPos(k);
    const minD = isMain ? 46 - (e - 0.5) * 20 : 30;
    if (mPts.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < minD * minD)) continue;
    mPts.push(p);
    mountains.push(Math.round(p.x + rng.range(-3, 3)), Math.round(p.y + rng.range(-3, 3)), Math.round((isMain ? 22 : 16) + (e - 0.5) * 48));
  }
  const hPts: Vec2[] = [];
  for (const k of shuffled) {
    const e = hn(k);
    if (e < 0.34 || e >= 0.5) continue;
    const p = cellPos(k);
    if (mPts.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < 34 * 34)) continue;
    if (hPts.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 < 58 * 58)) continue;
    hPts.push(p);
    hills.push(Math.round(p.x), Math.round(p.y), Math.round(13 + e * 10));
  }
  const regionById = new Map(regionList.map((x) => [x.id, x]));
  const tPts: Vec2[] = [];
  for (const k of shuffled) {
    const e = hn(k);
    if (e > 0.56 || e < 0.05) continue;
    const reg = regionById.get(idOf(assign[k]))!;
    const dens = reg.biome === 'forest' ? 0.42 : reg.biome === 'hills' ? 0.07 : reg.biome === 'marsh' ? 0.06 : 0.015;
    if (!rng.chance(dens)) continue;
    const p = cellPos(k);
    const jx = p.x + rng.range(-3, 3);
    const jy = p.y + rng.range(-3, 3);
    if (tPts.some((q) => (q.x - jx) ** 2 + (q.y - jy) ** 2 < 15 * 15)) continue;
    if (mPts.some((q) => (q.x - jx) ** 2 + (q.y - jy) ** 2 < 26 * 26)) continue;
    tPts.push({ x: jx, y: jy });
    trees.push(Math.round(jx), Math.round(jy));
  }

  // ── 河流（最陡下降） ──
  const rivers: number[][] = [];
  if (isMain) {
    const peaks = landCells.filter((k) => hn(k) > 0.55);
    rng.shuffle(peaks);
    const starts: number[] = [];
    for (const k of peaks) {
      const p = cellPos(k);
      if (starts.some((s) => Math.hypot(cellPos(s).x - p.x, cellPos(s).y - p.y) < r * 0.45)) continue;
      starts.push(k);
      if (starts.length >= 3) break;
    }
    for (const s of starts) {
      const path: number[] = [s];
      let cur = s;
      const seen = new Set([s]);
      for (let step = 0; step < 400; step++) {
        const i = cur % w;
        const j = Math.floor(cur / w);
        let best = -1;
        let bv = H[cur];
        for (let dj = -1; dj <= 1; dj++) {
          for (let di = -1; di <= 1; di++) {
            if (!di && !dj) continue;
            const kk = (j + dj) * w + (i + di);
            if (seen.has(kk)) continue;
            const v = H[kk] + noise.noise(i * 0.7 + di, j * 0.7 + dj) * 0.004;
            if (v < bv) {
              bv = v;
              best = kk;
            }
          }
        }
        if (best === -1) break;
        path.push(best);
        seen.add(best);
        cur = best;
        if (H[cur] <= 0) break;
      }
      if (path.length >= 10 && H[path[path.length - 1]] <= 0) {
        const pts = path.map((k) => ({ x: cellPos(k).x + CELL / 2, y: cellPos(k).y + CELL / 2 }));
        rivers.push(flatten(smoothOpen(pts, 2), 1));
      }
    }
  }

  const island: IslandStatic = {
    id: a.id,
    kind: a.kind,
    name: a.name,
    center: { x: Math.round(a.center.x), y: Math.round(a.center.y) },
    radius: Math.round(r),
    coast,
    regionIds: regionList.map((x) => x.id),
    specialty: a.specialty ? { key: a.specialty, ...SPECIALTIES[a.specialty] } : undefined,
    terrain: {
      originX: Math.round(originX * 10) / 10,
      originY: Math.round(originY * 10) / 10,
      cell: CELL,
      w,
      h,
      height: Buffer.from(heightBytes).toString('base64'),
      moisture: Buffer.from(moistBytes).toString('base64'),
    },
    glyphs: { mountains, hills, trees },
    rivers,
  };
  return { island, regions: regionList, ruins };
}

function keepLargestLand(H: Float32Array, w: number, h: number): void {
  const comp = new Int32Array(w * h).fill(-1);
  let best = -1;
  let bestSize = 0;
  let id = 0;
  const stack: number[] = [];
  for (let k = 0; k < H.length; k++) {
    if (H[k] <= 0 || comp[k] !== -1) continue;
    let size = 0;
    stack.push(k);
    comp[k] = id;
    while (stack.length) {
      const c = stack.pop()!;
      size++;
      const i = c % w;
      const j = Math.floor(c / w);
      for (const kk of [c - 1, c + 1, c - w, c + w]) {
        const ii = kk % w;
        const jj = Math.floor(kk / w);
        if (kk < 0 || kk >= H.length || Math.abs(ii - i) + Math.abs(jj - j) !== 1) continue;
        if (H[kk] > 0 && comp[kk] === -1) {
          comp[kk] = id;
          stack.push(kk);
        }
      }
    }
    if (size > bestSize) {
      bestSize = size;
      best = id;
    }
    id++;
  }
  for (let k = 0; k < H.length; k++) {
    if (H[k] > 0 && comp[k] !== best) H[k] = -0.02;
  }
}

function centroidOf(pts: Vec2[]): Vec2 {
  let x = 0;
  let y = 0;
  for (const p of pts) {
    x += p.x;
    y += p.y;
  }
  return { x: x / pts.length, y: y / pts.length };
}

function smoothOpen(pts: Vec2[], iterations: number): Vec2[] {
  let cur = pts;
  for (let it = 0; it < iterations; it++) {
    const next: Vec2[] = [cur[0]];
    for (let i = 0; i < cur.length - 1; i++) {
      const p = cur[i];
      const q = cur[i + 1];
      next.push({ x: p.x * 0.75 + q.x * 0.25, y: p.y * 0.75 + q.y * 0.25 });
      next.push({ x: p.x * 0.25 + q.x * 0.75, y: p.y * 0.25 + q.y * 0.75 });
    }
    next.push(cur[cur.length - 1]);
    cur = next;
  }
  return cur;
}

function baseResources(biome: Biome, coastal: boolean, rng: Rng): RegionStatic['res'] {
  const table: Record<Biome, [number, number, number, number]> = {
    plains: [4, 1, 1, 0],
    forest: [2, 5, 1, 0],
    hills: [2, 2, 4, 1],
    mountains: [1, 2, 5, 2],
    marsh: [2, 2, 0, 0],
  };
  const [food, wood, stone, ore] = table[biome];
  const j = () => rng.int(-1, 1);
  const c = (v: number) => Math.max(0, Math.min(5, v));
  return {
    food: c(food + j()),
    fish: coastal ? c(3 + j()) : 0,
    wood: c(wood + j()),
    stone: c(stone + j()),
    ore: c(ore + (rng.chance(0.3) ? 1 : 0)),
  };
}

function applySpecialty(key: SpecialtyKey, regs: RegionStatic[], rng: Rng): void {
  const c = (v: number) => Math.max(0, Math.min(5, v));
  for (const r of regs) {
    switch (key) {
      case 'grain':
        r.res.food = c(r.res.food + (r.biome === 'plains' || r.biome === 'marsh' ? 2 : 1));
        r.res.wood = c(r.res.wood - 1);
        break;
      case 'timber':
        r.res.wood = c(r.res.wood + 2);
        r.res.food = c(r.res.food - 1);
        break;
      case 'ore':
        if (r.biome === 'hills' || r.biome === 'mountains') r.res.ore = c(r.res.ore + 2);
        r.res.stone = c(r.res.stone + 1);
        r.res.fish = c(r.res.fish - 1);
        if (r.res.ore === 0 && rng.chance(0.3)) r.res.ore = 1;
        break;
      case 'fish':
        if (r.coastal) r.res.fish = c(r.res.fish + 2);
        r.res.stone = c(r.res.stone - 1);
        r.res.ore = 0;
        break;
      case 'relic':
        r.res.food = c(r.res.food - 1);
        break;
    }
  }
}
