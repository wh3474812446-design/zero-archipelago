// 顶栏：年份/回合、阶段流水线（实时进度）、控制按钮、视角切换。
import { SEAT_META } from '../../shared/catalog.ts';
import { SEAT_IDS, type SeatId } from '../../shared/types.ts';
import { control } from '../net.ts';
import type { Store } from '../store.ts';
import { el, esc } from './dom.ts';

const STEPS = [
  { key: 'collecting', label: '五家落笔' },
  { key: 'resolving', label: '裁判结算' },
  { key: 'narrating', label: '旁白成文' },
  { key: 'between', label: '公布' },
] as const;

export class Hud {
  root = el('header', 'panel');
  private menu = el('div', 'panel menu');
  private timeEl = el('div', 'hud-time');
  private phasesEl = el('div', 'phases');
  private playBtn = el('button', 'btn primary');
  private stepBtn = el('button', 'btn', '⏭ 单步');
  private speedSel = el('select', 'btn');
  private perspSel = el('select', 'btn');
  private conn = el('span', 'conn off');
  onDirector: (on: boolean) => void = () => {};
  director = false;

  constructor(
    private store: Store,
    private toast: (level: string, text: string) => void,
  ) {
    this.root.id = 'hud';
    const title = el('div', 'hud-title', `<div class="hud-seal">零</div><div class="hud-name">零号群岛<small>Ep01 · 五家沙盘</small></div>`);
    this.root.append(title, this.timeEl, this.phasesEl);
    const ctr = el('div', 'controls');
    for (const s of [0.5, 1, 2, 4, 8]) this.speedSel.append(new Option(`${s}×`, String(s)));
    this.speedSel.title = '速度（影响模拟玩家打字与回合间停顿）';
    this.perspSel.append(new Option('上帝视角', 'dm'));
    for (const id of SEAT_IDS) this.perspSel.append(new Option(`${SEAT_META[id].label} 视角`, id));
    this.perspSel.title = '视角：只显示该席知道的世界（迷雾）';
    const more = el('button', 'btn', '⋯');
    more.title = '更多';
    ctr.append(this.playBtn, this.stepBtn, this.speedSel, this.perspSel, more, this.conn);
    this.root.append(ctr);

    this.menu.innerHTML = `
      <button data-act="director">🎥 导播模式：自动跟镜</button>
      <button data-act="clean">🖼 纯净画面（H）</button>
      <button data-act="export">📜 导出编年稿（Markdown）</button>
      <button data-act="restart">↺ 重开本局（同一种子）</button>
      <button data-act="new">✦ 新开一局（新种子）</button>`;

    this.playBtn.onclick = () => this.togglePlay();
    this.stepBtn.onclick = () => this.run('step');
    this.speedSel.onchange = () => this.run('speed', { speed: Number(this.speedSel.value) });
    this.perspSel.onchange = () => this.store.setPerspective(this.perspSel.value as 'dm' | SeatId);
    more.onclick = (e) => {
      e.stopPropagation();
      this.menu.classList.toggle('open');
    };
    document.addEventListener('click', () => this.menu.classList.remove('open'));
    this.menu.onclick = (e) => {
      const act = (e.target as HTMLElement).closest('button')?.dataset.act;
      if (!act) return;
      if (act === 'clean') document.body.classList.toggle('clean');
      else if (act === 'director') {
        this.director = !this.director;
        (e.target as HTMLElement).textContent = `🎥 导播模式：${this.director ? '已开（再点关闭）' : '自动跟镜'}`;
        this.onDirector(this.director);
        this.toast('info', this.director ? '导播模式已开：镜头会自动跟随正在发生的事' : '导播模式已关');
      } else if (act === 'export') window.open('/api/export/chronicle.md', '_blank');
      else if (act === 'restart' || act === 'new') {
        const btn = (e.target as HTMLElement).closest('button')!;
        e.stopPropagation();
        if (btn.dataset.armed !== '1') {
          // 两次点击确认，避免误触；不用浏览器弹窗
          btn.dataset.armed = '1';
          const orig = btn.textContent;
          btn.textContent = '再点一次确认（当前局会保留存档）';
          setTimeout(() => {
            btn.dataset.armed = '';
            btn.textContent = orig;
          }, 3000);
          return;
        }
        btn.dataset.armed = '';
        this.menu.classList.remove('open');
        void this.run('new', act === 'restart' ? { seed: this.store.state.seed } : {});
      }
    };
    this.update();
  }

  setConnected(ok: boolean): void {
    this.conn.className = `conn${ok ? '' : ' off'}`;
    this.conn.title = ok ? '已连接服务器（实时）' : '与服务器断开，正在重连…';
  }

  private async run(action: string, body: Record<string, unknown> = {}): Promise<void> {
    try {
      await control(action, body);
    } catch (e) {
      this.toast('error', (e as Error).message);
    }
  }

  private togglePlay(): void {
    const s = this.store.state;
    if (s.phase === 'ended') return;
    void this.run(s.running ? 'pause' : 'start');
  }

  update(): void {
    const s = this.store.state;
    if (!s) return;
    const pct = Math.min(100, (s.turn / s.maxTurns) * 100);
    this.timeEl.innerHTML = `<span class="hud-year">${s.turn === 0 ? '开局前' : `第 ${s.turn} 年`}</span><span class="hud-turn">回合 ${s.turn} / ${s.maxTurns}${s.running ? ' · 进行中' : s.phase === 'ended' ? ' · 已终局' : ' · 已暂停'}</span><span class="hud-progress"><i style="width:${pct}%"></i></span>`;
    const idx = STEPS.findIndex((x) => x.key === s.phase);
    let html = '';
    STEPS.forEach((st, i) => {
      const cls = i === idx ? 'active' : idx > i || (s.phase === 'between' && i < 3) ? 'done' : '';
      if (i) html += '<span class="phase-sep"></span>';
      html += `<span class="phase ${cls}"><span class="dot"></span>${st.label}</span>`;
    });
    html += `<span class="phase-note">${esc(this.phaseNote())}</span>`;
    this.phasesEl.innerHTML = html;
    this.playBtn.textContent = s.phase === 'ended' ? '已终局' : s.running ? '⏸ 暂停' : s.turn === 0 ? '▶ 开局' : '▶ 继续';
    this.playBtn.disabled = s.phase === 'ended' || s.phase === 'reviewing';
    this.stepBtn.disabled = s.running || s.phase === 'ended' || s.phase === 'reviewing';
    if (document.activeElement !== this.speedSel) this.speedSel.value = String(s.speed);
  }

  private phaseNote(): string {
    const s = this.store.state;
    const seats = Object.values(s.seats);
    switch (s.phase) {
      case 'setup':
        return '点「开局」开始第 1 年';
      case 'collecting': {
        const done = seats.filter((x) => x.rt.status === 'submitted' || x.rt.status === 'error').length;
        const thinking = seats.filter((x) => x.rt.status === 'thinking').map((x) => x.label);
        return `已封缄 ${done}/5${thinking.length ? ` · ${thinking.join('、')} 落笔中` : ''}`;
      }
      case 'resolving':
        return '规则引擎同时结算五家意图';
      case 'narrating':
        return '旁白正在写本年编年';
      case 'between':
        return s.running ? '本年已公布，稍后进入下一年' : '本年已公布';
      case 'reviewing':
        return '赛后复盘：四家轮流点评一家';
      case 'ended':
        return s.ended ? `终局：${s.ended.reason}` : '已终局';
    }
  }
}
