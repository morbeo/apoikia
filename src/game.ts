import { BIOMES } from './biomes';
import { bdef, type BType } from './defs';
import { MILESTONES, advance } from './goals';
import type { Rot } from './path';
import { Colony, STEP, type Brush, type Building } from './sim';
import { N, around, neighbours } from './terrain';
import type { Preview, View } from './view';

export type Tool =
  | { kind: 'look' }
  | { kind: 'build'; type: BType }
  | { kind: 'road'; from: number }
  | { kind: 'post' }
  | { kind: 'shape'; brush: Brush; size: number }
  | { kind: 'demolish' };
export type Panel = 'none' | 'goods' | 'crew' | 'menu' | 'help';
export interface Toast { id: number; text: string; kind: 'info' | 'good' | 'warn' | 'meteor'; t: number; until: number }

export const SAVE_KEY = 'apoikia.save';
/** the player's own settings, kept apart from the colony so they outlast it */
export const PREFS_KEY = 'apoikia.prefs';
export const SPEEDS = [0, 1, 2, 4];

/** the player's side of the game: tools, selection, clock and saves. No DOM, so it can be tested. */
export class Game {
  tool: Tool = { kind: 'look' };
  panel: Panel = 'none';
  /** building the inspector shows */
  picked = 0;
  speed = 1;
  autoRoad = true;
  /** which way the next building faces; kept between buildings */
  rot: Rot = 0;
  /** goals, tips and explanations; off for players who know the game */
  guide = true;
  hover = -1;
  toasts: Toast[] = [];
  now = 0;
  view: View | null = null;
  /** redraw the UI */
  changed: () => void = () => {};
  /** open or close the build menu; the dock sets it */
  toggleBuild: () => void = () => {};
  closeBuild: () => void = () => {};
  /** a building being dragged out of the build menu; `live` once it has left its card */
  carry: { type: BType; pointer: number; x: number; y: number; live: boolean } | null = null;
  /** a drag just ended, so the click the browser sends after it means nothing */
  dropped = false;
  private lag = 0;
  private lastSave = 0;
  private lastSpeed = 1;
  private toastId = 1;
  /** ground level the level brush copies, set where the drag starts */
  private level = 0;
  private painted = new Set<number>();

  constructor(public colony: Colony, private store: Pick<Storage, 'getItem' | 'setItem'> | null = null) {
    try { this.guide = JSON.parse(store?.getItem(PREFS_KEY) ?? '{}').guide !== false; } catch { /* unreadable: keep the defaults */ }
  }

