import { rng } from './rng';
import { BIOMES, Bio } from './biomes';
import { Dep, Mat } from './defs';

export const N = 72;
export const TILES = N * N;
export const CENTER = (N >> 1) * N + (N >> 1);
export const tx = (t: number) => t % N;
export const tz = (t: number) => (t / N) | 0;
export const at = (x: number, z: number) => (x < 0 || z < 0 || x >= N || z >= N ? -1 : z * N + x);
export const dist = (a: number, b: number) => Math.hypot(tx(a) - tx(b), tz(a) - tz(b));
/** the four neighbours of a tile that lie on the map */
export function neighbours(t: number): number[] {
  const out: number[] = [];
  const x = tx(t);
  if (x > 0) out.push(t - 1);
  if (x < N - 1) out.push(t + 1);
  if (t >= N) out.push(t - N);
  if (t < TILES - N) out.push(t + N);
  return out;
}
/** offsets within a radius, nearest first; made once per radius */
const discs = new Map<number, { x: number; z: number }[]>();
function disc(r: number) {
  let d = discs.get(r);
  if (!d) {
    d = [];
    for (let z = -r; z <= r; z++) for (let x = -r; x <= r; x++) if (Math.hypot(x, z) <= r) d.push({ x, z });
    d.sort((a, b) => Math.hypot(a.x, a.z) - Math.hypot(b.x, b.z));
    discs.set(r, d);
  }
  return d;
}
/** tiles within `r` of `t`, nearest first */
export function around(t: number, r: number): number[] {
  const x = tx(t), z = tz(t);
  const out: number[] = [];
  for (const o of disc(r)) {
    const q = at(x + o.x, z + o.z);
    if (q >= 0) out.push(q);
  }
  return out;
}

export interface Terrain {
  /** top of each column; 0 = open space */
  h: number[];
  /** bottom of each column, may be negative */
  base: number[];
  mat: Mat[];
  dep: Dep[];
  /** units left in the deposit */
  amt: number[];
  /** index into BIOMES, set for empty space too so new land fits in */
  biome: number[];
  /** stalk growth 0..1; 0 = none */
  stalk: number[];
}

/** smooth value noise on a random lattice, 0..1 */
function noise2(seed: number, scale: number) {
  const r = rng(seed);
  const L = 64;
  const lattice = Array.from({ length: L * L }, r);
  const g = (x: number, z: number) => lattice[(z & (L - 1)) * L + (x & (L - 1))];
  const s = (v: number) => v * v * (3 - 2 * v);
  return (x: number, z: number) => {
    const fx = x / scale, fz = z / scale;
    const ix = Math.floor(fx), iz = Math.floor(fz);
    const u = s(fx - ix), v = s(fz - iz);
    const a = g(ix, iz) * (1 - u) + g(ix + 1, iz) * u;
    const b = g(ix, iz + 1) * (1 - u) + g(ix + 1, iz + 1) * u;
    return a * (1 - v) + b * v;
  };
}

interface Hill { x: number; z: number; r: number; top: number; dep: Dep }

interface Region { x: number; z: number; bio: number }

/** the home biome in the middle and four others round it, one of them twice */
function regions(r: () => number): Region[] {
  const homes = BIOMES.flatMap((b, i) => (b.home ? [i] : []));
  const home = homes[Math.floor(r() * homes.length)];
  const rest = BIOMES.map((_, i) => i).filter((i) => i !== home);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  const ring = [rest[0], rest[1], rest[2], rest[0], rest[3]];
  const turn = r() * Math.PI * 2;
  const c = N >> 1;
  return [
    { x: c, z: c, bio: home },
    ...ring.map((bio, i) => {
      const a = turn + ((i + (r() - 0.5) * 0.5) / ring.length) * Math.PI * 2;
      const d = 21 + r() * 5;
      return { x: c + Math.cos(a) * d, z: c + Math.sin(a) * d, bio };
    }),
  ];
}

/**
 * A floating shard: a ragged island with gentle ground, rock hills and ice fields. The hills
 * are placed, not left to noise, so every seed has stone near the lander and ore and crystal
 * further out.
 */
