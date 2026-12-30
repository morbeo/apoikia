import type { Game } from './game';
import { N } from './terrain';
import type { View } from './view';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

/** pixels a pointer may wander and still count as a click */
const SLOP = 5;
/** on touch the building floats this far above the finger, so it can be seen */
const LIFT = 56;

/** pointer, touch and keyboard → camera and tools */
export function bindInput(game: Game, view: View) {
  const el = view.renderer.domElement;
  const held = new Set<string>();
  const touches = new Map<number, { x: number; y: number }>();
  let drag: { mode: 'pan' | 'turn' | 'paint' | 'pinch' | 'road'; x: number; y: number; moved: number; from: number } | null = null;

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
      if (touches.size === 2) {
        if (drag?.mode === 'road' && drag.moved > SLOP) game.setTool({ kind: 'road', from: -1 });
        drag = { mode: 'pinch', x: 0, y: 0, moved: 99, from: -1 };
        return;
      }
    }
    // a road starts on ground that can carry one; anywhere else the drag still moves the view
    const from = e.button === 0 && game.tool.kind === 'road' ? under(e) : -1;
    const mode = e.button === 2 ? 'turn' : e.button === 0 && game.tool.kind === 'shape' ? 'paint' : from >= 0 && game.colony.roadable(from) ? 'road' : 'pan';
    drag = { mode, x: e.clientX, y: e.clientY, moved: 0, from };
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
      if (game.tool.kind === 'shape' || game.tool.kind === 'road') pan((to.x - was.x) / 2, 0);
      touches.set(e.pointerId, to);
      return;
    }
    if (drag) {
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      const still = drag.moved <= SLOP;
      drag.moved += Math.abs(dx) + Math.abs(dy);
      drag.x = e.clientX;
      drag.y = e.clientY;
      if (drag.mode === 'turn') turn(dx, dy);
      else if (drag.mode === 'pan' && drag.moved > SLOP) pan(dx, dy);
      else if (drag.mode === 'paint') { const t = under(e); game.move(t); game.paint(t); }
      else if (drag.mode === 'road' && drag.moved > SLOP) {
        if (still) game.setTool({ kind: 'road', from: drag.from });
        game.move(under(e));
      }
      if (drag.moved > SLOP) return;
    }
    game.move(under(e));
  });
  const up = (e: PointerEvent) => {
    touches.delete(e.pointerId);
    if (drag?.mode === 'pinch') { if (!touches.size) drag = null; return; }
    if (drag?.mode === 'road' && drag.moved > SLOP) game.dragRoad(drag.from, e.type === 'pointerup' ? under(e) : -1);
    else if (drag && drag.moved <= SLOP && (drag.mode === 'pan' || drag.mode === 'road') && e.type === 'pointerup') {
      const t = under(e);
      game.move(t);
      game.tap(t, e.shiftKey);
    } else if (drag?.mode === 'turn' && drag.moved <= SLOP) game.back();
    drag = null;
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') game.move(-1); });
  el.addEventListener('wheel', (e) => { e.preventDefault(); zoom(Math.exp(clamp(e.deltaY, -120, 120) * 0.0016)); }, { passive: false });

  // dragging a building out of the menu: the press starts on a card, so follow it on the window
  const over = (e: PointerEvent) => {
    const y = e.clientY - (e.pointerType === 'touch' ? LIFT : 0);
    return document.elementFromPoint(e.clientX, y) === el ? view.pick(e.clientX, y) : -1;
  };
  addEventListener('pointermove', (e) => {
    const c = game.carry;
    if (!c || c.pointer !== e.pointerId) return;
    if (!c.live) {
      if (Math.hypot(e.clientX - c.x, e.clientY - c.y) <= SLOP * 2) return;
      c.live = true;
      game.setTool({ kind: 'build', type: c.type });
    }
    game.move(over(e));
  });
  const release = (e: PointerEvent) => {
    if (game.carry?.pointer !== e.pointerId) return;
    game.drop(e.type === 'pointerup' ? over(e) : -1, e.shiftKey);
    // the click that follows arrives before this runs
    setTimeout(() => { game.dropped = false; });
  };
  addEventListener('pointerup', release);
  addEventListener('pointercancel', release);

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
