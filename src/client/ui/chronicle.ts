// 右栏：编年（旁白）/ 事件流 / 进度榜。
import { SEAT_META } from '../../shared/catalog.ts';
import { eventVisibleTo } from '../../shared/visibility.ts';
import { SEAT_IDS, type GameEvent, type SeatId } from '../../shared/types.ts';
import type { Store } from '../store.ts';
import { el, esc, num } from './dom.ts';

type Tab = 'annals' | 'events' | 'board';

export class Chronicle {
  root = el('aside', 'panel');
  private body = el('div', 'tab-body');
  private tab: Tab = 'annals';
  private lastKey = '';

  constructor(private store: Store) {
    this.root.id = 'chronicle';
    const tabs = el('div', 'tabs');
    const mk = (t: Tab, label: string) => {
      const b = el('button', `tab${t === this.tab ? ' on' : ''}`, label);
      b.onclick = () => {
        this.tab = t;
        tabs.querySelectorAll('.tab').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        this.lastKey = '';
        this.update();
      };
      return b;
    };
    tabs.append(mk('annals', '编年'), mk('events', '事件'), mk('board', '进度榜'));
    this.root.append(tabs, this.body);
  }

  update(): void {
    const key = this.renderKey();
    if (key === this.lastKey) return;
    this.lastKey = key;
    const keepScroll = this.body.scrollTop;
    if (this.tab === 'annals') this.body.innerHTML = this.annals();
    else if (this.tab === 'events') this.body.innerHTML = this.events();
    else this.body.innerHTML = this.board();
    this.body.scrollTop = keepScroll;
  }

  private renderKey(): string {
    const s = this.store.state;
    const last = s.chronicle[s.chronicle.length - 1];
    return [this.tab, this.store.perspective, s.id, s.turn, s.events.length, s.chronicle.length, last?.text.length, last?.status, s.phase].join('|');
  }

  private visible(e: GameEvent): boolean {
    const p = this.store.perspective;
    if (p === 'dm') return true;
    return eventVisibleTo(this.store.state, e, p);
  }

  private annals(): string {
    const s = this.store.state;
    if (!s.chronicle.length) {
      return `<div class="empty">尚未开局。<br/>点顶栏「▶ 开局」，五家会各自在自己的岛上醒来——每一年结束，旁白在这里写下编年。<br/><br/>小提示：双指捏合缩放地图，最远看五岛版图，放大到岛屿能看到每家头顶在做什么，再放大就是角色的实时手札。</div>`;
    }
    const msByTurn = new Map<number, string[]>();
    for (const m of s.milestones) {
      const list = msByTurn.get(m.turn) ?? [];
      list.push(m.text);
      msByTurn.set(m.turn, list);
    }
    let html = '';
    for (const n of [...s.chronicle].reverse()) {
      const ms = msByTurn.get(n.turn) ?? [];
      html += `<div class="year${n.status === 'streaming' ? ' streaming' : ''}">
        <span class="year-badge">第${n.turn}年</span><h4>${esc(n.headline || '……')}</h4><span class="by">${n.by === 'llm' ? 'LLM 旁白' : '模拟旁白'}</span>
        <p>${esc(n.text)}</p>
        ${n.status === 'error' ? `<div class="milestone">旁白出错：${esc(n.error ?? '')}（判定不受影响）</div>` : ''}
        ${ms.map((m) => `<div class="milestone">◆ ${esc(m)}</div>`).join('')}
      </div>`;
    }
    return html;
  }

  private events(): string {
    const s = this.store.state;
    const list = s.events.filter((e) => e.turn > 0 && this.visible(e)).slice(-400).reverse();
    if (!list.length) return '<div class="empty">还没有事件。</div>';
    return list
      .map((e) => {
        const tags = e.seats
          .map((id) => `<span class="tag" style="--c:${SEAT_META[id].color}">${esc(SEAT_META[id].label)}</span>`)
          .join('');
        const cls = `ev ${e.vis.scope === 'private' ? 'private' : ''} ${e.vis.scope === 'dm' ? 'dm' : ''} drama${e.drama}`;
        return `<div class="${cls}"><span class="t">${e.turn}年</span><span><span class="tags">${tags}</span><span class="tx">${esc(e.text)}</span></span></div>`;
      })
      .join('');
  }

  private board(): string {
    const s = this.store.state;
    const mains = this.store.map.islands.filter((i) => i.kind === 'main');
    const rows = SEAT_IDS.map((id) => {
      const seat = s.seats[id];
      const others = mains.filter((i) => i.id !== seat.homeIslandId);
      const known = others.filter((i) => (seat.knowledge[i.id]?.level ?? 0) >= 3).length;
      const landed = others.filter((i) => seat.knowledge[i.id]?.landed).length;
      const f = s.factions[seat.factionId];
      const ppl = f ? f.band + Object.values(s.settlements).filter((x) => x.factionId === f.id).reduce((a, x) => a + x.pop, 0) : 0;
      return { id, seat, known, landed, ppl, f };
    });
    rows.sort((a, b) => (a.seat.finishedTurn ?? 999) - (b.seat.finishedTurn ?? 999) || b.landed - a.landed || b.known - a.known || b.ppl - a.ppl);
    const ranking = s.ended?.ranking;
    const body = rows
      .map((r, i) => {
        const meta = SEAT_META[r.id as SeatId];
        return `<tr>
          <td>${ranking ? ranking.indexOf(r.id) + 1 : i + 1}</td>
          <td><b style="color:${meta.color}">${esc(meta.label)}</b><br/><small>${esc(meta.nickname)}</small></td>
          <td class="n">${r.known}/4</td><td class="n">${r.landed}/4</td>
          <td class="n">${num(r.ppl)}</td><td class="n">${r.seat.incarnations.length}</td>
          <td>${r.seat.finishedTurn ? `★ 第${r.seat.finishedTurn}年` : r.f?.name ? esc(r.f.name) : '—'}</td>
        </tr>`;
      })
      .join('');
    return `<table class="board"><thead><tr><th>#</th><th>席位</th><th>知存在</th><th>登陆</th><th>人口</th><th>世数</th><th>状态</th></tr></thead><tbody>${body}</tbody></table>
      <div class="empty">终局验收（方案 §4.1）：确认另外四座主岛都存在，并对每一座完成被承认的登陆（${'具名队伍登陆并回报即可'}）。</div>`;
  }
}
