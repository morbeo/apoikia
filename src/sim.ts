import { rng } from './rng';
import {
  BUILDINGS, Dep, GOODS, GOOD_INFO, Mat, SKYGATE_LIFE, bdef, consumersOf, inputsOf, outputOf,
  type BType, type Consumer, type Good, type Stock,
} from './defs';
import { BIOMES } from './biomes';
import { doorOf, findPath, footprint, type Rot } from './path';
import { CENTER, N, TILES, around, dist, generate, neighbours, type Terrain } from './terrain';

/** seconds of colony time per step; the sim only ever advances in whole steps */
export const STEP = 0.1;
export const POST_CAP = 8;
const START_BEDS = 20;
/** colonists kept back from workplaces, so there is always someone to build with */
const RESERVE = 4;
/** colonists in sandbox mode: more than anyone can employ */
const CROWD = 500;
const INPUT_CAP = 4;
const MAX_H = 26;
const POST_GAP = 6;
/** steepest step a road can climb between two tiles */
const ROAD_CLIMB = 2;
const VERSION = 1;

export interface Post { id: number; t: number; items: number[]; door: number }
export interface Seg { id: number; a: number; b: number; tiles: number[]; len: number; load: number; wide: boolean; moved: number }
export interface Item {
  id: number; g: Good;
  /** building it is meant for, 0 = undecided */
  dest: number;
  /** post it lies at, or is being carried to */
  post: number;
  loc: 'out' | 'post' | 'carry';
  /** segment that should take it next */
  next: number;
  /** hauler on the way to fetch it */
  by: number;
  age: number;
}
export type Phase = 'level' | 'supply' | 'active';
export interface Building {
  id: number; type: BType; t: number; rot: Rot; h: number; post: number; phase: Phase;
  stock: Stock;
  /** finished goods waiting for room at the post */
  out: number[];
  /** construction 0..1, then the current work cycle 0..1 */
  progress: number;
  prio: 0 | 1 | 2;
  paused: boolean;
  worker: number;
  /** colonists a habitat has brought in */
  grown: number;
  spent: boolean;
}
export type Role = 'hauler' | 'worker' | 'builder' | 'digger' | 'home';
export interface Person {
  id: number; role: Role;
  /** a hauling machine, not a colonist */
  porter: boolean;
  /** segment (hauler) or building (worker, builder) */
  job: number;
  st: string;
  route: number[]; ri: number;
  timer: number;
  carry: Good | null; item: number;
  target: number;
}
export type Brush = 'raise' | 'lower' | 'level' | 'clear';
export interface ColonyEvent { kind: 'info' | 'good' | 'warn' | 'meteor'; text: string; t: number }

export interface State extends Terrain {
  v: number; seed: number; time: number; rolls: number; nextId: number;
  life: number[]; terr: number[]; occ: number[]; road: number[]; post: number[];
  /** terraforming orders: tile → wanted height */
  goals: Record<number, number>;
  soil: number;
  posts: Record<number, Post>; segs: Record<number, Seg>; items: Record<number, Item>;
  buildings: Record<number, Building>; people: Record<number, Person>;
  idle: number;
  builders: number; diggers: number;
  /** haulers pick up goods in this order */
  order: Good[];
  /** 0 (never) .. 10: who gets a scarce good first */
  share: Record<string, number>;
  /** makers stop when stores hold this much */
  target: Record<Good, number>;
  made: Record<Good, number>; used: Record<Good, number>;
  nextMeteor: number;
  /** when the last jam warning went out */
  jamSaid: number;
  milestone: number; won: boolean;
  /** free instant building and digging, all land open, no meteors */
  sandbox: boolean;
}

const zeroes = () => Object.fromEntries(GOODS.map((g) => [g, 0])) as Record<Good, number>;
export const shareKey = (g: Good, c: Consumer) => `${g}:${c}`;
export const sum = (s: Stock) => Object.values(s).reduce((a, n) => a + (n ?? 0), 0);
const add = (s: Stock, g: Good, n: number) => { s[g] = (s[g] ?? 0) + n; };

export class Colony {
  s: State;
  /** drained by the UI */
  events: ColonyEvent[] = [];
  /** tiles whose column changed since the renderer last looked */
  dirty = new Set<number>();
  /** bumped when roads, posts or buildings change */
  version = 0;
  private links = new Map<number, Seg[]>();
  private dists = new Map<number, Map<number, number>>();
  private tick = 0;

  constructor(seedOrState: number | State, sandbox = false) {
    if (typeof seedOrState === 'number') {
      this.s = fresh(seedOrState, sandbox);
      this.found();
    } else this.s = seedOrState;
    this.relink();
  }

  static load(json: string): Colony | null {
    try {
      const s = JSON.parse(json) as State;
      if (s.v !== VERSION || s.h?.length !== TILES) return null;
      // colonies from before biomes, rotation and sandbox mode
      s.sandbox ??= false;
      s.biome ??= new Array(TILES).fill(0);
      for (const b of Object.values(s.buildings)) b.rot ??= 0;
      return new Colony(s);
    } catch {
      return null;
    }
  }
  save(): string {
    return JSON.stringify(this.s, (k, v) => (k === 'ri' || k === 'load' || k === 'progress' ? Math.round(v * 1000) / 1000 : v));
  }

  private found(): void {
    const s = this.s;
    const t = CENTER - N - 1;
    for (const q of footprint(t, 3)!) s.h[q] = 6;
    const b = this.addBuilding('lander', t);
    b.phase = 'active';
    b.progress = 1;
    b.stock = { panel: 34, stone: 26, greens: 8, water: 6, tool: 8 };
    this.claim();
  }

  // ------------------------------------------------------------------ queries