export function generate(seed: number): Terrain {
  const r = rng(seed);
  const edge = noise2(seed + 1, 11);
  const roll = noise2(seed + 2, 15);
  const fine = noise2(seed + 3, 4);
  const grove = noise2(seed + 4, 7);
  const lumps = noise2(seed + 5, 6);
  const c = N >> 1;
  /** ground relief that gives each biome its own lie of the land */
  const relief = (bio: number, x: number, z: number): number => {
    switch (bio) {
      case Bio.Dunes: return Math.sin((x + z * 0.6 + edge(x, z) * 12) * 0.55) * 1.3;
      case Bio.Fen: return -1.8 + fine(x, z);
      case Bio.Glass: return Math.floor(lumps(x, z) * 3) * 2 - 1.5;
      case Bio.Ember: return (1 - Math.abs(lumps(x, z) - 0.5) * 4) * 2.4;
      case Bio.Frost: return lumps(x, z) * 4 - 1;
      case Bio.Spore: return Math.max(0, lumps(x, z) - 0.5) * 7;
      case Bio.Comb: {
        // offset blocks of three tiles, like a honeycomb seen from above
        const row = Math.floor(z / 3);
        return Math.floor(lumps(Math.floor((x + (row % 2) * 1.5) / 3) * 5, row * 5) * 3) * 2 - 1;
      }
      default: return -1;
    }
  };

  const hills: Hill[] = [];
  const turn = r() * Math.PI * 2;
  const ring = (i: number, n: number, d: number) => {
    const a = turn + ((i + (r() - 0.5) * 0.35) / n) * Math.PI * 2;
    return { x: c + Math.cos(a) * d, z: c + Math.sin(a) * d };
  };
  hills.push({ ...ring(0, 6, 11), r: 4.5, top: 6, dep: Dep.Rock });
  const outer = [Dep.Ore, Dep.Crystal, Dep.Rock, Dep.Ore, Dep.Crystal];
  outer.forEach((dep, i) => hills.push({ ...ring(i + 1, 6, 18 + r() * 5), r: 5 + r() * 1.5, top: 7 + r() * 5, dep }));
  const ice = [ring(2.4, 6, 11), ring(4.5, 6, 21), ring(0.5, 6, 22)];

  const areas = regions(rng(seed + 77));

  const T: Terrain = {
    h: new Array(TILES).fill(0), base: new Array(TILES).fill(0), mat: new Array(TILES).fill(Mat.Void),
    dep: new Array(TILES).fill(Dep.None), amt: new Array(TILES).fill(0), stalk: new Array(TILES).fill(0), biome: new Array(TILES).fill(0),
  };
  for (let t = 0; t < TILES; t++) {
    const x = tx(t), z = tz(t);
    const dc = Math.hypot(x - c, z - c);
    // the nearest region wins, with a ragged border; the landing site holds on to a little more
    const near = areas.map((a, i) => Math.hypot(x - a.x, z - a.z) + (lumps(x + i * 17, z) - 0.5) * 9 - (i ? 0 : 2));
    const least = Math.min(...near);
    const bio = areas[near.indexOf(least)].bio;
    T.biome[t] = bio;
    const d = dc / (N * 0.5) + (edge(x, z) - 0.5) * 0.5;
    if (d >= 0.88 || x < 2 || z < 2 || x > N - 3 || z > N - 3) continue;
    const calm = Math.min(1, Math.max(0, (dc - 6) / 8)); // flat ground round the lander
    // relief fades from one biome into the next instead of stepping
    let blend = 0, weight = 0;
    areas.forEach((a, i) => {
      const w = Math.exp((least - near[i]) / 1.6);
      blend += w * relief(a.bio, x, z);
      weight += w;
    });
    let h = 6 + calm * ((roll(x, z) - 0.45) * (bio === Bio.Mirror ? 2 : 5) + blend / weight);
    let mat = Mat.Regolith;
    let dep = Dep.None;
    for (const k of hills) {
      const q = Math.hypot(x - k.x, z - k.z) / k.r;
      if (q >= 1) continue;
      const bump = (1 - q * q) * k.top * (0.75 + fine(x, z) * 0.5);
      if (bump < 0.8) continue;
      h += bump;
      mat = Mat.Rock;
      dep = k.dep !== Dep.Rock && q < 0.8 && fine(z + 9, x) > 0.42 ? k.dep : Dep.Rock;
    }
    if (mat === Mat.Regolith)
      for (const k of ice)
        if (Math.hypot(x - k.x, z - k.z) < 3 + fine(x, z) * 2) {
          mat = Mat.Ice;
          dep = Dep.Ice;
        }
    // a biome's own finds, away from the landing site
    if (mat === Mat.Regolith && dc > 12) {
      const f = fine(x + 31, z + 7);
      if (bio === Bio.Glass && f > 0.8) { mat = Mat.Rock; dep = Dep.Crystal; }
      else if (bio === Bio.Ember && f > 0.8) { mat = Mat.Rock; dep = Dep.Ore; }
      else if (bio === Bio.Frost && f > 0.7) { mat = Mat.Ice; dep = Dep.Ice; }
      else if (bio === Bio.Comb && f > 0.74) { mat = Mat.Rock; dep = Dep.Rock; }
    }
    T.h[t] = Math.max(2, Math.round(h));
    // + 0 turns -0 into 0, which JSON would do to a saved colony
    T.base[t] = Math.round(1 - Math.pow(0.88 - d, 0.7) * 22 - fine(x, z) * 4) + 0;
    T.mat[t] = mat;
    T.dep[t] = dep;
    T.amt[t] = dep === Dep.None ? 0 : dep === Dep.Rock ? 4 : dep === Dep.Ice ? 20 : 12;
    if (mat === Mat.Regolith && dc > 5 && grove(x, z) > 0.56 && r() < 0.45) T.stalk[t] = 0.6 + r() * 0.4;
  }
  dropIslets(T);
  return T;
}

/** keep only the land connected to the centre, so nothing is ever out of reach */
function dropIslets(T: Terrain): void {
  const seen = new Uint8Array(TILES);
  const queue = [CENTER];
  seen[CENTER] = 1;
  for (let i = 0; i < queue.length; i++)
    for (const n of neighbours(queue[i])) if (!seen[n] && T.h[n] > 0) { seen[n] = 1; queue.push(n); }
  for (let t = 0; t < TILES; t++)
    if (!seen[t]) { T.h[t] = T.base[t] = T.amt[t] = T.stalk[t] = 0; T.mat[t] = Mat.Void; T.dep[t] = Dep.None; }
}
