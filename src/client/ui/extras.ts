// 悬停提示、缩放条、消息条、赛后复盘浮层。
import { BIOME_LABEL, DIR_LABEL, FEATURE_LABEL, KNOWLEDGE_LABEL, PURPOSE_LABEL, SEAT_META, SETTLEMENT_LABEL } from '../../shared/catalog.ts';
import type { SeatId } from '../../shared/types.ts';
import type { Camera } from '../render/camera.ts';
import { ZOOM_CLOSE, ZOOM_ISLAND, type HitTarget, type Renderer } from '../render/renderer.ts';
import type { Store } from '../store.ts';
import { el, esc, num } from './dom.ts';

export class Tooltip {
  root = el('div', 'panel');
  constructor(private store: Store) {
    this.root.id = 'tooltip';
  }

  show(hit: HitTarget | null, x: number, y: number): void {
    if (!hit) {
      this.root.style.display = 'none';
      return;
    }
    const html = this.describe(hit);
    if (!html) {
      this.root.style.display = 'none';
      return;
    }
    this.root.innerHTML = html;
    this.root.style.display = 'block';
    const w = this.root.offsetWidth;
    const h = this.root.offsetHeight;
    const px = x + 16 + w > window.innerWidth ? x - w - 12 : x + 16;
    const py = Math.min(window.innerHeight - h - 8, y + 12);
    this.root.style.left = `${px}px`;
    this.root.style.top = `${py}px`;
  }

  private describe(hit: HitTarget): string {
    const s = this.store.state;
    const map = this.store.map;
    switch (hit.kind) {
      case 'settlement': {
        const st = s.settlements[hit.id];
        if (!st) return '';
        const reg = map.regions[st.regionId];
        const f = st.factionId ? s.factions[st.factionId] : null;
        const owner = f ? (f.seat ? `${SEAT_META[f.seat].label}${f.name ? `「${f.name}」` : ''}` : `${f.name ?? '无主旧邦'}（无主）`) : '独立 NPC';
        const att = Object.entries(st.attitude)
          .filter(([, v]) => v)
          .map(([k, v]) => `${SEAT_META[k as SeatId].label} ${v! > 0 ? '+' : ''}${v}`)
          .join('，');
        const leader = st.leaderId ? s.chars[st.leaderId] : null;
        return `<b>${esc(st.name)}</b>（${SETTLEMENT_LABEL[st.kind]}）<br/>${esc(reg.name)} · ${BIOME_LABEL[reg.biome]}${reg.coastal ? ' · 沿海' : ''}<br/>人口 ${num(st.pop)} · ${esc(owner)}${leader?.alive ? `<br/>首领：${esc(leader.name)}（${esc(leader.role)}）` : ''}${att ? `<br/>态度：${esc(att)}` : ''}${st.buildings.length ? `<br/>设施：${st.buildings.length} 座` : ''}<br/><small>资源 粮${reg.res.food} 渔${reg.res.fish} 木${reg.res.wood} 石${reg.res.stone} 矿${reg.res.ore}${reg.feature ? ` · ${FEATURE_LABEL[reg.feature]}` : ''}</small>`;
      }
      case 'seat': {
        const seat = s.seats[hit.id as SeatId];
        const c = s.chars[seat.charId];
        return `<b style="color:${seat.color}">${esc(seat.publicName || c.name)}</b> · ${esc(seat.label)}（${esc(seat.nickname)}）<br/>${s.year - c.born}岁 · ${esc(c.role)} · 第${seat.incarnations.length}世<br/><small>点击或继续放大，查看它此刻的手札</small>`;
      }
      case 'expedition': {
        const e = s.expeditions[hit.id];
        if (!e) return '';
        const leader = s.chars[e.leaderId];
        const t = e.target;
        const tgt = t.kind === 'island' ? (map.islands.find((i) => i.id === t.islandId)?.name ?? t.islandId) : `向${DIR_LABEL[t.dir]}盲航`;
        return `<b style="color:${e.seat ? SEAT_META[e.seat].color : 'inherit'}">${esc(e.name)}</b><br/>领队 ${esc(leader?.name ?? '?')} · ${PURPOSE_LABEL[e.purpose]} · 船员 ${e.crew}<br/>目标 ${esc(tgt ?? '')} · ${statusText(e.status)}${e.log.length ? `<br/><small>${esc(e.log[e.log.length - 1].text)}</small>` : ''}`;
      }
      case 'merchant': {
        const m = s.merchants[hit.id];
        return `<b>中立商船「${esc(m.name)}」</b><br/>船主 ${esc(m.captain)} · ${m.status === 'docked' ? '靠港' : '航行中'}<br/><small>往来五岛之间，带货也带消息；可在靠港时向其买星图</small>`;
      }
      case 'threat': {
        const t = s.threats[hit.id];
        return `<b>${esc(t.name)}</b>（${t.kind === 'pirates' ? '海盗' : '遗迹守卫'}）<br/>战力 ${t.strength}`;
      }
      case 'char': {
        const c = s.chars[hit.id];
        if (!c) return '';
        return `<b>${esc(c.name)}</b> · ${esc(c.role)} · ${s.year - c.born}岁${c.factionId ? `<br/>追随 ${esc(s.factions[c.factionId]?.seat ? SEAT_META[s.factions[c.factionId].seat!].label : '旧邦')}` : ''}${c.spouseId && s.chars[c.spouseId] ? `<br/>配偶 ${esc(s.chars[c.spouseId].name)}` : ''}`;
      }
      case 'island': {
        const isl = map.islands.find((i) => i.id === hit.id)!;
        const persp = this.store.perspective;
        const home = isl.homeSeat ? `${SEAT_META[isl.homeSeat].label} 的出生岛` : '无人小岛';
        let k = '';
        if (persp !== 'dm') {
          const kn = s.seats[persp].knowledge[isl.id];
          k = `<br/>${SEAT_META[persp].label} 对它：${KNOWLEDGE_LABEL[kn?.level ?? 0]}${kn?.landed ? ' · 已登陆' : ''}`;
        }
        return `<b>${esc(isl.name)}</b>${isl.specialty ? `（${isl.specialty.label}）` : ''}<br/>${home}${isl.specialty ? `<br/><small>${esc(isl.specialty.desc)}</small>` : ''}${k}`;
      }
    }
  }
}