  get lander(): Building { return this.s.buildings[1]; }
  get buildings(): Building[] { return Object.values(this.s.buildings); }
  get people(): Person[] { return Object.values(this.s.people); }
  get population(): number { return this.s.idle + this.people.filter((p) => !p.porter).length; }
  get beds(): number {
    let n = this.s.sandbox ? CROWD : START_BEDS;
    for (const b of this.buildings) {
      const w = bdef(b.type).work;
      if (w.kind === 'home' && b.phase === 'active') n += w.beds;
    }
    return n;
  }
  get living(): number { return this.s.life.reduce((a, v) => a + v, 0); }
  stores(): Building[] { return this.buildings.filter((b) => b.phase === 'active' && bdef(b.type).work.kind === 'store'); }
  stored(g: Good): number { return this.stores().reduce((a, b) => a + (b.stock[g] ?? 0), 0); }
  has(type: BType): boolean { return this.buildings.some((b) => b.type === type && b.phase === 'active'); }
  connected(b: Building): boolean { return this.distTo(this.lander.post).has(b.post); }
  /** is there road at this tile that leads to the lander? */
  connectedAt(t: number): boolean {
    const id = this.s.post[t] || this.s.segs[this.s.road[t]]?.a;
    return !!id && this.distTo(this.lander.post).has(id);
  }
  segsAt(post: number): Seg[] { return this.links.get(post) ?? []; }

  /** why a building can't stand with its north-west corner at `t`; null = it can */
  blocked(type: BType, t: number, rot: Rot = 0): string | null {
    const s = this.s;
    const d = bdef(type);
    const tiles = footprint(t, d.size);
    const door = tiles ? doorOf(t, d.size, rot) : -1;
    if (!tiles || door < 0) return 'Off the map';
    if (type === 'skygate' && !this.s.sandbox && this.living < SKYGATE_LIFE) return `Needs ${SKYGATE_LIFE} living tiles (now ${this.living})`;
    if (type === 'skygate' && this.buildings.some((b) => b.type === 'skygate')) return 'One Skygate is enough';
    for (const q of [...tiles, door]) {
      if (s.h[q] <= 0) return 'Needs solid ground';
      if (!s.terr[q]) return 'Outside your territory';
      if (s.occ[q]) return 'Something stands here';
    }
    if (tiles.some((q) => s.road[q] || s.post[q])) return 'A road is in the way';
    if (s.post[door] && s.posts[s.post[door]].door) return 'That post already serves a building';
    const hs = [...tiles, door].map((q) => s.h[q]);
    if (Math.max(...hs) - Math.min(...hs) > 6) return 'Too steep: level it first';
    const w = d.work;
    if (w.kind === 'craft' && w.mine && !this.deposit(t, w.mine, w.radius!))
      return w.mine === Dep.Ore ? 'No ore close enough' : 'No crystal close enough';
    return null;
  }
  /** something a new building would find little to do near; a warning, not a refusal */
  advice(type: BType, t: number): string | null {
    const bio = BIOMES[this.s.biome[t]];
    const boost = bio.boost[type];
    return [this.reach(type, t), boost ? `works ${boost}× faster in the ${bio.name}` : null].filter(Boolean).join(', ') || null;
  }
  private reach(type: BType, t: number): string | null {
    const w = bdef(type).work;
    if (w.kind === 'gather') {
      const n = around(t, w.radius).filter((q) => this.harvestable(q, w.from)).length;
      const what = w.from === 'stalk' ? 'grown stalks' : w.from === Dep.Rock ? 'rock tiles' : 'ice tiles';
      return `${n} ${what} in reach`;
    }
    if (w.kind === 'craft' && w.mine) {
      const n = around(t, w.radius!).reduce((a, q) => a + (this.s.dep[q] === w.mine ? this.s.amt[q] : 0), 0);
      return `About ${n * w.n} ${w.out} in reach`;
    }
    if (w.kind === 'bloom') return `${around(t, w.radius).filter((q) => this.bloomable(q)).length} barren tiles in reach`;
    return null;
  }
  private harvestable(t: number, from: 'stalk' | Dep): boolean {
    const s = this.s;
    if (s.occ[t] || s.road[t] || s.post[t]) return false;
    return from === 'stalk' ? s.stalk[t] >= 1 : s.dep[t] === from && s.amt[t] > 0;
  }
  private bloomable(t: number): boolean { return this.s.mat[t] === Mat.Regolith && !this.s.life[t] && !this.s.occ[t]; }
  private deposit(t: number, dep: Dep, r: number): number {
    return around(t, r).find((q) => this.s.dep[q] === dep && this.s.amt[q] > 0) ?? 0;
  }

  /** one plain sentence on what a building is doing or lacks */
  status(b: Building): { text: string; ok: boolean } {
    const no = (text: string) => ({ text, ok: false });
    const yes = (text: string) => ({ text, ok: true });
    if (b.type === 'lander') return yes(`${this.s.idle} colonists free`);
    if (!this.connected(b)) return no('No road to the lander');
    if (b.paused) return no('Paused');
    if (b.phase === 'level') return yes(this.s.diggers ? 'Diggers are levelling the ground' : 'Needs diggers');
    if (b.phase === 'supply') {
      const cost = sum(bdef(b.type).cost);
      if (sum(b.stock) < cost && b.progress * cost >= sum(b.stock) - 1e-6) return this.waiting(b);
      return b.worker ? yes('Under construction') : no('Waiting for a builder');
    }
    const w = bdef(b.type).work;
    if (w.kind === 'store') return yes('Open');
    if (w.kind === 'none') return yes('Shining');
    if (w.kind === 'home') {
      if (b.grown >= w.beds) return yes('Full');
      return this.lacks(b) ? this.waiting(b) : yes('New colonists on the way');
    }
    if (!b.worker) return no('No free colonist: build a Habitat, or pause a workplace');
    if (b.out.length > 1) return no('Its post is full: improve the roads');
    const out = outputOf(b.type);
    if (out && this.atTarget(out)) return yes(`Resting: ${this.s.target[out]} in store is the target`);
    if (b.spent) return no(w.kind === 'bloom' ? 'Everything in reach is alive' : 'Nothing left in reach');
    if (this.lacks(b)) return this.waiting(b);
    return yes('Working');
  }
  private lacks(b: Building): boolean {
    return Object.entries(inputsOf(b.type)).some(([g, n]) => (b.stock[g as Good] ?? 0) < n!);
  }
  /** which goods are missing, and whether they are at least on the road */
  private waiting(b: Building): { text: string; ok: boolean } {
    const want = b.phase === 'active' ? inputsOf(b.type) : bdef(b.type).cost;
    const items = Object.values(this.s.items).filter((it) => it.dest === b.id);
    const short = Object.entries(want).filter(([g, n]) => (b.stock[g as Good] ?? 0) < n!).map(([g]) => g as Good);
    const name = (gs: Good[]) => gs.map((g) => GOOD_INFO[g].name.toLowerCase()).join(', ').replace(/, ([^,]*)$/, ' and $1');
    const lost = short.filter((g) => !items.some((it) => it.g === g));
    return lost.length ? { text: `Waiting for ${name(lost)}`, ok: false } : { text: `On the way: ${name(short)}`, ok: true };
  }
  atTarget(g: Good): boolean { return this.stored(g) >= this.s.target[g]; }

