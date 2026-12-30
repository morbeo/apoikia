import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bindInput } from './controls';
import { Game } from './game';
import { Colony } from './sim';
import { CENTER, N } from './terrain';
import type { View } from './view';

type Handler = (e: Record<string, unknown>) => void;
/** just enough of an event target to feed the handlers */
function target() {
  const on = new Map<string, Handler[]>();
  return {
    addEventListener: (k: string, f: Handler) => void on.set(k, [...(on.get(k) ?? []), f]),
    fire(k: string, e: Record<string, unknown> = {}) {
      for (const f of on.get(k) ?? []) f({ preventDefault: () => {}, type: k, pointerId: 1, pointerType: 'mouse', button: 0, clientX: 0, clientY: 0, ...e });
    },
  };
}

class FakeInput { type = 'text'; }
class FakeButton {}

/** the pointer's x is read as tiles east of the lander's south side, so tests can point at tiles */
function setup() {
  const win = target();
  vi.stubGlobal('addEventListener', win.addEventListener);
  const page = { activeElement: null, elementFromPoint: (_x: number, _y: number): unknown => null };
  vi.stubGlobal('document', page);
  vi.stubGlobal('HTMLInputElement', FakeInput);
  vi.stubGlobal('HTMLButtonElement', FakeButton);
  const el = { ...target(), clientHeight: 800, setPointerCapture: () => {} };
  // everything above y = 500 is scene, the rest is the dock
  page.elementFromPoint = (_x, y) => (y < 500 ? el : null);
  const game = new Game(new Colony(3));
  const view = {
    renderer: { domElement: el }, camera: { fov: 32 }, look: { x: 0, z: 0, dist: 40, yaw: 0, pitch: 0.8 }, traffic: false,
    pick: (x: number) => CENTER + 5 * N + Math.round(x), setPreview: () => {}, refreshPlan: () => {}, puff: () => {},
  };
  game.view = view as unknown as View;
  const input = bindInput(game, game.view);
  const key = (code: string, extra = {}) => { win.fire('keydown', { code, ...extra }); win.fire('keyup', { code }); };
  return { win, el, game, view, input, key };
}

let s: ReturnType<typeof setup>;
beforeEach(() => { s = setup(); });
afterEach(() => vi.unstubAllGlobals());

describe('mouse', () => {
  it('a click uses the tool, a drag moves the view instead', () => {
    s.game.setTool({ kind: 'build', type: 'mill' });
    s.el.fire('pointerdown');
    s.el.fire('pointermove', { clientX: 60, clientY: 30 });
    s.el.fire('pointerup', { clientX: 60, clientY: 30 });
    expect(s.game.colony.buildings).toHaveLength(1);
    expect(s.view.look.x).toBeLessThan(0);
    expect(s.view.look.z).toBeLessThan(0);
    s.el.fire('pointerdown');
    s.el.fire('pointerup');
    expect(s.game.colony.buildings).toHaveLength(2);
  });
  it('a right-drag turns, a right-click steps back', () => {
    s.el.fire('pointerdown', { button: 2 });
    s.el.fire('pointermove', { clientX: 50, clientY: 40 });
    s.el.fire('pointerup', { button: 2 });
    expect(s.view.look.yaw).toBeCloseTo(-0.3);
    expect(s.view.look.pitch).toBeCloseTo(1);
    s.game.pickTool('road');
    s.el.fire('pointerdown', { button: 2 });
    s.el.fire('pointerup', { button: 2 });
    expect(s.game.tool.kind).toBe('look');
  });
  it('the wheel zooms within limits', () => {
    s.el.fire('wheel', { deltaY: 100 });
    expect(s.view.look.dist).toBeGreaterThan(40);
    for (let i = 0; i < 60; i++) s.el.fire('wheel', { deltaY: -120 });
    expect(s.view.look.dist).toBe(12);
  });
  it('dragging with the terraform tool paints', () => {
    s.game.setTool({ kind: 'shape', brush: 'lower', size: 1 });
    s.el.fire('pointerdown');
    s.el.fire('pointermove', { clientX: 1 });
    s.el.fire('pointermove', { clientX: 2 });
    s.el.fire('pointerup', { clientX: 2 });
    expect(Object.keys(s.game.colony.s.goals)).toHaveLength(3);
    expect(s.view.look.x).toBe(0);
  });
  it('leaving the scene clears the hover', () => {
    s.el.fire('pointermove', { clientX: 1 });
    expect(s.game.hover).toBeGreaterThan(0);
    s.el.fire('pointerleave');
    expect(s.game.hover).toBe(-1);
  });
});