function statusText(st: string): string {
  return ({ sailing: '航行中', landed: '已登陆', resident: '驻留中', returning: '返航中', home: '已归港', lost: '失踪' } as Record<string, string>)[st] ?? st;
}

export class ZoomBar {
  root = el('div', 'panel');
  private levels: HTMLElement[] = [];
  constructor(
    private cam: Camera,
    private fit: () => void,
    private zoomTo: (z: number) => void,
  ) {
    this.root.id = 'zoombar';
    const lv = el('div', 'zoom-levels');
    const defs: [string, () => void][] = [
      ['群岛版图', () => this.fit()],
      ['岛屿', () => this.zoomTo(0.85)],
      ['人物', () => this.zoomTo(ZOOM_CLOSE * 1.35)],
    ];
    for (const [label, fn] of defs) {
      const b = el('span', 'zoom-level', label);
      b.onclick = fn;
      this.levels.push(b);
      lv.append(b);
    }
    const hint = el('span', 'zoom-hint', '双指捏合缩放 · 双指拖动平移 · 双击放大 · H 纯净画面');
    this.root.append(lv, hint);
  }

  update(): void {
    const z = this.cam.zoom;
    const idx = z < ZOOM_ISLAND ? 0 : z < ZOOM_CLOSE ? 1 : 2;
    this.levels.forEach((b, i) => b.classList.toggle('on', i === idx));
  }
}

export class Toasts {
  root = el('div');
  constructor() {
    this.root.id = 'toasts';
  }
  push(level: string, text: string): void {
    const t = el('div', `panel toast ${level}`, esc(text));
    this.root.append(t);
    setTimeout(() => t.remove(), level === 'error' ? 9000 : 4200);
    while (this.root.children.length > 4) this.root.firstChild?.remove();
  }
}

export class ReviewPanel {
  root = el('div', 'panel');
  private body = el('div', 'review-body');
  private lastKey = '';
  private dismissed = false;
  constructor(private store: Store) {
    this.root.id = 'review';
    const head = el('div', 'review-head', '<h3>赛后观众席 · 复盘</h3><span class="card-meta">其余四家轮流点评一家（只基于公开战报）</span>');
    const close = el('button', 'btn', '收起');
    close.style.marginLeft = 'auto';
    close.onclick = () => {
      this.dismissed = true;
      this.root.classList.remove('open');
    };
    head.append(close);
    this.root.append(head, this.body);
  }

  open(): void {
    this.dismissed = false;
    this.lastKey = '';
    this.update();
  }

  update(): void {
    const rv = this.store.state.review;
    if (!rv) {
      this.root.classList.remove('open');
      return;
    }
    if (!this.dismissed) this.root.classList.add('open');
    const key = JSON.stringify(rv).length + rv.status + Object.values(this.store.live).map((l) => l.text.length).join(',');
    if (key === this.lastKey) return;
    this.lastKey = key;
    this.body.innerHTML = rv.rounds
      .map((r) => {
        const tm = SEAT_META[r.target];
        return `<div class="round"><h4><span class="seat-seal" style="--c:${tm.color};background:${tm.color};width:26px;height:26px;font-size:15px">${esc(tm.label[0])}</span>被评：${esc(tm.label)}（${esc(tm.nickname)}）</h4><div class="critics">${r.comments
          .map((c) => {
            const m = SEAT_META[c.by];
            const live = this.store.live[`review:${r.target}:${c.by}`];
            const body =
              c.status === 'done'
                ? `<div>👍 ${esc(c.praise)}</div><div>👎 ${esc(c.blunder)}</div><div>💬 ${esc(c.comment)}</div>`
                : c.status === 'error'
                  ? `<div class="rc-no">${esc(c.error ?? '出错')}</div>`
                  : `<div class="card-meta">${esc(live?.text?.slice(-160) ?? '等待发言…')}</div>`;
            return `<div class="critic" style="--c:${m.color}"><b>${esc(m.label)}（${esc(m.nickname)}）</b>${body}</div>`;
          })
          .join('')}</div></div>`;
      })
      .join('');
  }
}

export function zoomName(z: number): string {
  return z < ZOOM_ISLAND ? '群岛版图' : z < ZOOM_CLOSE ? '岛屿' : '人物';
}

export type { Renderer };