  // ----------------------------------------------------------------- commands

  place(type: BType, t: number, rot: Rot = 0): Building | null {
    if (this.blocked(type, t, rot)) return null;
    const b = this.addBuilding(type, t, rot);
    if (this.s.sandbox) {
      for (const q of footprint(t, bdef(type).size)!) this.s.h[q] = b.h;
      this.finish(b);
    }
    this.relink();
    return b;
  }
  /** turn a standing building to its next side with room for a door, and lead its road there */
  rotate(b: Building): boolean {
    const s = this.s;
    if (b === this.lander) return false;
    const size = bdef(b.type).size;
    for (let k = 1; k < 4; k++) {
      const rot = ((b.rot + k) % 4) as Rot;
      const door = doorOf(b.t, size, rot);
      if (!this.roadable(door) || Math.abs(s.h[door] - b.h) > ROAD_CLIMB || s.posts[s.post[door]]?.door) continue;
      const old = s.posts[b.post];
      const linked = this.connected(b);
      const post = this.ensurePost(door);
      post.door = b.id;
      old.door = 0;
      b.rot = rot;
      b.post = post.id;
      for (const id of b.out) if (s.items[id]) s.items[id].post = post.id;
      this.relink();
      if (linked) this.autoConnect(b);
      if (!this.segsAt(old.id).length) { this.dropPost(old); this.relink(); }
      return true;
    }
    return false;
  }
  private addBuilding(type: BType, t: number, rot: Rot = 0): Building {
    const s = this.s;
    const d = bdef(type);
    const door = doorOf(t, d.size, rot);
    const id = s.nextId++;
    const post = this.ensurePost(door);
    post.door = id;
    const b: Building = {
      id, type, t, rot, h: s.h[door], post: post.id, phase: 'level', stock: {}, out: [], progress: 0,
      prio: 1, paused: false, worker: 0, grown: 0, spent: false,
    };
    for (const q of footprint(t, d.size)!) {
      s.occ[q] = id;
      s.stalk[q] = 0;
      delete s.goals[q];
      this.dirty.add(q);
    }
    s.buildings[id] = b;
    return b;
  }

