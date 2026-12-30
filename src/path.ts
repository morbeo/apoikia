import { N, TILES, at, neighbours, tx, tz } from './terrain';

/** A* over the tile grid. `cost(from, to)` returns Infinity for a forbidden step and at least 1 otherwise. */
export function findPath(from: number, to: number, cost: (a: number, b: number) => number): number[] | null {
  if (from === to) return [from];
  const g = new Float64Array(TILES).fill(Infinity);
  const prev = new Int32Array(TILES).fill(-1);
  const done = new Uint8Array(TILES);
  const est = (t: number) => Math.abs(tx(t) - tx(to)) + Math.abs(tz(t) - tz(to));
  const heap: { t: number; f: number }[] = [];
  const push = (t: number, f: number) => {
    let i = heap.length;
    heap.push({ t, f });
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heap[p].f <= f) break;
      heap[i] = heap[p];
      i = p;
    }
    heap[i] = { t, f };
  };
  const pop = () => {
    const top = heap[0];
    const last = heap.pop()!;
    if (heap.length) {
      let i = 0;
      for (;;) {
        let k = 2 * i + 1;
        if (k >= heap.length) break;
        if (k + 1 < heap.length && heap[k + 1].f < heap[k].f) k++;
        if (heap[k].f >= last.f) break;
        heap[i] = heap[k];
        i = k;
      }
      heap[i] = last;
    }
    return top.t;
  };
  g[from] = 0;
  push(from, est(from));
  while (heap.length) {
    const t = pop();
    if (done[t]) continue;
    if (t === to) {
      const path = [t];
      for (let q = prev[t]; q >= 0; q = prev[q]) path.push(q);
      return path.reverse();
    }
    done[t] = 1;
    for (const n of neighbours(t)) {
      if (done[n]) continue;
      const c = g[t] + cost(t, n);
      if (c < g[n]) {
        g[n] = c;
        prev[n] = t;
        push(n, c + est(n));
      }
    }
  }
  return null;
}

/** tiles of a size×size footprint whose north-west corner is `t`, or null off the map */
export function footprint(t: number, size: number): number[] | null {
  if (t < 0 || tx(t) + size > N || tz(t) + size > N) return null;
  const out: number[] = [];
  for (let z = 0; z < size; z++) for (let x = 0; x < size; x++) out.push(t + z * N + x);
  return out;
}
/** quarter turns counter-clockwise seen from above; the door faces south, east, north, west */
export type Rot = 0 | 1 | 2 | 3;
/** the tile in front of a building's door, where its post stands; -1 off the map */
export function doorOf(t: number, size: number, rot: Rot = 0): number {
  const near = size >> 1, far = size - 1 - near;
  const x = tx(t) + [near, size, far, -1][rot];
  const z = tz(t) + [size, far, -1, near][rot];
  return at(x, z);
}
