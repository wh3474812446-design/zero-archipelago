// 左栏：五家席位卡（状态、角色、进度、势力）。点击飞到该席角色特写。
import { SEAT_META } from '../../shared/catalog.ts';
import { SEAT_IDS, type SeatId } from '../../shared/types.ts';
import { SEAL_CHAR } from '../render/palette.ts';
import type { Store } from '../store.ts';
import { el, esc, num, pips } from './dom.ts';

export function statusChip(status: string, now: number): { cls: string; text: string } {
  const dots = '.'.repeat(1 + Math.floor((now / 400) % 3));
  switch (status) {
    case 'waiting':
      return { cls: 'thinking', text: `研墨${dots}` };
    case 'thinking':
      return { cls: 'thinking', text: `落笔中${dots}` };
    case 'submitted':
      return { cls: 'submitted', text: '已封缄' };
    case 'error':
      return { cls: 'error', text: '出错' };
    default:
      return { cls: '', text: '待命' };
  }
}

export class Roster {
  root = el('aside');
  private cards = new Map<SeatId, HTMLElement>();
  onFocus: (seat: SeatId) => void = () => {};
  focused: SeatId | null = null;

  constructor(private store: Store) {
    this.root.id = 'roster';
    for (const id of SEAT_IDS) {
      const c = el('div', 'panel seat');
      c.style.setProperty('--c', SEAT_META[id].color);
      c.onclick = () => this.onFocus(id);
      this.cards.set(id, c);
      this.root.append(c);
    }
  }

  setFocus(seat: SeatId | null): void {
    this.focused = seat;
    for (const [id, c] of this.cards) c.classList.toggle('focus', id === seat);
  }

  update(now: number): void {
    const s = this.store.state;
    const others = (home: string) => this.store.map.islands.filter((i) => i.kind === 'main' && i.id !== home);
    for (const id of SEAT_IDS) {
      const seat = s.seats[id];
      const c = s.chars[seat.charId];
      const f = s.factions[seat.factionId];
      const meta = SEAT_META[id];
      const oth = others(seat.homeIslandId);
      const known = oth.filter((i) => (seat.knowledge[i.id]?.level ?? 0) >= 3).length;
      const landed = oth.filter((i) => seat.knowledge[i.id]?.landed).length;
      const rumored = oth.filter((i) => (seat.knowledge[i.id]?.level ?? 0) >= 1).length;
      const chip = statusChip(seat.rt.status, now);
      const age = c ? s.year - c.born : 0;
      const ctrl = Object.values(s.settlements).filter((x) => x.factionId === f?.id);
      const ppl = f ? f.band + ctrl.reduce((a, x) => a + x.pop, 0) : 0;
      const live = this.store.live[id];
      let liveLine = '';
      if (seat.rt.status === 'thinking' && live) {
        liveLine = (live.text || live.thinking).replace(/```json[\s\S]*/m, '').replace(/\s+/g, ' ').trim().slice(-60);
      } else if (seat.rt.status === 'error') liveLine = `⚠ ${seat.rt.error ?? ''}`;
      else if (seat.lastReceipt?.private_delta.length) liveLine = seat.lastReceipt.private_delta.slice(-1)[0];
      const html = `
        <div class="seat-head">
          <div class="seat-seal">${SEAL_CHAR[id]}</div>
          <div class="seat-title"><b>${esc(meta.label)}</b><span>${esc(meta.nickname)}</span>
            <div class="seat-sub">${c ? `${esc(seat.publicName || c.name)} · ${age}岁 · 第${seat.incarnations.length}世` : '—'} · ${esc(seat.playerLabel)}</div>
          </div>
          <span class="chip ${chip.cls}">${chip.text}</span>
        </div>
        <div class="seat-progress">
          <span>知存在</span>${pips(known, rumored)}<span>登陆</span>${pips(landed, known)}
        </div>
        <div class="seat-stats">
          ${f?.name ? `<span class="polity">「${esc(f.name)}」${esc(f.kind ?? '')}</span>` : '<span>尚无名号</span>'}
          <span>人口 ${num(ppl)}</span><span>兵 ${num(f?.soldiers ?? 0)}</span><span>船 ${(f?.boats.canoe ?? 0) + (f?.boats.sail ?? 0)}</span>
          ${seat.finishedTurn ? `<span class="badge-done">★ 第${seat.finishedTurn}年达成终局</span>` : ''}
        </div>
        ${liveLine ? `<div class="seat-live">${esc(liveLine)}</div>` : ''}`;
      const card = this.cards.get(id)!;
      if (card.dataset.html !== html) {
        card.innerHTML = html;
        card.dataset.html = html;
      }
    }
  }
}
