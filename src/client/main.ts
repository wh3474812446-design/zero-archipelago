// 前端入口：载入字体与地图 → 绘制岛屿 → 连接实时流 → 渲染循环。
import 'lxgw-wenkai-screen-webfont/lxgwwenkaigbscreen.css';
import './styles.css';
import { SEAT_META } from '../shared/catalog.ts';
import { SEAT_IDS, type SeatId } from '../shared/types.ts';
import { connectStream, control, fetchInitial } from './net.ts';
import { Camera, attachControls } from './render/camera.ts';
import { PAL } from './render/palette.ts';
import { Renderer, ZOOM_CLOSE } from './render/renderer.ts';
import { Store } from './store.ts';
import { Cards } from './ui/cards.ts';
import { Chronicle } from './ui/chronicle.ts';
import { ReviewPanel, Toasts, Tooltip, ZoomBar } from './ui/extras.ts';
import { Hud } from './ui/hud.ts';
import { Roster } from './ui/roster.ts';

const UI_TEXT =
  '零号群岛舆图一二三四五六七八九十年回合开局继续暂停单步视角上帝研墨落笔封缄待命出错结算旁白成文公布复盘终局知存在登陆人口兵船追随声望粮木石矿贝舟帆聚落科技钻研意图回执势力名号尚无此刻手札模型实时输出前世记忆裁判摘要传闻方位已掘空商船驻转生东南西北岛屿人物版图双指捏合缩放拖动平移双击放大纯净画面导播模式自动跟镜导出编年稿重开新种子确认事件进度榜席位世数状态农村渔猎户寨神殿海盗窝商埠新聚首领态度设施资源沿海平原林地丘陵山地沼泽遗迹良港火山温泉独木帆观星导航文字青铜草药医术石作仓坞工坊瞭望台墙祭坛学塾';

async function preloadFonts(text: string): Promise<void> {
  const uniq = [...new Set(text)].join('');
  try {
    await Promise.all([
      document.fonts.load(`400 16px "LXGW WenKai Screen"`, uniq),
      document.fonts.load(`700 16px "LXGW WenKai Screen"`, uniq),
    ]);
  } catch (e) {
    console.warn('字体预载失败，将使用系统楷体/宋体兜底', e);
  }
}

function allNames(store: Store): string {
  const s = store.state;
  const parts: string[] = [UI_TEXT];
  for (const i of store.map.islands) parts.push(i.name, i.specialty?.label ?? '', i.specialty?.desc ?? '');
  for (const r of Object.values(store.map.regions)) parts.push(r.name);
  for (const st of Object.values(s.settlements)) parts.push(st.name);
  for (const c of Object.values(s.chars)) parts.push(c.name, c.role);
  for (const t of Object.values(s.threats)) parts.push(t.name);
  for (const m of Object.values(s.merchants)) parts.push(m.name, m.captain);
  for (const f of Object.values(s.factions)) parts.push(f.name ?? '', f.kind ?? '');
  for (const e of Object.values(s.expeditions)) parts.push(e.name);
  for (const id of SEAT_IDS) parts.push(SEAT_META[id].nickname, s.seats[id].publicName ?? '');
  return parts.join('');
}