describe('dragging a building from the menu', () => {
  const mills = () => s.game.colony.buildings.filter((b) => b.type === 'mill').length;
  it('places it where it is let go', () => {
    s.game.grab('mill', 1, 0, 600);
    s.win.fire('pointermove', { clientX: 0, clientY: 400 });
    expect(s.game.tool.kind).toBe('build');
    s.win.fire('pointerup', { clientX: 0, clientY: 400 });
    expect(mills()).toBe(1);
    expect(s.game.carry).toBeNull();
    expect(s.game.dropped).toBe(true);
  });
  it('a press that hardly moves is still a click', () => {
    s.game.grab('mill', 1, 0, 600);
    s.win.fire('pointermove', { clientX: 2, clientY: 602 });
    s.win.fire('pointerup', { clientX: 2, clientY: 602 });
    expect([mills(), s.game.dropped, s.game.tool.kind]).toEqual([0, false, 'look']);
  });
  it('letting go over the dock, or a cancelled touch, puts it back', () => {
    for (const end of ['pointerup', 'pointercancel']) {
      s.game.grab('mill', 1, 0, 600);
      s.win.fire('pointermove', { clientX: 0, clientY: 400 });
      s.win.fire(end, { clientX: 0, clientY: end === 'pointerup' ? 600 : 400 });
      expect([mills(), s.game.tool.kind]).toEqual([0, 'look']);
    }
  });
  it('a bad spot says why and keeps the building in hand', () => {
    s.view.pick = () => s.game.colony.lander.t;
    s.game.grab('mill', 1, 0, 600);
    s.win.fire('pointermove', { clientX: 0, clientY: 400 });
    s.win.fire('pointerup', { clientX: 0, clientY: 400 });
    expect(s.game.toasts[0].text).toBe('Something stands here');
    expect(s.game.tool.kind).toBe('build');
  });
  it('Esc mid-drag drops nothing, and other pointers are ignored', () => {
    s.game.grab('mill', 1, 0, 600);
    s.win.fire('pointermove', { clientX: 0, clientY: 400 });
    s.win.fire('pointerup', { pointerId: 2, clientY: 400 });
    expect(s.game.carry).not.toBeNull();
    s.key('Escape');
    s.win.fire('pointerup', { clientX: 0, clientY: 400 });
    expect(mills()).toBe(0);
  });
});

describe('dragging a road', () => {
  const roads = () => Object.keys(s.game.colony.s.segs).length;
  it('lays it from press to release and is ready for the next', () => {
    s.game.pickTool('road');
    s.el.fire('pointerdown');
    s.el.fire('pointermove', { clientX: 6 });
    s.el.fire('pointerup', { clientX: 4 });
    expect(roads()).toBe(1);
    expect(s.game.tool).toEqual({ kind: 'road', from: -1 });
    expect(s.view.look.x).toBe(0);
  });
  it('two clicks still work', () => {
    s.game.pickTool('road');
    for (const clientX of [0, 4]) {
      s.el.fire('pointerdown', { clientX });
      s.el.fire('pointerup', { clientX });
    }
    expect(roads()).toBe(1);
  });
  it('from ground that takes no road the drag moves the view', () => {
    s.game.pickTool('road');
    s.view.pick = () => s.game.colony.lander.t;
    s.el.fire('pointerdown');
    s.el.fire('pointermove', { clientX: 60 });
    s.el.fire('pointerup', { clientX: 60 });
    expect(roads()).toBe(0);
    expect(s.view.look.x).toBeLessThan(0);
  });
});

it('two fingers zoom and turn without using the tool', () => {
  s.game.setTool({ kind: 'build', type: 'mill' });
  s.el.fire('pointerdown', { pointerType: 'touch', pointerId: 1, clientX: 100, clientY: 100 });
  s.el.fire('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 200, clientY: 100 });
  s.el.fire('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 300, clientY: 100 });
  expect(s.view.look.dist).toBeCloseTo(20);
  s.el.fire('pointermove', { pointerType: 'touch', pointerId: 2, clientX: 300, clientY: 200 });
  expect(s.view.look.yaw).toBeCloseTo(Math.atan2(100, 200));
  s.el.fire('pointerup', { pointerType: 'touch', pointerId: 1 });
  s.el.fire('pointerup', { pointerType: 'touch', pointerId: 2 });
  expect(s.game.colony.buildings).toHaveLength(1);
});

describe('keys', () => {
  it('pick tools, panels and speed', () => {
    s.key('Digit3');
    expect(s.game.speed).toBe(4);
    s.key('Digit2');
    s.key('Digit1');
    s.key('Space');
    expect(s.game.speed).toBe(0);
    for (const [k, kind] of [['KeyR', 'road'], ['KeyP', 'post'], ['KeyF', 'shape'], ['KeyX', 'demolish']]) {
      s.key(k);
      expect(s.game.tool.kind).toBe(kind);
    }
    s.key('Escape');
    expect(s.game.tool.kind).toBe('look');
    s.key('KeyG');
    expect(s.game.panel).toBe('goods');
    s.key('KeyC');
    expect(s.game.panel).toBe('crew');
    s.key('KeyT');
    expect(s.view.traffic).toBe(true);
    let opened = 0;
    s.game.toggleBuild = () => opened++;
    s.key('KeyB');
    expect(opened).toBe(1);
  });
  it('R turns a building in hand and picks the road tool otherwise', () => {
    s.game.setTool({ kind: 'build', type: 'mill' });
    s.key('KeyR');
    expect([s.game.tool.kind, s.game.rot]).toEqual(['build', 1]);
    s.key('Escape');
    s.key('KeyR');
    expect(s.game.tool.kind).toBe('road');
  });
  it('stay out of the way of typing, buttons and browser shortcuts', () => {
    s.key('KeyR', { target: new FakeInput() });
    s.key('KeyR', { ctrlKey: true });
    s.key('Space', { target: new FakeButton() });
    expect(s.game.tool.kind).toBe('look');
    expect(s.game.speed).toBe(1);
  });
  it('held keys move and turn the view until released', () => {
    s.win.fire('keydown', { code: 'KeyD' });
    s.win.fire('keydown', { code: 'KeyQ' });
    s.input.update(0.1);
    expect(s.view.look.x).toBeGreaterThan(0);
    expect(s.view.look.yaw).toBeCloseTo(0.18);
    s.win.fire('blur');
    const x = s.view.look.x;
    s.input.update(0.1);
    expect(s.view.look.x).toBe(x);
  });
});