  /** the tiles a road from → to would take, or null when there is no way */
  planRoad(from: number, to: number): number[] | null {
    const s = this.s;
    if (!this.roadable(from) || !this.roadable(to)) return null;
    return findPath(from, to, (a, b) => {
      if (!this.roadable(b)) return Infinity;
      const dh = Math.abs(s.h[a] - s.h[b]);
      if (dh > ROAD_CLIMB) return Infinity;
      const joins = s.road[b] && !this.hasEdge(a, b) ? 1 : 0;
      return 1 + dh * dh * 0.6 + joins;
    });
  }
  roadable(t: number): boolean { return t >= 0 && this.s.h[t] > 0 && !!this.s.terr[t] && !this.s.occ[t]; }
  private hasEdge(a: number, b: number): boolean {
    const s = this.s;
    const id = s.road[a] || s.road[b];
    if (id) {
      const seg = s.segs[id];
      const i = seg.tiles.indexOf(a);
      return i >= 0 && (seg.tiles[i + 1] === b || seg.tiles[i - 1] === b);
    }
    if (!s.post[a] || !s.post[b]) return false;
    return this.segsAt(s.post[a]).some((g) => g.tiles.length === 2 && (g.a === s.post[b] || g.b === s.post[b]));
  }
  buildRoad(from: number, to: number): boolean {
    const path = this.planRoad(from, to);
    if (!path || path.length < 2) return false;
    // stretches that are not road yet; anything they touch becomes a junction
    const runs: number[][] = [];
    let run: number[] = [path[0]];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i];
      if (this.hasEdge(a, b)) {
        if (run.length > 1) runs.push(run);
        run = [b];
        continue;
      }
      run.push(b);
      if (this.s.road[b] || this.s.post[b]) { runs.push(run); run = [b]; }
    }
    if (run.length > 1) runs.push(run);
    for (const r of runs) {
      const parts = Math.max(1, Math.ceil((r.length - 1) / POST_GAP));
      let i = 0;
      for (let k = 1; k <= parts; k++) {
        const j = Math.round(((r.length - 1) * k) / parts);
        this.addSeg(r.slice(i, j + 1));
        i = j;
      }
    }
    this.relink();
    return true;
  }
  /** shortest road from a building's post to the nearest part of the connected network */
  autoConnect(b: Building): boolean {
    const s = this.s;
    const from = s.posts[b.post].t;
    const net = this.distTo(this.lander.post);
    if (net.has(b.post)) return true;
    const ends: number[] = [];
    for (const id of net.keys()) ends.push(s.posts[id].t);
    for (const g of Object.values(s.segs)) if (net.has(g.a)) ends.push(...g.tiles.slice(1, -1));
    ends.sort((p, q) => dist(from, p) - dist(from, q) || p - q);
    let best: number[] | null = null;
    for (const e of ends.slice(0, 12)) {
      const p = this.planRoad(from, e);
      if (p && (!best || p.length < best.length)) best = p;
    }
    return best ? this.buildRoad(from, best[best.length - 1]) : false;
  }
  private addSeg(tiles: number[]): Seg {
    const s = this.s;
    const a = this.ensurePost(tiles[0]).id, b = this.ensurePost(tiles[tiles.length - 1]).id;
    const id = s.nextId++;
    let len = 0;
    for (let i = 1; i < tiles.length; i++) len += this.stepCost(tiles[i - 1], tiles[i]);
    const seg: Seg = { id, a, b, tiles: tiles.slice(), len, load: 0, wide: false, moved: 0 };
    for (const t of tiles.slice(1, -1)) s.road[t] = id;
    for (const t of tiles) { delete s.goals[t]; s.stalk[t] = 0; this.dirty.add(t); }
    s.segs[id] = seg;
    this.version++;
    return seg;
  }
  /** the post on a tile, made if needed; a road running through it is split there */
  ensurePost(t: number): Post {
    const s = this.s;
    if (s.post[t]) return s.posts[s.post[t]];
    const p: Post = { id: s.nextId++, t, items: [], door: 0 };
    s.posts[p.id] = p;
    s.post[t] = p.id;
    s.stalk[t] = 0;
    delete s.goals[t];
    this.dirty.add(t);
    const old = s.segs[s.road[t]];
    if (old) {
      const i = old.tiles.indexOf(t);
      this.dropSeg(old);
      s.road[t] = 0;
      this.addSeg(old.tiles.slice(0, i + 1));
      this.addSeg(old.tiles.slice(i));
    }
    this.version++;
    return p;
  }
  addPost(t: number): boolean {
    if (!this.s.road[t]) return false;
    this.ensurePost(t);
    this.relink();
    return true;
  }
  private dropSeg(seg: Seg): void {
    for (const t of seg.tiles.slice(1, -1)) { this.s.road[t] = 0; this.dirty.add(t); }
    delete this.s.segs[seg.id];
    this.version++;
  }
  private dropPost(p: Post): void {
    for (const id of p.items) this.salvage(this.s.items[id]);
    this.s.post[p.t] = 0;
    delete this.s.posts[p.id];
    this.dirty.add(p.t);
  }

  /** remove whatever is on a tile: a building, a post (its two roads join up) or a stretch of road */
  demolish(t: number): boolean {
    const s = this.s;
    if (s.occ[t]) {
      const b = s.buildings[s.occ[t]];
      if (b === this.lander) return false;
      this.removeBuilding(b);
    } else if (s.post[t]) {
      const p = s.posts[s.post[t]];
      const segs = this.segsAt(p.id);
      if (!p.door && segs.length === 2 && segs[0] !== segs[1]) {
        const [x, y] = segs;
        const left = x.b === p.id ? x.tiles : x.tiles.slice().reverse();
        const right = y.a === p.id ? y.tiles : y.tiles.slice().reverse();
        this.dropSeg(x);
        this.dropSeg(y);
        this.dropPost(p);
        if (left[0] !== right[right.length - 1]) this.addSeg([...left, ...right.slice(1)]);
      } else for (const g of segs) this.dropSeg(g);
    } else if (s.road[t]) this.dropSeg(s.segs[s.road[t]]);
    else return false;
    this.relink();
    for (const p of Object.values(s.posts)) if (!p.door && !this.segsAt(p.id).length) this.dropPost(p);
    this.relink();
    return true;
  }
  /** tiles `demolish` would clear */
  wouldDemolish(t: number): number[] {
    const s = this.s;
    const b = s.buildings[s.occ[t]];
    if (b) return b === this.lander ? [] : footprint(b.t, bdef(b.type).size)!;
    return s.road[t] ? s.segs[s.road[t]].tiles.slice(1, -1) : s.post[t] ? [t] : [];
  }
  private removeBuilding(b: Building): void {
    const s = this.s;
    for (const q of footprint(b.t, bdef(b.type).size)!) { s.occ[q] = 0; this.dirty.add(q); }
    // everything is recycled, so a bad layout never ruins a colony
    const back = b.phase === 'active' && !this.s.sandbox ? bdef(b.type).cost : {};
    for (const bag of [back, b.stock]) for (const [g, n] of Object.entries(bag)) add(this.lander.stock, g as Good, n!);
    for (const id of b.out) this.salvage(s.items[id]);
    s.posts[b.post].door = 0;
    delete s.buildings[b.id];
    if (bdef(b.type).claims) this.claim();
  }
  private salvage(it: Item | undefined): void {
    if (!it) return;
    add(this.lander.stock, it.g, 1);
    delete this.s.items[it.id];
  }

  /** sandbox: put `n` of every good into the lander */
  supply(n: number): void {
    if (this.s.sandbox) for (const g of GOODS) add(this.lander.stock, g, n);
  }

  shapeable(t: number): boolean {
    const s = this.s;
    if (t < 0 || !s.terr[t] || s.occ[t] || s.road[t] || s.post[t]) return false;
    return s.h[t] > 0 || neighbours(t).some((n) => s.h[n] > 0);
  }
  /** order terraforming; diggers carry it out. `level` is the wanted height for the level brush */
  shape(tiles: number[], brush: Brush, level = 0): number {
    const s = this.s;
    let n = 0;
    for (const t of tiles) {
      if (!this.shapeable(t)) continue;
      const now = s.goals[t] ?? s.h[t];
      let to = brush === 'raise' ? now + 1 : brush === 'lower' ? now - 1 : brush === 'level' ? level : s.h[t];
      if (s.h[t] === 0 && brush !== 'clear') {
        if (brush === 'lower') continue;
        // new land starts level with the shore
        to = brush === 'level' ? level : Math.max(...neighbours(t).map((q) => s.h[q]));
      }
      to = Math.min(MAX_H, Math.max(s.h[t] === 0 ? 0 : 1, to));
      if (to === s.h[t]) delete s.goals[t];
      else {
        s.goals[t] = to;
        if (s.sandbox) while (this.dig(t));
      }
      n++;
    }
    return n;
  }

  // ------------------------------------------------------------------ network

  private relink(): void {
    this.links.clear();
    this.dists.clear();
    for (const g of Object.values(this.s.segs))
      for (const p of [g.a, g.b]) this.links.set(p, [...(this.links.get(p) ?? []), g]);
    this.version++;
  }
  /** road distance from every reachable post to `post` */
  distTo(post: number): Map<number, number> {
    const hit = this.dists.get(post);
    if (hit) return hit;
    const d = new Map([[post, 0]]);
    const open = new Set([post]);
    while (open.size) {
      let p = 0;
      for (const q of open) if (!p || d.get(q)! < d.get(p)!) p = q;
      open.delete(p);
      for (const g of this.segsAt(p)) {
        const o = g.a === p ? g.b : g.a;
        const c = d.get(p)! + g.len;
        if (c < (d.get(o) ?? Infinity)) { d.set(o, c); open.add(o); }
      }
    }
    this.dists.set(post, d);
    return d;
  }
  /** pick the segment an item takes next: always nearer its goal, round queues where there is a choice */
  private aim(it: Item): void {
    it.next = 0;
    const b = this.s.buildings[it.dest];
    if (!b || it.loc !== 'post') return;
    const d = this.distTo(b.post);
    const here = d.get(it.post);
    if (here === undefined) return;
    const queue = this.s.posts[it.post].items;
    let best = Infinity;
    for (const g of this.segsAt(it.post)) {
      const o = g.a === it.post ? g.b : g.a;
      const od = d.get(o);
      if (od === undefined || od >= here) continue;
      const waiting = queue.filter((i) => i !== it.id && this.s.items[i].next === g.id).length;
      const c = g.len + od + waiting * 1.5;
      if (c < best) { best = c; it.next = g.id; }
    }
  }

  // --------------------------------------------------------------------- step

  /** advance by one STEP */
  step(): void {
    const s = this.s;
    s.time += STEP;
    this.tick++;
    if (this.tick % 5 === 0) this.dispatch();
    if (this.tick % 10 === 0) { this.staff(); this.grow(); }
    for (const it of Object.values(s.items)) it.age += STEP;
    for (const b of this.buildings) this.runBuilding(b);
    for (const p of this.people) this.runPerson(p);
    if (!s.sandbox && s.time >= s.nextMeteor) this.meteor();
  }
  run(seconds: number): void { for (let i = Math.round(seconds / STEP); i > 0; i--) this.step(); }

  private roll(): number { return rng(this.s.seed * 31 + this.s.rolls++)(); }
  private say(kind: ColonyEvent['kind'], text: string, t = -1): void { this.events.push({ kind, text, t }); }

  /** units of each good a building could still take, first unit first */
  private wants(b: Building): [Good, number][] {
    if (b.paused) return [];
    if (b.phase !== 'active') {
      return Object.entries(bdef(b.type).cost).map(([g, n]) => [g as Good, n! - (b.stock[g as Good] ?? 0)]);
    }
    const w = bdef(b.type).work;
    if (!('use' in w) || b.spent) return [];
    if (w.kind === 'home' && b.grown >= w.beds) return [];
    return Object.keys(w.use).map((g) => [g as Good, INPUT_CAP - (b.stock[g as Good] ?? 0)]);
  }

  /** match goods to the buildings that want them, most deserving first */
  private dispatch(): void {
    const s = this.s;
    const items = Object.values(s.items);
    const coming = new Map<string, number>();
    for (const it of items) {
      const b = s.buildings[it.dest];
      if (!b || !this.distTo(b.post).has(it.post)) it.dest = 0;
      else coming.set(`${it.dest}:${it.g}`, (coming.get(`${it.dest}:${it.g}`) ?? 0) + 1);
    }
    const stores = this.stores();
    const isStore = new Set(stores.map((b) => b.id));
    const calls: { b: Building; g: Good; score: number }[] = [];
    for (const b of this.buildings)
      for (const [g, room] of this.wants(b)) {
        const share = s.share[shareKey(g, b.phase === 'active' ? b.type : 'site')] ?? 5;
        if (share === 0) continue;
        const already = coming.get(`${b.id}:${g}`) ?? 0;
        const held = (b.phase === 'active' ? b.stock[g] ?? 0 : 0) + already;
        for (let k = already; k < room; k++) calls.push({ b, g, score: b.prio * 100 + share * 6 - (held + k - already) * 8 });
      }
    calls.sort((a, b) => b.score - a.score || a.b.id - b.b.id);
    const loose = items.filter((it) => it.dest === 0 || isStore.has(it.dest));
    for (const c of calls) {
      const d = this.distTo(c.b.post);
      let best = Infinity;
      let take: (() => void) | null = null;
      loose.forEach((it, i) => {
        const far = d.get(it.post);
        if (it.g === c.g && far !== undefined && far < best) {
          best = far;
          take = () => { it.dest = c.b.id; loose.splice(i, 1); };
        }
      });
      for (const st of stores) {
        const far = d.get(st.post);
        if ((st.stock[c.g] ?? 0) > 0 && far !== undefined && far < best && st.out.length < POST_CAP) {
          best = far;
          take = () => { add(st.stock, c.g, -1); this.emit(st, c.g, c.b.id); };
        }
      }
      (take as (() => void) | null)?.();
    }
    for (const it of Object.values(s.items)) {
      if (it.dest === 0) {
        const near = stores.map((b) => [b.id, this.distTo(b.post).get(it.post) ?? Infinity]).sort((a, b) => a[1] - b[1])[0];
        if (near[1] < Infinity) it.dest = near[0];
      }
      if (it.loc === 'post') {
        // may have been retargeted to the building right here
        if (s.buildings[it.dest]?.post === it.post && !it.by) this.arrive(it, it.post);
        else this.aim(it);
      }
    }
    for (const g of Object.values(s.segs)) {
      let q = 0;
      for (const p of [g.a, g.b]) for (const i of s.posts[p].items) if (s.items[i].next === g.id) q++;
      g.load += (q - g.load) * 0.05;
      if (g.load > 6 && s.time - s.jamSaid > 90) {
        s.jamSaid = s.time;
        this.say('warn', 'A road is jammed: add a second route or more posts', g.tiles[g.tiles.length >> 1]);
      }
      if (g.load > 2.2) g.wide = true;
      else if (g.load < 0.25) g.wide = false;
    }
  }
  private emit(b: Building, g: Good, dest = 0): void {
    const it: Item = { id: this.s.nextId++, g, dest, post: b.post, loc: 'out', next: 0, by: 0, age: 0 };
    this.s.items[it.id] = it;
    b.out.push(it.id);
  }
  /** hand an item over at a post: into the building there if it is the goal, else onto the pile */
  private arrive(it: Item, post: number): void {
    const s = this.s;
    const p = s.posts[post];
    const b = s.buildings[it.dest];
    if (b?.post === post) {
      p.items = p.items.filter((i) => i !== it.id);
      add(b.stock, it.g, 1);
      delete s.items[it.id];
      return;
    }
    it.loc = 'post';
    it.post = post;
    it.by = 0;
    it.age = 0;
    p.items.push(it.id);
    this.aim(it);
  }

  /** give free colonists to the jobs that need one */
  private staff(): void {
    const s = this.s;
    const people = this.people;
    const net = this.distTo(this.lander.post);
    const haulers = new Map<number, number>();
    for (const p of people) if (p.role === 'hauler') haulers.set(p.job, (haulers.get(p.job) ?? 0) + 1);
    const segs = Object.values(s.segs).filter((g) => net.has(g.a));
    for (const g of segs) if (!haulers.get(g.id)) this.hire('hauler', g.id, g.tiles[g.tiles.length >> 1]);
    const byPrio = this.buildings.filter((b) => !b.worker && !b.paused && net.has(b.post)).sort((a, b) => b.prio - a.prio || a.id - b.id);
    let builders = people.filter((p) => p.role === 'builder').length;
    for (const b of byPrio) {
      if (b.phase === 'supply' && sum(b.stock) > 0 && builders < s.builders) {
        if (this.hire('builder', b.id, s.posts[b.post].t)) builders++;
      }
    }
    for (const b of byPrio) {
      if (b.phase !== 'active' || ['store', 'none', 'home'].includes(bdef(b.type).work.kind)) continue;
      this.hire('worker', b.id, s.posts[b.post].t);
    }
    let diggers = people.filter((p) => p.role === 'digger').length;
    while (diggers < s.diggers && this.digTask(s.posts[this.lander.post].t) && this.hire('digger', 0, -1)) diggers++;
    for (const g of segs) if (g.wide && (haulers.get(g.id) ?? 0) === 1) this.hire('hauler', g.id, g.tiles[g.tiles.length >> 1]);
  }
  private hire(role: Role, job: number, to: number): boolean {
    const s = this.s;
    // porters are machines that come with the road; everyone else is a colonist
    if (role !== 'hauler') {
      if (s.idle <= (role === 'worker' ? RESERVE : role === 'digger' ? 1 : 0)) return false;
      s.idle--;
    }
    const at = s.posts[this.lander.post].t;
    const p: Person = { id: s.nextId++, role, porter: role === 'hauler', job, st: 'join', route: [at], ri: 0, timer: 0, carry: null, item: 0, target: -1 };
    s.people[p.id] = p;
    if (role === 'worker' || role === 'builder') s.buildings[job].worker = p.id;
    if (to >= 0) this.go(p, to);
    return true;
  }

  private stepCost(a: number, b: number): number { return 1 + Math.abs(this.s.h[a] - this.s.h[b]) * 0.5; }
  tileOf(p: Person): number { return p.route[Math.min(p.route.length - 1, Math.floor(p.ri + 0.5))]; }
  private go(p: Person, to: number): void {
    const s = this.s;
    const from = this.tileOf(p);
    // buildings are slow to cross, not walls: nobody can ever be shut in
    p.route = findPath(from, to, (a, b) => {
      if (s.h[b] <= 0) return Infinity;
      const paved = s.road[b] || s.post[b];
      return (paved ? 1 : 1.4) + Math.abs(s.h[a] - s.h[b]) * 0.7 + (s.occ[b] && b !== to ? 12 : 0);
    }) ?? [to];
    p.ri = 0;
  }
  /** walk on; true once at the end of the route */
  private walk(p: Person, speed: number): boolean {
    const last = p.route.length - 1;
    const i = Math.floor(p.ri);
    if (i >= last) return true;
    p.ri = Math.min(last, p.ri + (speed * STEP) / this.stepCost(p.route[i], p.route[i + 1]));
    return p.ri >= last;
  }
  private sendHome(p: Person): void {
    if (p.item) { this.salvage(this.s.items[p.item]); p.item = 0; }
    p.carry = null;
    p.role = 'home';
    p.job = 0;
    p.st = 'walk';
    this.go(p, this.s.posts[this.lander.post].t);
  }

  private runPerson(p: Person): void {
    const s = this.s;
    switch (p.role) {
      case 'home':
        if (this.walk(p, 2)) { delete s.people[p.id]; if (!p.porter) s.idle++; }
        return;
      case 'hauler': return this.runHauler(p);
      case 'digger': return this.runDigger(p);
      case 'builder': {
        const b = s.buildings[p.job];
        if (!b || b.phase !== 'supply' || b.paused) { if (b?.worker === p.id) b.worker = 0; return this.sendHome(p); }
        if (p.st === 'join') { if (this.walk(p, 2)) p.st = 'work'; return; }
        const cost = sum(bdef(b.type).cost);
        const before = b.progress;
        b.progress = Math.min(sum(b.stock) / cost, b.progress + STEP / (cost * 1.6));
        p.st = b.progress > before ? 'work' : 'idle';
        if (b.progress >= 1 - 1e-9) { b.worker = 0; this.finish(b); this.sendHome(p); }
        return;
      }
      case 'worker': return this.runWorker(p);
    }
  }

  private runHauler(p: Person): void {
    const s = this.s;
    const seg = s.segs[p.job];
    if (p.st === 'carry') {
      const it = s.items[p.item];
      const post = it && s.posts[it.post];
      if (!it || !post) return this.sendHome(p);
      if (!this.walk(p, 1.9)) return;
      p.item = 0;
      p.carry = null;
      if (seg) seg.moved++;
      this.arrive(it, post.id);
      if (!seg) return this.sendHome(p);
      if (!this.pickUp(p, seg, post.id)) this.along(p, seg, seg.tiles[seg.tiles.length >> 1], 'wait');
      return;
    }
    if (!seg) {
      for (const it of Object.values(s.items)) if (it.by === p.id) it.by = 0;
      return this.sendHome(p);
    }
    const there = this.walk(p, 1.9);
    if (p.st === 'join') { if (there) p.st = 'wait'; return; }
    if (p.st === 'fetch') {
      if (!there) return;
      for (const id of s.posts[p.target].items) if (s.items[id].by === p.id) s.items[id].by = 0;
      if (!this.pickUp(p, seg, p.target)) p.st = 'wait';
      return;
    }
    const a = this.choose(seg, seg.a), b = this.choose(seg, seg.b);
    const it = a && b ? (this.rank(a) <= this.rank(b) ? a : b) : a ?? b;
    if (!it) return;
    it.by = p.id;
    p.target = it.post;
    this.along(p, seg, s.posts[it.post].t, 'fetch');
  }
  private along(p: Person, seg: Seg, to: number, st: string): void {
    const i = Math.max(0, seg.tiles.indexOf(this.tileOf(p)));
    const j = seg.tiles.indexOf(to);
    p.route = i <= j ? seg.tiles.slice(i, j + 1) : seg.tiles.slice(j, i + 1).reverse();
    p.ri = 0;
    p.st = st;
  }
  private rank(it: Item): number { return this.s.order.indexOf(it.g) - it.age / 12; }
  /** best item at `post` waiting for this segment; holds back while the far post is full */
  private choose(seg: Seg, post: number): Item | null {
    const s = this.s;
    const far = s.posts[seg.a === post ? seg.b : seg.a];
    const back = far.items.some((i) => s.items[i].next === seg.id);
    let best: Item | null = null;
    for (const id of s.posts[post].items) {
      const it = s.items[id];
      if (it.next !== seg.id || it.by) continue;
      const over = far.items.length >= POST_CAP * 2 || (far.items.length >= POST_CAP && it.age < 15);
      const jam = over && s.buildings[it.dest]?.post !== far.id && !back;
      if (!jam && (!best || this.rank(it) < this.rank(best))) best = it;
    }
    return best;
  }
  private pickUp(p: Person, seg: Seg, post: number): boolean {
    const it = this.choose(seg, post);
    if (!it) return false;
    const from = this.s.posts[post];
    from.items = from.items.filter((i) => i !== it.id);
    it.loc = 'carry';
    it.post = seg.a === post ? seg.b : seg.a;
    it.next = 0;
    it.by = p.id;
    p.item = it.id;
    p.carry = it.g;
    this.along(p, seg, this.s.posts[it.post].t, 'carry');
    return true;
  }

  /** how fast a building works in the biome it stands in */
  private pace(b: Building): number { return BIOMES[this.s.biome[b.t]].boost[b.type] ?? 1; }

  private runWorker(p: Person): void {
    const s = this.s;
    const b = s.buildings[p.job];
    if (!b || b.paused) { if (b) b.worker = 0; return this.sendHome(p); }
    const w = bdef(b.type).work;
    const door = s.posts[b.post].t;
    if (p.st === 'join' || p.st === 'back') {
      if (!this.walk(p, 1.8)) return;
      if (p.carry) { this.emit(b, p.carry); s.made[p.carry]++; p.carry = null; }
      p.st = 'in';
      p.timer = 1.2;
      return;
    }
    if (w.kind !== 'gather' && w.kind !== 'plant') return;
    if (p.st === 'out') {
      if (this.walk(p, 1.8)) { p.st = 'work'; p.timer = w.time / this.pace(b); }
      return;
    }
    p.timer -= STEP;
    if (p.st === 'work') {
      b.progress = 1 - Math.max(0, p.timer * this.pace(b)) / w.time;
      if (p.timer > 0) return;
      if (w.kind === 'plant') {
        if (this.plantable(p.target)) s.stalk[p.target] = 0.05;
      } else if (this.harvestable(p.target, w.from)) {
        p.carry = w.out;
        if (w.from === 'stalk') s.stalk[p.target] = 0;
        else this.cut(p.target);
      }
      p.target = -1;
      p.st = 'back';
      b.progress = 0;
      this.go(p, door);
      return;
    }
    if (p.timer > 0) return;
    p.timer = 1.5;
    if (w.kind === 'gather' && (b.out.length > 1 || this.atTarget(w.out))) return;
    const taken = new Set(this.people.map((q) => q.target));
    const t = around(b.t, w.radius).find((q) =>
      !taken.has(q) && (w.kind === 'plant' ? this.plantable(q) && dist(q, b.t) > 2 : this.harvestable(q, w.from)));
    b.spent = t === undefined;
    if (t === undefined) return;
    p.target = t;
    p.st = 'out';
    this.go(p, t);
  }
  private plantable(t: number): boolean {
    const s = this.s;
    return s.mat[t] === Mat.Regolith && !s.stalk[t] && !s.occ[t] && !s.road[t] && !s.post[t] && s.goals[t] === undefined;
  }
  /** take one unit from a tile's deposit; used-up tiles sink a level */
  private cut(t: number): void {
    const s = this.s;
    if (--s.amt[t] > 0) return;
    this.dirty.add(t);
    const deep = s.dep[t] === Dep.Rock && s.h[t] > 5;
    if (s.h[t] > 2) s.h[t]--;
    if (deep) s.amt[t] = 4;
    else { s.dep[t] = Dep.None; s.mat[t] = Mat.Regolith; }
  }

  private runBuilding(b: Building): void {
    const s = this.s;
    const post = s.posts[b.post];
    while (b.out.length && post.items.length < POST_CAP) {
      const it = s.items[b.out.shift()!];
      if (it) this.arrive(it, b.post);
    }
    if (b.phase === 'level') {
      if (footprint(b.t, bdef(b.type).size)!.every((q) => s.h[q] === b.h)) b.phase = 'supply';
      return;
    }
    if (b.phase !== 'active' || b.paused) return;
    const w = bdef(b.type).work;
    if (w.kind !== 'craft' && w.kind !== 'bloom' && w.kind !== 'home') return;
    if (w.kind === 'home' ? b.grown >= w.beds || this.population >= this.beds : s.people[b.worker]?.st !== 'in') return;
    if (this.lacks(b)) return;
    if (w.kind === 'craft') {
      if (b.out.length > 1 || (this.atTarget(w.out) && b.progress === 0)) return;
      if (w.mine && b.progress === 0) b.spent = !this.deposit(b.t, w.mine, w.radius!);
    }
    if (w.kind === 'bloom' && b.progress === 0) b.spent = !around(b.t, w.radius).some((q) => this.bloomable(q));
    if (b.spent) return;
    let speed = this.pace(b);
    if (b.type === 'glasshouse') speed += Math.min(1, around(b.t, 5).reduce((a, q) => a + s.life[q], 0) / 40);
    b.progress += (STEP * speed) / w.time;
    if (b.progress < 1) return;
    b.progress = 0;
    for (const [g, n] of Object.entries(w.use)) { add(b.stock, g as Good, -n!); s.used[g as Good] += n!; }
    if (w.kind === 'home') { b.grown++; s.idle++; }
    else if (w.kind === 'bloom') {
      let spray = w.tiles;
      for (const q of around(b.t, w.radius)) {
        if (spray <= 0) break;
        if (!this.bloomable(q)) continue;
        s.life[q] = 1;
        this.dirty.add(q);
        spray -= 1 / BIOMES[s.biome[q]].bloom;
      }
    } else {
      if (w.mine) {
        const q = this.deposit(b.t, w.mine, w.radius!);
        if (--s.amt[q] <= 0) { s.dep[q] = Dep.Rock; s.amt[q] = 4; this.dirty.add(q); }
      }
      for (let i = 0; i < w.n; i++) this.emit(b, w.out);
      s.made[w.out] += w.n;
    }
  }
  private finish(b: Building): void {
    const s = this.s;
    for (const [g, n] of Object.entries(b.stock)) s.used[g as Good] += n!;
    b.stock = {};
    b.phase = 'active';
    b.progress = 0;
    this.version++;
    if (bdef(b.type).claims) this.claim();
    this.say('good', `${BUILDINGS[b.type].name} finished`, b.t);
    if (b.type === 'skygate') s.won = true;
  }
  private claim(): void {
    const s = this.s;
    s.terr.fill(s.sandbox ? 1 : 0);
    for (const b of this.buildings) {
      const r = b.phase === 'active' ? bdef(b.type).claims : 0;
      if (r) for (const q of around(b.t + N + 1, r)) s.terr[q] = 1;
    }
    this.version++;
  }

  /** nearest tile a digger could work on, building sites first */
  private digTask(from: number): { t: number; to: number; free: boolean } | null {
    const s = this.s;
    const taken = new Set(this.people.map((q) => q.target));
    let best: { t: number; to: number; free: boolean } | null = null;
    let score = Infinity;
    const offer = (t: number, to: number, free: boolean, extra: number) => {
      const c = dist(from, t) + extra;
      if (c < score && !taken.has(t)) { score = c; best = { t, to, free }; }
    };
    for (const b of this.buildings) {
      if (b.phase !== 'level' || b.paused) continue;
      for (const q of footprint(b.t, bdef(b.type).size)!) if (s.h[q] !== b.h) offer(q, b.h, true, -b.prio * 100);
    }
    for (const [k, to] of Object.entries(s.goals)) {
      const t = Number(k);
      const cost = s.h[t] === 0 ? 3 : 1;
      if (to < s.h[t] || s.soil >= cost) {
        if (s.h[t] > 0 || neighbours(t).some((n) => s.h[n] > 0)) offer(t, to, false, 0);
      }
    }
    return best;
  }
  private runDigger(p: Person): void {
    const s = this.s;
    if (p.st === 'out') {
      if (this.walk(p, 2)) { p.st = 'work'; p.timer = 1; }
      return;
    }
    if (p.st === 'work') {
      p.timer -= STEP;
      if (p.timer > 0) return;
      if (!this.dig(p.target)) { p.target = -1; p.st = 'next'; } else p.timer = 1;
      return;
    }
    const diggers = this.people.filter((q) => q.role === 'digger').length;
    const task = diggers > s.diggers ? null : this.digTask(this.tileOf(p));
    if (!task) return this.sendHome(p);
    p.target = task.t;
    p.st = 'out';
    this.go(p, s.h[task.t] > 0 ? task.t : neighbours(task.t).find((n) => s.h[n] > 0)!);
  }
  /** move one level at a tile; false when nothing more can be done there */
  private dig(t: number): boolean {
    const s = this.s;
    const b = s.buildings[s.occ[t]];
    const site = b?.phase === 'level';
    const free = site || s.sandbox;
    const to = site ? b.h : s.goals[t];
    if (to === undefined || to === s.h[t]) { delete s.goals[t]; return false; }
    const fresh = s.h[t] === 0;
    const up = to > s.h[t];
    if (up && !free) {
      const cost = fresh ? 3 : 1;
      if (s.soil < cost) return false;
      s.soil -= cost;
    } else if (!up && !free) s.soil++;
    if (fresh) { s.h[t] = to; s.base[t] = to - 3; }
    else s.h[t] += up ? 1 : -1;
    s.stalk[t] = 0;
    s.life[t] = 0;
    if (up) { s.mat[t] = Mat.Regolith; s.dep[t] = Dep.None; s.amt[t] = 0; }
    this.dirty.add(t);
    if (s.h[t] !== to) return true;
    delete s.goals[t];
    return false;
  }

  /** once a second: stalks grow, and now and then one seeds itself on moss */
  private grow(): void {
    const s = this.s;
    for (let t = 0; t < TILES; t++)
      if (s.stalk[t] > 0 && s.stalk[t] < 1) s.stalk[t] = Math.min(1, s.stalk[t] + (BIOMES[s.biome[t]].grow * (s.life[t] ? 2 : 1)) / 80);
    if (this.roll() < 0.3) {
      const t = Math.floor(this.roll() * TILES);
      if (s.life[t] && this.plantable(t)) s.stalk[t] = 0.05;
    }
  }
  private meteor(): void {
    const s = this.s;
    s.nextMeteor = s.time + 200 + this.roll() * 160;
    for (let tries = 0; tries < 30; tries++) {
      const t = Math.floor(this.roll() * TILES);
      const hit = around(t, 2);
      if (hit.length < 13 || hit.some((q) => s.h[q] < 4 || s.occ[q] || s.road[q] || s.post[q])) continue;
      for (const q of hit) {
        s.h[q] -= dist(t, q) < 1.5 ? 2 : 1;
        s.stalk[q] = s.life[q] = 0;
        s.mat[q] = Mat.Rock;
        s.dep[q] = dist(t, q) < 1.5 ? Dep.Ore : Dep.Rock;
        s.amt[q] = 6;
        delete s.goals[q];
        this.dirty.add(q);
      }
      this.say('meteor', 'A meteor struck, and left ore in the crater', t);
      return;
    }
  }
}

function fresh(seed: number, sandbox: boolean): State {
  const blank = () => new Array<number>(TILES).fill(0);
  const share: Record<string, number> = {};
  for (const g of GOODS) for (const c of consumersOf(g)) share[shareKey(g, c)] = 5;
  return {
    ...generate(seed),
    v: VERSION, seed, time: 0, rolls: 0, nextId: 1,
    life: blank(), terr: blank(), occ: blank(), road: blank(), post: blank(),
    goals: {}, soil: 30, posts: {}, segs: {}, items: {}, buildings: {}, people: {},
    idle: sandbox ? CROWD : START_BEDS, builders: 3, diggers: 4,
    order: ['tool', 'alloy', 'panel', 'stone', 'greens', 'water', 'fibre', 'ice', 'ore', 'crystal'],
    share,
    target: Object.fromEntries(GOODS.map((g) => [g, 30])) as Record<Good, number>,
    made: zeroes(), used: zeroes(), nextMeteor: 240, jamSaid: -90, milestone: 0, won: false, sandbox,
  };
}
