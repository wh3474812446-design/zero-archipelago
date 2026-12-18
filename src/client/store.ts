// 客户端状态镜像（上帝视角）+ 实时流式文本 + 新事件动效队列。
import type { GameEvent, GameState, Narration, ReviewState, SeatId, SeatRuntime, ServerMsg, WorldMap } from '../shared/types.ts';

export type Perspective = 'dm' | SeatId;

export interface LiveText {
  text: string;
  thinking: string;
  updated: number;
}

type Listener = (what: 'state' | 'seat' | 'delta' | 'narration' | 'phase' | 'review' | 'perspective' | 'toast', data?: unknown) => void;

export class Store {
  map!: WorldMap;
  state!: GameState;
  live: Record<string, LiveText> = {};
  perspective: Perspective = 'dm';
  fxQueue: GameEvent[] = [];
  toasts: { level: string; text: string; at: number }[] = [];
  connected = false;
  private seen = new Set<string>();
  private listeners = new Set<Listener>();

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(what: Parameters<Listener>[0], data?: unknown): void {
    for (const l of this.listeners) l(what, data);
  }

  init(map: WorldMap, state: GameState): void {
    this.map = map;
    this.state = state;
    for (const e of state.events) this.seen.add(e.id);
    for (const s of Object.values(state.seats)) this.live[s.id] = { text: s.rt.text, thinking: s.rt.thinking, updated: Date.now() };
  }

  setPerspective(p: Perspective): void {
    this.perspective = p;
    this.emit('perspective');
  }

  apply(msg: ServerMsg): void {
    switch (msg.t) {
      case 'state': {
        const fresh = msg.state.events.filter((e) => !this.seen.has(e.id));
        for (const e of fresh) this.seen.add(e.id);
        const newGame = this.state && this.state.id !== msg.state.id;
        this.state = msg.state;
        if (newGame) {
          this.seen = new Set(msg.state.events.map((e) => e.id));
          this.live = {};
        } else {
          for (const e of fresh) if (e.fx) this.fxQueue.push(e);
        }
        for (const s of Object.values(msg.state.seats)) {
          const l = (this.live[s.id] ??= { text: '', thinking: '', updated: 0 });
          if (s.rt.text.length >= l.text.length || s.rt.status === 'waiting') {
            l.text = s.rt.text;
            l.thinking = s.rt.thinking;
          }
        }
        this.emit('state', { fresh, newGame });
        break;
      }
      case 'phase':
        this.state.phase = msg.phase;
        this.state.turn = msg.turn;
        this.emit('phase', msg);
        break;
      case 'seat': {
        this.state.seats[msg.seat].rt = msg.rt;
        const l = (this.live[msg.seat] ??= { text: '', thinking: '', updated: 0 });
        if (msg.rt.status === 'waiting') {
          l.text = '';
          l.thinking = '';
        }
        if (msg.rt.text.length > l.text.length) l.text = msg.rt.text;
        l.updated = Date.now();
        this.emit('seat', msg.seat);
        break;
      }
      case 'delta': {
        const l = (this.live[msg.who] ??= { text: '', thinking: '', updated: 0 });
        if (msg.ch === 'text') l.text += msg.d;
        else l.thinking += msg.d;
        l.updated = Date.now();
        this.emit('delta', msg.who);
        break;
      }
      case 'narration': {
        const n: Narration = msg.n;
        const idx = this.state.chronicle.findIndex((x) => x.turn === n.turn);
        if (idx >= 0) this.state.chronicle[idx] = n;
        else this.state.chronicle.push(n);
        this.emit('narration', n);
        break;
      }
      case 'review':
        this.state.review = msg.review as ReviewState;
        this.emit('review');
        break;
      case 'toast':
        this.toasts.push({ level: msg.level, text: msg.text, at: Date.now() });
        this.emit('toast', msg);
        break;
    }
  }

  seatRt(seat: SeatId): SeatRuntime {
    return this.state.seats[seat].rt;
  }
}
