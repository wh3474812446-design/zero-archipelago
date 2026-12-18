// 最近一级缩放：角色“手札”卡——此刻大模型在读什么、想什么、交了什么意图、裁判怎么回执。
import { ACTION_BY_ID, FIELD_LABEL, RES_LABEL, SEAT_META, TECHS, actionLabel } from '../../shared/catalog.ts';
import { SEAT_IDS, RES_KEYS, type SeatId } from '../../shared/types.ts';
import { SEAL_CHAR } from '../render/palette.ts';
import type { Renderer } from '../render/renderer.ts';
import type { Store } from '../store.ts';
import { el, esc, num } from './dom.ts';
import { statusChip } from './roster.ts';

interface CardDom {
  root: HTMLElement;
  head: HTMLElement;
  stream: HTMLElement;
  rest: HTMLElement;
  lastStream: string;
  lastRest: string;
}

export class Cards {
  private cards = new Map<SeatId, CardDom>();

  constructor(
    private host: HTMLElement,
    private store: Store,
    private renderer: Renderer,
  ) {}

  update(now: number): void {
    const show = this.renderer.closeAlpha > 0.5;
    const persp = this.store.perspective;
    for (const id of SEAT_IDS) {
      let dom = this.cards.get(id);
      const p = show ? this.renderer.seatScreenPos(id) : null;
      const allowed = persp === 'dm' || persp === id;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const on = !!p && allowed && p.x > -40 && p.y > -40 && p.x < vw + 40 && p.y < vh + 40;
      if (!on) {
        if (dom) {
          dom.root.remove();
          this.cards.delete(id);
        }
        continue;
      }
      if (!dom) {
        dom = this.create(id);
        this.cards.set(id, dom);
      }
      const w = dom.root.offsetWidth || 380;
      const h = dom.root.offsetHeight || 300;
      let x = p!.x + 34;
      let y = p!.y - 60;
      if (x + w > vw - 12) x = p!.x - w - 34;
      x = Math.max(12, Math.min(vw - w - 12, x));
      y = Math.max(80, Math.min(vh - h - 12, y));
      dom.root.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
      this.fill(id, dom, now);
    }
  }

  private create(id: SeatId): CardDom {
    const root = el('div', 'panel card');
    root.style.setProperty('--c', SEAT_META[id].color);
    root.style.left = '0';
    root.style.top = '0';
    const head = el('div', 'card-head');
    const body = el('div', 'card-body');
    const streamSec = el('div', 'card-sec', '<h5>此刻手札（模型实时输出）</h5>');
    const stream = el('div', 'stream');
    streamSec.append(stream);
    const rest = el('div');
    body.append(streamSec, rest);
    root.append(head, body);
    root.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    this.host.append(root);
    return { root, head, stream, rest, lastStream: '', lastRest: '' };
  }

