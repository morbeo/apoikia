import type { Game } from './game';
import { N } from './terrain';
import type { View } from './view';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** pointer, touch and keyboard → camera and tools */
export function bindInput(game: Game, view: View) {
  const el = view.renderer.domElement;
  const held = new Set<string>();
  const touches = new Map<number, { x: number; y: number }>();
  let drag: { mode: 'pan' | 'turn' | 'paint' | 'pinch'; x: number; y: number; moved: number } | null = null;

  const pan = (dx: number, dy: number) => {
    const L = view.look;
    const k = (L.dist * Math.tan((view.camera.fov * Math.PI) / 360) * 2) / el.clientHeight;
    const fwd = dy / Math.max(0.35, Math.sin(L.pitch));
    L.x = clamp(L.x - (dx * Math.cos(L.yaw) + fwd * Math.sin(L.yaw)) * k, -N / 2, N / 2);
    L.z = clamp(L.z - (-dx * Math.sin(L.yaw) + fwd * Math.cos(L.yaw)) * k, -N / 2, N / 2);
  };
  const turn = (dx: number, dy: number) => {
    view.look.yaw -= dx * 0.006;
    view.look.pitch = clamp(view.look.pitch + dy * 0.005, 0.25, 1.45);
  };
  const zoom = (f: number) => { view.look.dist = clamp(view.look.dist * f, 12, 130); };
  const under = (e: { clientX: number; clientY: number }) => view.pick(e.clientX, e.clientY, game.tool.kind === 'shape');

  el.addEventListener('contextmenu', (e) => e.preventDefault());
  el.addEventListener('pointerdown', (e) => {
    el.setPointerCapture(e.pointerId);
    (document.activeElement as HTMLElement | null)?.blur();
    if (e.pointerType === 'touch') {
      touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touches.size === 2) { drag = { mode: 'pinch', x: 0, y: 0, moved: 99 }; return; }
    }
    const mode = e.button === 2 ? 'turn' : e.button === 0 && game.tool.kind === 'shape' ? 'paint' : 'pan';
    drag = { mode, x: e.clientX, y: e.clientY, moved: 0 };
    if (mode === 'paint') { const t = under(e); game.move(t); if (t >= 0) game.paintStart(t); }
  });
  el.addEventListener('pointermove', (e) => {
    if (drag?.mode === 'pinch') {
      const was = touches.get(e.pointerId);
      const other = [...touches].find(([id]) => id !== e.pointerId)?.[1];
      if (!was || !other) return;
      const gap = (p: { x: number; y: number }) => Math.max(20, Math.hypot(p.x - other.x, p.y - other.y));
      const angle = (p: { x: number; y: number }) => Math.atan2(p.y - other.y, p.x - other.x);
      const to = { x: e.clientX, y: e.clientY };
      zoom(gap(was) / gap(to));
      let da = angle(to) - angle(was);
      if (Math.abs(da) > Math.PI) da -= Math.sign(da) * Math.PI * 2;
      view.look.yaw += da;
      turn(0, (to.y - was.y) * 0.5);
      if (game.tool.kind === 'shape') pan((to.x - was.x) / 2, 0);
      touches.set(e.pointerId, to);
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (drag.mode === 'turn') turn(dx, dy);
      else if (drag.mode === 'pan' && drag.moved > 5) pan(dx, dy);
      else if (drag.mode === 'paint') { const t = under(e); game.move(t); game.paint(t); }
      if (drag.moved > 5) return;
    }
    game.move(under(e));
  });
  const up = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (drag?.mode === 'pinch') { if (!touches.size) drag = null; return; }
    if (drag && drag.moved <= 5 && drag.mode === 'pan' && e.type === 'pointerup') {
      const t = under(e);
      game.move(t);
      game.tap(t, e.shiftKey);
    } else if (drag?.mode === 'turn' && drag.moved <= 5) game.back();
    drag = null;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') game.move(-1); });
  el.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0016)); }, { passive: false });

  const keys: Record<string, () => void> = {
    Space: () => game.togglePause(),
    Digit1: () => game.setSpeed(1), Digit2: () => game.setSpeed(2), Digit3: () => game.setSpeed(4),
    KeyB: () => game.toggleBuild(),
    // R turns a building in hand, and is the road tool otherwise
    KeyR: () => { if (game.tool.kind === 'build') game.rotate(); else game.pickTool('road'); },
    KeyP: () => game.pickTool('post'),
    KeyF: () => game.pickTool('shape'), KeyX: () => game.pickTool('demolish'), KeyT: () => game.toggleTraffic(),
    KeyG: () => game.open('goods'), KeyC: () => game.open('crew'), Escape: () => game.back(),
  };
  addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target instanceof HTMLInputElement && e.target.type !== 'range' && e.target.type !== 'checkbox') return;
    // Space on a focused button presses it; it shouldn't pause as well
    if (e.code === 'Space' && e.target instanceof HTMLButtonElement) return;
    held.add(e.code);
    if (e.repeat || !keys[e.code]) return;
    e.preventDefault();
    keys[e.code]();
  });
  addEventListener('keyup', (e) => held.delete(e.code));
  addEventListener('blur', () => held.clear());

  return {
    update(dt: number): void {
      const on = (...k: string[]) => +k.some((c) => held.has(c));
      const v = dt * el.clientHeight * 0.9;
      const dx = on('KeyA', 'ArrowLeft') - on('KeyD', 'ArrowRight'), dy = on('KeyW', 'ArrowUp') - on('KeyS', 'ArrowDown');
      if (dx || dy) pan(dx * v, dy * v);
      const q = on('KeyQ') - on('KeyE');
      if (q) view.look.yaw += q * dt * 1.8;
    },
  };
}
