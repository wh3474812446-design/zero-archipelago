// 相机与手势：触控板双指捏合缩放、双指滑动平移、鼠标拖拽、键盘。
import type { Vec2 } from '../../shared/types.ts';

export class Camera {
  x = 0;
  y = 0;
  zoom = 0.2;
  vw = 1;
  vh = 1;
  minZoom = 0.06;
  maxZoom = 7;
  private anim: { fx: number; fy: number; fz: number; tx: number; ty: number; tz: number; t0: number; dur: number } | null =
    null;
  /** 用户手动操作时间，用于暂停自动跟随 */
  lastUserInput = 0;
  onChange: () => void = () => {};

  toScreen(p: Vec2): Vec2 {
    return { x: (p.x - this.x) * this.zoom + this.vw / 2, y: (p.y - this.y) * this.zoom + this.vh / 2 };
  }

  toWorld(sx: number, sy: number): Vec2 {
    return { x: this.x + (sx - this.vw / 2) / this.zoom, y: this.y + (sy - this.vh / 2) / this.zoom };
  }

  zoomAt(sx: number, sy: number, factor: number): void {
    this.anim = null;
    const before = this.toWorld(sx, sy);
    this.zoom = Math.max(this.minZoom, Math.min(this.maxZoom, this.zoom * factor));
    const after = this.toWorld(sx, sy);
    this.x += before.x - after.x;
    this.y += before.y - after.y;
    this.onChange();
  }

  pan(dx: number, dy: number): void {
    this.anim = null;
    this.x += dx / this.zoom;
    this.y += dy / this.zoom;
    this.onChange();
  }

  flyTo(x: number, y: number, zoom: number, dur = 900): void {
    this.anim = { fx: this.x, fy: this.y, fz: this.zoom, tx: x, ty: y, tz: Math.max(this.minZoom, Math.min(this.maxZoom, zoom)), t0: performance.now(), dur };
  }

  get animating(): boolean {
    return this.anim !== null;
  }

  update(now: number): boolean {
    if (!this.anim) return false;
    const a = this.anim;
    const t = Math.min(1, (now - a.t0) / a.dur);
    const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
    // 缩放按对数插值，平移按屏幕感知插值，飞行更自然
    const lz = Math.log(a.fz) + (Math.log(a.tz) - Math.log(a.fz)) * e;
    this.zoom = Math.exp(lz);
    this.x = a.fx + (a.tx - a.fx) * e;
    this.y = a.fy + (a.ty - a.fy) * e;
    if (t >= 1) this.anim = null;
    this.onChange();
    return true;
  }

  fit(minX: number, minY: number, maxX: number, maxY: number, pad = 40, animate = true): void {
    const z = Math.min((this.vw - pad * 2) / (maxX - minX), (this.vh - pad * 2) / (maxY - minY));
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    if (animate) this.flyTo(cx, cy, z);
    else {
      this.x = cx;
      this.y = cy;
      this.zoom = z;
      this.onChange();
    }
  }
}

export function attachControls(el: HTMLElement, cam: Camera, opts: { onDoubleClick?: (w: Vec2) => void } = {}): void {
  const touched = () => (cam.lastUserInput = performance.now());

  el.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      touched();
      const rect = el.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      let dy = e.deltaY;
      let dx = e.deltaX;
      if (e.deltaMode === 1) {
        dy *= 16;
        dx *= 16;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) {
        // 触控板捏合（浏览器以 ctrl+wheel 上报）或 ⌘/⌥+滚轮
        const k = e.ctrlKey && !e.metaKey && Math.abs(dy) < 50 ? 0.012 : 0.0025;
        cam.zoomAt(sx, sy, Math.exp(-dy * k));
      } else if (e.deltaMode === 1 || (Math.abs(dy) >= 100 && dx === 0 && Number.isInteger(dy) && dy % 100 === 0)) {
        // 传统鼠标滚轮：缩放
        cam.zoomAt(sx, sy, Math.exp(-dy * 0.0018));
      } else {
        cam.pan(dx, dy);
      }
    },
    { passive: false },
  );

  // Safari 手势事件
  let gestureStartZoom = 1;
  el.addEventListener('gesturestart', (e) => {
    e.preventDefault();
    touched();
    gestureStartZoom = cam.zoom;
  });
  el.addEventListener('gesturechange', (e) => {
    e.preventDefault();
    touched();
    const ge = e as unknown as { scale: number; clientX: number; clientY: number };
    const rect = el.getBoundingClientRect();
    const target = gestureStartZoom * ge.scale;
    cam.zoomAt(ge.clientX - rect.left, ge.clientY - rect.top, target / cam.zoom);
  });
  el.addEventListener('gestureend', (e) => e.preventDefault());

  // 拖拽 / 触摸双指
  const pointers = new Map<number, { x: number; y: number }>();
  let pinchDist = 0;
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    el.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
    }
    el.classList.add('dragging');
  });
  el.addEventListener('pointermove', (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev) return;
    touched();
    const cur = { x: e.clientX, y: e.clientY };
    pointers.set(e.pointerId, cur);
    if (pointers.size === 1) {
      cam.pan(prev.x - cur.x, prev.y - cur.y);
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      const rect = el.getBoundingClientRect();
      if (pinchDist > 0) cam.zoomAt((a.x + b.x) / 2 - rect.left, (a.y + b.y) / 2 - rect.top, d / pinchDist);
      pinchDist = d;
    }
  });
  const up = (e: PointerEvent) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchDist = 0;
    if (pointers.size === 0) el.classList.remove('dragging');
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);

  el.addEventListener('dblclick', (e) => {
    touched();
    const rect = el.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const w = cam.toWorld(sx, sy);
    if (opts.onDoubleClick) opts.onDoubleClick(w);
    cam.flyTo(w.x, w.y, cam.zoom * (e.shiftKey ? 0.45 : 2.2), 600);
  });

  window.addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
    const step = 120;
    switch (e.key) {
      case '=':
      case '+':
        touched();
        cam.flyTo(cam.x, cam.y, cam.zoom * 1.6, 350);
        break;
      case '-':
      case '_':
        touched();
        cam.flyTo(cam.x, cam.y, cam.zoom / 1.6, 350);
        break;
      case 'ArrowLeft':
        touched();
        cam.pan(-step, 0);
        break;
      case 'ArrowRight':
        touched();
        cam.pan(step, 0);
        break;
      case 'ArrowUp':
        touched();
        cam.pan(0, -step);
        break;
      case 'ArrowDown':
        touched();
        cam.pan(0, step);
        break;
    }
  });
}