async function boot() {
  const loading = document.getElementById('loading')!;
  const store = new Store();
  const { map, state } = await fetchInitial();
  store.init(map, state);
  await preloadFonts(allNames(store));

  const canvas = document.getElementById('map') as HTMLCanvasElement;
  const cam = new Camera();
  const renderer = new Renderer(canvas, cam, store);
  renderer.resize();
  // 让“正在铺展舆图”先显示一帧再做重活
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 30)));
  renderer.buildArt();

  const fitWorld = (animate = true) => {
    const b = store.map.bounds;
    const leftPad = window.innerWidth > 980 ? 330 : 10;
    const rightPad = window.innerWidth > 980 ? 380 : 10;
    // 让版图落在两侧面板之间
    const usable = window.innerWidth - leftPad - rightPad;
    const z = Math.min(usable / (b.maxX - b.minX), (window.innerHeight - 110) / (b.maxY - b.minY));
    const cx = (b.minX + b.maxX) / 2 - ((leftPad - rightPad) / 2) / z;
    const cy = (b.minY + b.maxY) / 2 - 30 / z;
    if (animate) cam.flyTo(cx, cy, z, 900);
    else {
      cam.x = cx;
      cam.y = cy;
      cam.zoom = z;
    }
  };
  fitWorld(false);

  // ── UI ──
  const ui = document.getElementById('ui')!;
  const toasts = new Toasts();
  const hud = new Hud(store, (l, t) => toasts.push(l, t));
  const roster = new Roster(store);
  const chronicle = new Chronicle(store);
  const tooltip = new Tooltip(store);
  const zoomTo = (z: number) => {
    cam.lastUserInput = performance.now();
    cam.flyTo(cam.x, cam.y, z, 700);
  };
  const zoombar = new ZoomBar(cam, () => fitWorld(true), zoomTo);
  const review = new ReviewPanel(store);
  ui.append(hud.root, roster.root, chronicle.root, zoombar.root, tooltip.root, toasts.root, review.root);
  const cards = new Cards(document.getElementById('cards')!, store, renderer);

  const focusSeat = (id: SeatId) => {
    cam.lastUserInput = performance.now();
    roster.setFocus(id);
    renderer.focusSeat = id;
    const c = store.state.chars[store.state.seats[id].charId];
    if (!c) return;
    const p = renderer.charWorldPos(c);
    // 卡片在角色右侧，镜头略向右偏，让人物和手札都在画面里
    const z = ZOOM_CLOSE * 1.45;
    cam.flyTo(p.x + 150 / z, p.y + 40 / z, z, 1100);
  };
  roster.onFocus = focusSeat;

  attachControls(canvas, cam);
  // 点击 vs 拖拽
  let down: { x: number; y: number } | null = null;
  canvas.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
  canvas.addEventListener('pointerup', (e) => {
    if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
    const rect = canvas.getBoundingClientRect();
    const hit = renderer.hitTest(e.clientX - rect.left, e.clientY - rect.top);
    if (!hit) return;
    if (hit.kind === 'seat') focusSeat(hit.id as SeatId);
    else if (hit.kind === 'island' && cam.zoom < 0.42) {
      const isl = store.map.islands.find((i) => i.id === hit.id)!;
      cam.lastUserInput = performance.now();
      cam.flyTo(isl.center.x, isl.center.y, Math.min(1.1, (window.innerHeight - 140) / (isl.radius * 2.6)), 900);
    }
  });
  canvas.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    tooltip.show(renderer.hitTest(e.clientX - rect.left, e.clientY - rect.top), e.clientX, e.clientY);
  });
  canvas.addEventListener('pointerleave', () => tooltip.show(null, 0, 0));

  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
    if (e.key === 'h' || e.key === 'H') document.body.classList.toggle('clean');
    else if (e.key === '0' || e.key === 'f' || e.key === 'F') fitWorld(true);
    else if (e.key === ' ') {
      e.preventDefault();
      const s = store.state;
      if (s.phase !== 'ended') void control(s.running ? 'pause' : 'start').catch((err) => toasts.push('error', err.message));
    } else if (/^[1-5]$/.test(e.key)) focusSeat(SEAT_IDS[Number(e.key) - 1]);
  });
  window.addEventListener('resize', () => renderer.resize());

  // ── 导播模式：镜头自动跟随 ──
  let director = false;
  let directorNext = 0;
  hud.onDirector = (on) => {
    director = on;
    directorNext = 0;
  };
  const directorTick = (now: number) => {
    if (!director || now < directorNext || now - cam.lastUserInput < 6000) return;
    const s = store.state;
    // 优先：刚发生的大事件
    const hot = [...s.events].reverse().find((e) => e.turn === s.turn && e.drama >= 2 && e.pos && !shown.has(e.id));
    if (hot && hot.pos) {
      shown.add(hot.id);
      cam.flyTo(hot.pos.x, hot.pos.y, 1.0, 1400);
      directorNext = now + 5200;
      return;
    }
    if (s.phase === 'collecting') {
      const thinking = SEAT_IDS.filter((id) => s.seats[id].rt.status === 'thinking');
      if (thinking.length) {
        const id = thinking[Math.floor(now / 6000) % thinking.length];
        const c = s.chars[s.seats[id].charId];
        const p = renderer.charWorldPos(c);
        const z = ZOOM_CLOSE * 1.3;
        cam.flyTo(p.x + 150 / z, p.y + 40 / z, z, 1300);
        directorNext = now + 6000;
        return;
      }
    }
    fitWorld(true);
    directorNext = now + 7000;
  };
  const shown = new Set<string>();

  // ── 实时流 ──
  store.on((what, data) => {
    if (what === 'state') {
      const d = data as { newGame: boolean };
      if (d.newGame) {
        renderer.buildArt();
        fitWorld(true);
      }
      void preloadFonts(allNames(store));
      hud.update();
      chronicle.update();
      review.update();
    } else if (what === 'phase' || what === 'seat') hud.update();
    else if (what === 'narration') chronicle.update();
    else if (what === 'review') {
      review.open();
      hud.update();
    } else if (what === 'toast') {
      const t = data as { level: string; text: string };
      toasts.push(t.level, t.text);
    } else if (what === 'perspective') chronicle.update();
  });
  // 消息按到达顺序串行处理（新开一局时要先拉新地图）
  let chain = Promise.resolve();
  connectStream(
    (m) => {
      chain = chain
        .then(async () => {
          if (m.t === 'state' && m.state.id !== store.state.id) {
            const fresh = await fetchInitial();
            store.map = fresh.map;
          }
          store.apply(m);
        })
        .catch((err) => toasts.push('error', `处理服务器消息失败：${(err as Error).message}`));
    },
    (ok) => hud.setConnected(ok),
  );

  // ── 渲染循环 ──
  let lastUi = 0;
  const loop = (now: number) => {
    cam.update(now);
    directorTick(now);
    renderer.frame(now);
    cards.update(now);
    if (now - lastUi > 220) {
      lastUi = now;
      roster.update(now);
      zoombar.update();
      hud.update();
      if (store.state.review) review.update();
    }
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  loading.classList.add('hide');
  setTimeout(() => loading.remove(), 800);
  (window as unknown as { __za: unknown }).__za = { store, cam, renderer, focusSeat, fitWorld, PAL };
}

boot().catch((e) => {
  console.error(e);
  const l = document.getElementById('loading');
  if (l) l.innerHTML = `<div class="loading-seal">误</div><div class="loading-text">启动失败：${String((e as Error).message)}</div>`;
});