  private fill(id: SeatId, dom: CardDom, now: number): void {
    const s = this.store.state;
    const seat = s.seats[id];
    const c = s.chars[seat.charId];
    const f = s.factions[seat.factionId];
    const meta = SEAT_META[id];
    const chip = statusChip(seat.rt.status, now);
    const isl = this.store.map.islands.find((i) => i.id === c?.islandId);
    const reg = c ? this.store.map.regions[c.regionId] : undefined;
    const headHtml = `<div class="seat-seal">${SEAL_CHAR[id]}</div>
      <div><div class="card-name">${esc(seat.publicName || c?.name || '—')}</div>
      <div class="card-meta">${esc(meta.label)} · ${esc(meta.nickname)} · ${c ? `${s.year - c.born}岁 · ${esc(c.role)}` : ''} · 第${seat.incarnations.length}世</div>
      <div class="card-meta">${esc(isl?.name ?? '')}${reg ? ` · ${esc(reg.name)}` : ''} · ${esc(seat.playerLabel)}</div></div>
      <div class="card-status"><span class="chip ${chip.cls}">${chip.text}</span><div class="card-meta">第 ${s.turn} 年</div></div>`;
    if (dom.head.dataset.html !== headHtml) {
      dom.head.innerHTML = headHtml;
      dom.head.dataset.html = headHtml;
    }

    // 实时流
    const live = this.store.live[id];
    const thinking = live?.thinking ?? '';
    const txt = live?.text ?? '';
    const streamKey = `${seat.rt.status}|${thinking.length}|${txt.length}`;
    if (streamKey !== dom.lastStream) {
      dom.lastStream = streamKey;
      let html = '';
      if (thinking) html += `<span class="thinking">${esc(thinking.slice(-1200))}</span>\n`;
      html += esc(txt.slice(-2400));
      if (seat.rt.status === 'thinking' || seat.rt.status === 'waiting') html += '<span class="caret">▍</span>';
      if (!thinking && !txt) {
        html =
          seat.rt.status === 'waiting'
            ? '<span class="thinking">裁判正在把本年的公共层与私密层交给它……</span>'
            : '<span class="thinking">（本回合尚未落笔）</span>';
      }
      dom.stream.innerHTML = html;
      dom.stream.scrollTop = dom.stream.scrollHeight;
    }

    // 意图 / 回执 / 势力
    const intent = seat.lastIntent;
    const rc = seat.lastReceipt;
    let rest = '';
    if (intent && intent.turn === s.turn) {
      rest += `<div class="card-sec"><h5>本年意图（第${intent.turn}年）</h5>`;
      for (const a of intent.actions) {
        const spec = ACTION_BY_ID[a.action];
        rest += `<div class="intent"><span class="f">${esc(FIELD_LABEL[spec?.field ?? a.field] ?? '')}</span><span class="a">${esc(actionLabel(a.action))}</span><span class="d">${esc(a.target ?? '')} ${esc(a.detail).slice(0, 90)}</span></div>`;
      }
      if (intent.declaration) rest += `<div class="letter">📣 公开宣言：${esc(intent.declaration)}</div>`;
      for (const l of intent.letters) rest += `<div class="letter">✉ 致 ${esc(SEAT_META[l.to]?.label ?? l.to)}（密）：${esc(l.body).slice(0, 140)}</div>`;
      rest += '</div>';
    }
    if (rc) {
      rest += `<div class="card-sec"><h5>裁判回执（第${rc.turn}年）</h5>`;
      for (const a of rc.accepted.slice(0, 8)) rest += `<div class="rc-ok">${esc(a.summary)}</div>`;
      for (const r of rc.rejected.slice(0, 6)) rest += `<div class="rc-no">${esc(actionLabel(r.action))}：${esc(r.reason)}</div>`;
      for (const d of rc.private_delta.slice(-6)) rest += `<div class="rc-res">${esc(d)}</div>`;
      rest += '</div>';
    }
    if (f) {
      const ctrl = Object.values(s.settlements).filter((x) => x.factionId === f.id);
      const ppl = f.band + ctrl.reduce((a, x) => a + x.pop, 0);
      rest += `<div class="card-sec"><h5>${f.name ? `「${esc(f.name)}」${esc(f.kind ?? '')}` : '势力（尚无名号）'}</h5>
        <div class="kv"><div><span>人口</span> ${num(ppl)}</div><div><span>追随</span> ${num(f.band)}</div><div><span>兵</span> ${num(f.soldiers)}</div><div><span>声望</span> ${num(f.prestige)}</div>
        ${RES_KEYS.map((k) => `<div><span>${RES_LABEL[k]}</span> ${num(f.res[k])}</div>`).join('')}
        <div><span>舟</span> ${f.boats.canoe}</div><div><span>帆</span> ${f.boats.sail}</div><div><span>聚落</span> ${ctrl.length}</div></div>
        <div class="card-meta">科技：${f.techs.length ? f.techs.map((t) => TECHS[t].label).join('、') : '无'}${f.research ? ` · 钻研「${TECHS[f.research.tech].label}」${f.research.progress}/${TECHS[f.research.tech].cost}` : ''}</div></div>`;
    }
    if (seat.memorySummary) rest += `<div class="card-sec"><h5>前世记忆（裁判摘要）</h5><div class="card-meta">${esc(seat.memorySummary).slice(0, 400)}</div></div>`;
    if (rest !== dom.lastRest) {
      dom.lastRest = rest;
      dom.rest.innerHTML = rest;
    }
  }
}