  /** advance the clock by `dt` real seconds */
  update(dt: number): void {
    this.now += dt;
    const c = this.colony;
    this.lag = Math.min(0.5, this.lag + dt * this.speed);
    while (this.lag >= STEP) { this.lag -= STEP; c.step(); }
    for (const m of advance(c)) if (this.guided) this.toast(`Done: ${m.title}`, 'good');
    for (const e of c.events.splice(0)) {
      this.toast(e.text, e.kind, e.t);
      if (e.kind === 'meteor') this.view?.puff(e.t, 0xff9a3d, 70, 3);
    }
    this.toasts = this.toasts.filter((t) => t.until > this.now);
    if (this.now - this.lastSave > 20) this.save();
  }
  save(): void {
    this.lastSave = this.now;
    try { this.store?.setItem(SAVE_KEY, this.colony.save()); } catch { /* storage full or blocked: play on unsaved */ }
  }
  setGuide(on: boolean): void {
    this.guide = on;
    try { this.store?.setItem(PREFS_KEY, JSON.stringify({ guide: on })); } catch { /* storage blocked: lasts until reload */ }
    this.changed();
  }
  /** goals lead to the Skygate, which means nothing in a sandbox */
  get guided(): boolean { return this.guide && !this.colony.s.sandbox; }
  restart(seed: number, sandbox = false): void {
    this.colony = new Colony(seed, sandbox);
    this.view?.reset(this.colony);
    this.picked = 0;
    this.panel = 'none';
    this.setTool({ kind: 'look' });
    this.save();
  }
  toast(text: string, kind: Toast['kind'] = 'info', t = -1): void {
    this.toasts = [...this.toasts.filter((x) => x.text !== text).slice(-3), { id: this.toastId++, text, kind, t, until: this.now + 6 }];
    this.changed();
  }
  setSpeed(n: number): void {
    if (n > 0) this.lastSpeed = n;
    this.speed = n;
    this.changed();
  }
  togglePause(): void { this.setSpeed(this.speed ? 0 : this.lastSpeed); }
  setTool(t: Tool): void {
    this.tool = t;
    if (t.kind !== 'look') { this.picked = 0; this.panel = 'none'; }
    this.refresh();
    this.changed();
  }
  /** choose a tool from the dock or a key; choosing it again puts it away */
  pickTool(kind: 'road' | 'post' | 'shape' | 'demolish'): void {
    if (this.tool.kind === kind) return this.setTool({ kind: 'look' });
    this.setTool(kind === 'road' ? { kind, from: -1 } : kind === 'shape' ? { kind, brush: 'raise', size: 2 } : { kind });
  }
  /** quarter turn: the building in hand, or the one the inspector shows */
  rotate(): void {
    const b = this.selected;
    if (this.tool.kind === 'build') this.rot = ((this.rot + 1) % 4) as Rot;
    else if (b && b !== this.colony.lander) {
      if (!this.colony.rotate(b)) this.toast('No room for its door on another side', 'warn');
      else if (!this.colony.connected(b)) this.toast('Turned, but its road could not follow', 'warn');
    }
    this.refresh();
    this.changed();
  }
  toggleTraffic(): void {
    if (this.view) this.view.traffic = !this.view.traffic;
    this.colony.version++;
    this.changed();
  }
  open(p: Panel): void {
    this.panel = this.panel === p ? 'none' : p;
    this.picked = 0;
    this.changed();
  }
  get selected(): Building | undefined { return this.colony.s.buildings[this.picked]; }
  get milestone() { return MILESTONES[this.colony.s.milestone]; }
  /** Esc: step back one thing at a time */
  back(): void {
    if (this.tool.kind === 'road' && this.tool.from >= 0) this.setTool({ kind: 'road', from: -1 });
    else if (this.tool.kind !== 'look') this.setTool({ kind: 'look' });
    else { this.picked = 0; this.panel = 'none'; this.changed(); }
  }

  /** north-west corner for a building centred under the pointer */
  anchor(type: BType, t: number): number { return bdef(type).size === 3 ? t - N - 1 : t; }
  private brushTiles(t: number): number[] {
    return this.tool.kind === 'shape' ? around(t, this.tool.size - 1).filter((q) => this.colony.shapeable(q)) : [];
  }

  /** a tap or click on a tile */
  tap(t: number, again = false): void {
    const c = this.colony;
    const tool = this.tool;
    if (t < 0) return;
    if (tool.kind === 'look') {
      this.picked = c.s.occ[t] || c.s.posts[c.s.post[t]]?.door || 0;
      if (this.picked) this.panel = 'none';
    } else if (tool.kind === 'build') {
      const spot = this.anchor(tool.type, t);
      const why = c.blocked(tool.type, spot, this.rot);
      if (why) return this.toast(why, 'warn');
      const b = c.place(tool.type, spot, this.rot)!;
      const from = c.s.posts[b.post].t;
      if (this.autoRoad && c.autoConnect(b)) { if (!again) { this.setTool({ kind: 'look' }); this.picked = b.id; } }
      else {
        if (this.autoRoad) this.toast('No way through for a road: lead one from the post, or level the ground', 'warn');
        this.setTool({ kind: 'road', from });
      }
    } else if (tool.kind === 'road') {
      if (tool.from < 0) {
        if (!c.roadable(t)) return this.toast('Roads start on free ground inside your territory', 'warn');
        this.setTool({ kind: 'road', from: t });
      } else if (t === tool.from) this.setTool({ kind: 'road', from: -1 });
      else if (c.buildRoad(tool.from, t)) this.setTool({ kind: 'road', from: c.connectedAt(t) ? -1 : t });
      else this.toast('No way through: roads climb two levels a tile at most', 'warn');
    } else if (tool.kind === 'post') {
      if (!c.addPost(t)) this.toast(c.s.post[t] ? 'There is a post here already' : 'Posts stand on roads', 'warn');
    } else if (tool.kind === 'demolish') {
      const at = c.s.occ[t];
      if (at === c.lander.id) return this.toast('The lander stays', 'warn');
      if (c.demolish(t)) this.view?.puff(t, 0xe9d3bd, 14);
      else if (c.s.goals[t] !== undefined) c.shape([t], 'clear');
    }
    this.refresh();
    this.changed();
  }
  /** press on a card: a click so far, a drag once the pointer moves */
  grab(type: BType, pointer: number, x: number, y: number): void {
    this.dropped = false;
    this.carry = { type, pointer, x, y, live: false };
  }
  /** let go over a tile, or anywhere else (-1) to put the building back */
  drop(t: number, again = false): void {
    const live = this.carry?.live;
    this.carry = null;
    if (!live) return;
    this.dropped = true;
    this.closeBuild();
    if (this.tool.kind === 'build') {
      if (t < 0) this.setTool({ kind: 'look' });
      // on a bad spot it says why and stays in hand
      else this.tap(t, again);
    }
    this.changed();
  }
  /** a road drawn in one stroke */
  dragRoad(from: number, to: number): void {
    this.setTool({ kind: 'road', from });
    if (to >= 0 && to !== from) this.tap(to);
    this.setTool({ kind: 'road', from: -1 });
  }
  /** terraforming drags: start, over, end */
  paintStart(t: number): void {
    this.painted.clear();
    this.level = this.colony.s.h[t] || Math.max(1, ...neighbours(t).map((n) => this.colony.s.h[n]));
    this.paint(t);
  }
  paint(t: number): void {
    if (this.tool.kind !== 'shape' || t < 0) return;
    // each tile changes once per stroke, however long the pointer rests on it
    const fresh = this.brushTiles(t).filter((q) => !this.painted.has(q));
    for (const q of fresh) this.painted.add(q);
    if (this.colony.shape(fresh, this.tool.brush, this.level)) this.view?.refreshPlan();
  }

  move(t: number): void {
    if (t === this.hover) return;
    this.hover = t;
    this.refresh();
    this.changed();
  }
  /** text beside the pointer */
  hint(): { text: string; ok: boolean; quiet?: boolean } | null {
    const c = this.colony, t = this.hover, tool = this.tool;
    if (t < 0) return null;
    if (tool.kind === 'look') {
      if (!this.guide) return null;
      const bio = BIOMES[c.s.biome[t]];
      return c.s.h[t] > 0 ? { text: `${bio.name}: ${bio.trait}`, ok: true, quiet: true } : null;
    }
    if (tool.kind === 'build') {
      const spot = this.anchor(tool.type, t);
      const why = c.blocked(tool.type, spot, this.rot);
      const tip = why ?? (this.guide ? c.advice(tool.type, spot) : null);
      return tip ? { text: tip, ok: !why } : null;
    }
    if (tool.kind === 'road') return !this.guide ? null : { text: tool.from < 0 ? 'Drag from start to end, or click where the road starts' : 'Click where it ends', ok: true };
    if (tool.kind === 'shape' && !this.brushTiles(t).length) return { text: 'Only free ground in your territory', ok: false };
    return null;
  }
  refresh(): void {
    const c = this.colony, t = this.hover, tool = this.tool;
    const p: Preview = {};
    if (t >= 0 && tool.kind === 'build') {
      const spot = this.anchor(tool.type, t);
      const w = bdef(tool.type).work;
      p.build = { type: tool.type, t: spot, rot: this.rot, ok: !c.blocked(tool.type, spot, this.rot), radius: bdef(tool.type).claims ?? ('radius' in w ? w.radius ?? 0 : 0) };
    } else if (tool.kind === 'road' && tool.from >= 0) {
      const path = t >= 0 ? c.planRoad(tool.from, t) : null;
      p.road = path ? { tiles: path, ok: true } : undefined;
      p.tiles = { list: path || t < 0 ? [tool.from] : [tool.from, t], color: path || t < 0 ? 0x5fe0a0 : 0xff6a5a };
    } else if (t >= 0 && tool.kind === 'shape') p.tiles = { list: this.brushTiles(t), color: 0xffffff };
    else if (t >= 0 && tool.kind === 'demolish') p.tiles = { list: c.wouldDemolish(t), color: 0xff6a5a };
    else if (t >= 0 && (tool.kind === 'road' || tool.kind === 'post')) p.tiles = { list: [t], color: 0x5fe0a0 };
    this.view?.setPreview(p);
  }
}

/** the saved colony, or a new one */
export function restore(store: Pick<Storage, 'getItem'> | null, seed: number | null): Colony {
  let json: string | null = null;
  try { json = store?.getItem(SAVE_KEY) ?? null; } catch { /* storage blocked */ }
  const saved = json ? Colony.load(json) : null;
  if (saved && (seed === null || saved.s.seed === seed)) return saved;
  return new Colony(seed ?? 1 + Math.floor(Math.random() * 99999));
}
