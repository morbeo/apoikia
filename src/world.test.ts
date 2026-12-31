import { describe, expect, it } from 'vitest';
import { BIOMES, Bio, SKIES, skyOf } from './biomes';
import { BTYPES, Dep, Mat, bdef } from './defs';
import { Game, SAVE_KEY, restore } from './game';
import { MODELS, PROPS, STALKS, VPT } from './models';
import { doorOf, findPath, footprint, type Rot } from './path';
import { Colony } from './sim';
import { CENTER, N, TILES, around, generate, neighbours } from './terrain';
import { CHUNK, chunkMesh } from './terrainMesh';
import { voxelMesh } from './voxel';

describe('terrain', () => {
  it.each([1, 7, 42, 999, 31337])('seed %i is one connected shard with everything a colony needs', (seed) => {
    const T = generate(seed);
    const seen = new Set([CENTER]);
    for (const t of seen) for (const n of neighbours(t)) if (T.h[n] > 0) seen.add(n);
    expect(seen.size).toBe(T.h.filter((h) => h > 0).length);
    const count = (d: Dep) => T.dep.filter((x) => x === d).length;
    expect(count(Dep.Ore)).toBeGreaterThan(15);
    expect(count(Dep.Crystal)).toBeGreaterThan(15);
    // stone, ice and stalks inside the first territory
    const near = around(CENTER, 12);
    expect(near.filter((t) => T.dep[t] === Dep.Rock).length).toBeGreaterThan(10);
    expect(near.filter((t) => T.dep[t] === Dep.Ice).length).toBeGreaterThan(5);
    expect(near.filter((t) => T.stalk[t] > 0).length).toBeGreaterThan(5);
    for (let t = 0; t < TILES; t++) if (T.h[t] > 0) expect(T.base[t]).toBeLessThan(T.h[t]);
  });
  it('the same seed gives the same shard', () => expect(generate(5)).toEqual(generate(5)));
});

describe('biomes', () => {
  it('every shard mixes at least four, with a friendly one round the lander', () => {
    const seen = new Set<number>();
    for (let seed = 1; seed <= 12; seed++) {
      const T = generate(seed);
      const count = new Map<number, number>();
      T.biome.forEach((b, t) => { if (T.h[t] > 0) count.set(b, (count.get(b) ?? 0) + 1); });
      expect([...count.values()].filter((n) => n > 60).length, `seed ${seed}`).toBeGreaterThanOrEqual(4);
      expect(BIOMES[T.biome[CENTER]].home).toBe(true);
      expect(new Set(around(CENTER, 5).map((t) => T.biome[t])).size).toBe(1);
      for (const b of count.keys()) seen.add(b);
    }
    expect(seen.size).toBe(BIOMES.length);
  });
  it('each has its own plant and scenery that fit on a tile', () => {
    expect(BIOMES).toHaveLength(8);
    expect(STALKS).toHaveLength(8);
    expect(PROPS).toHaveLength(8);
    for (const boxes of [...STALKS, ...PROPS.map((p) => p.boxes)])
      for (const [x, y, z, w, , d] of boxes) {
        expect(Math.min(x, y, z)).toBeGreaterThanOrEqual(0);
        expect(Math.max(x + w, z + d)).toBeLessThanOrEqual(5);
      }
    expect(new Set(SKIES.map((_, i) => skyOf(i))).size).toBe(SKIES.length);
  });
  it('stalks grow at the pace of their biome, and spores carry moss further', () => {
    const grown = (bio: number) => {
      const c = new Colony(3);
      const t = CENTER + 5 * N;
      c.s.biome[t] = bio;
      c.s.stalk[t] = 0.1;
      c.run(10);
      return c.s.stalk[t] - 0.1;
    };
    expect(grown(Bio.Fen)).toBeCloseTo(grown(Bio.Dunes) * 2);
    expect(grown(Bio.Frost)).toBeCloseTo(grown(Bio.Dunes) / 2);
    const moss = (bio: number) => {
      const c = new Colony(3);
      c.s.biome.fill(bio);
      const b = c.place('bloomer', CENTER + 4 * N)!;
      b.phase = 'active';
      b.stock = { water: 1 };
      c.autoConnect(b);
      // the first spray only
      for (let i = 0; i < 400 && !c.living; i++) c.step();
      return c.living;
    };
    expect(moss(Bio.Dunes)).toBe(5);
    expect(moss(Bio.Spore)).toBe(10);
  });
  it('the build hint names a boost', () => {
    const c = new Colony(3);
    c.s.biome.fill(Bio.Ember);
    expect(c.advice('smelter', CENTER + 4 * N)).toContain('1.5× faster in the Ember Scar');
    expect(c.advice('mill', CENTER + 4 * N)).toBeNull();
  });
});

describe('paths', () => {
  it('the door goes round the building, always right beside its wall', () => {
    const t = 10 * N + 10;
    expect(([0, 1, 2, 3] as Rot[]).map((r) => doorOf(t, 3, r) - t)).toEqual([3 * N + 1, 3 + N, -N + 1, -1 + N]);
    expect(([0, 1, 2, 3] as Rot[]).map((r) => doorOf(t, 2, r) - t)).toEqual([2 * N + 1, 2, -N, -1 + N]);
    expect(doorOf(0, 2, 2)).toBe(-1);
  });
  it('goes round walls and gives up when shut in', () => {
    const wall = (b: number) => (b % N === 10 && b < 20 * N ? Infinity : 1);
    const p = findPath(5 * N + 5, 5 * N + 15, (_, b) => wall(b))!;
    expect(p).toHaveLength(1 + 10 + 30);
    expect(findPath(0, 50, () => Infinity)).toBeNull();
    expect(findPath(4, 4, () => 1)).toEqual([4]);
  });
  it('footprints stay on the map', () => {
    expect(footprint(0, 3)).toHaveLength(9);
    expect(footprint(N - 2, 3)).toBeNull();
  });
});

describe('meshes', () => {
  it('hides faces between voxels and orders them bottom to top', () => {
    const m = voxelMesh([[0, 0, 0, 1, 2, 1, 0xffffff]], 1, 1);
    expect(m.position.length / 18).toBe(10);
    const ys = m.position.filter((_, i) => i % 18 === 1);
    expect(ys[0]).toBeLessThanOrEqual(ys[ys.length - 1]);
    expect(voxelMesh([[0, 0, 0, 2, 1, 1, 1], [0, 0, 0, 1, 1, 1, -1]], 2, 1).position.length / 18).toBe(6);
  });
  it('building models stay on their own plot', () => {
    for (const t of BTYPES)
      for (const [x, y, z, w, , d] of MODELS[t]) {
        const edge = bdef(t).size * VPT;
        expect(Math.min(x, y, z), t).toBeGreaterThanOrEqual(0);
        expect(Math.max(x + w, z + d), t).toBeLessThanOrEqual(edge);
      }
  });
  it('a lone column has a top, a bottom and its sides', () => {
    const blank = () => new Array<number>(TILES).fill(0);
    const s = { h: blank(), base: blank(), mat: blank() as Mat[], life: blank(), biome: blank() };
    const t = 5 * N + 5;
    s.h[t] = 3;
    s.mat[t] = Mat.Regolith;
    expect(chunkMesh(s, 0, 0).position.length / 18).toBe(2 + 4 * 3);
    expect(chunkMesh(s, 1, 0).position).toHaveLength(0);
    expect(N % CHUNK).toBe(0);
  });
});

describe('game', () => {
  const store = () => {
    const m = new Map<string, string>();
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) };
  };
  it('runs at the chosen speed and pauses', () => {
    const g = new Game(new Colony(3));
    g.setSpeed(2);
    for (let i = 0; i < 20; i++) g.update(0.05);
    expect(g.colony.s.time).toBeCloseTo(2, 0);
    g.togglePause();
    const t = g.colony.s.time;
    g.update(1);
    expect(g.colony.s.time).toBe(t);
    g.togglePause();
    expect(g.speed).toBe(2);
  });
  it('places a building with its road, and explains a bad spot', () => {
    const g = new Game(new Colony(3));
    g.setTool({ kind: 'build', type: 'mill' });
    g.tap(g.colony.lander.t);
    expect(g.toasts[0].text).toBe('Something stands here');
    g.move(CENTER + 5 * N);
    expect(g.hint()).toBeNull();
    g.tap(CENTER + 5 * N);
    expect(g.selected?.type).toBe('mill');
    expect(g.colony.connected(g.selected!)).toBe(true);
    expect(g.tool.kind).toBe('look');
  });
  it('turns the building in hand, then the standing one with its road', () => {
    const g = new Game(new Colony(3));
    g.setTool({ kind: 'build', type: 'mill' });
    g.rotate();
    g.tap(CENTER + 5 * N);
    const b = g.selected!;
    expect(b.rot).toBe(1);
    g.rotate();
    expect(b.rot).toBe(2);
    expect(g.colony.connected(b)).toBe(true);
    g.picked = g.colony.lander.id;
    g.rotate();
    expect(g.colony.lander.rot).toBe(0);
  });
  it('pointing at the ground names its biome', () => {
    const g = new Game(new Colony(3));
    g.move(CENTER + 5 * N);
    expect(g.hint()?.text).toContain(BIOMES[g.colony.s.biome[CENTER]].name);
  });
  it('lays a road in two taps and removes it', () => {
    const g = new Game(new Colony(3));
    const a = g.colony.s.posts[g.colony.lander.post].t;
    g.pickTool('road');
    g.tap(a);
    g.tap(a + 4 * N);
    expect(Object.keys(g.colony.s.segs)).toHaveLength(1);
    g.pickTool('post');
    g.tap(a + 2 * N);
    expect(Object.keys(g.colony.s.segs)).toHaveLength(2);
    g.pickTool('demolish');
    g.move(a + N);
    g.tap(a + N);
    expect(Object.keys(g.colony.s.segs)).toHaveLength(1);
    g.tap(g.colony.lander.t);
    expect(g.toasts.some((t) => t.text === 'The lander stays')).toBe(true);
    g.back();
    expect(g.tool.kind).toBe('look');
  });
  it('a paint stroke changes each tile once', () => {
    const g = new Game(new Colony(3));
    const t = CENTER + 5 * N;
    g.pickTool('shape');
    g.paintStart(t);
    g.paint(t);
    g.paint(t + 1);
    expect(g.colony.s.goals[t]).toBe(g.colony.s.h[t] + 1);
    g.setTool({ kind: 'shape', brush: 'level', size: 1 });
    g.paintStart(t);
    expect(g.colony.s.goals[t]).toBeUndefined();
  });
  it('a biome that changes how moss or stalks grow says so', () => {
    for (const b of BIOMES) {
      if (b.bloom !== 1) expect(b.trait, b.name).toMatch(/moss|bloomers/);
      if (b.grow !== 1) expect(b.trait, b.name).toMatch(/stalks/);
    }
  });
  it('the guide can be turned off for good, but refusals still explain themselves', () => {
    const s = store();
    const g = new Game(new Colony(3), s);
    expect(g.guided).toBe(true);
    g.setGuide(false);
    g.move(CENTER + 5 * N);
    expect(g.hint()).toBeNull();
    g.tap(g.colony.lander.t);
    expect(g.selected).toBe(g.colony.lander);
    g.pickTool('road');
    expect(g.hint()).toBeNull();
    g.setTool({ kind: 'build', type: 'mill' });
    g.move(g.colony.lander.t);
    expect(g.hint()).toEqual({ text: 'Something stands here', ok: false });
    expect(new Game(new Colony(4), s).guide).toBe(false);
  });
  it('a sandbox is chosen with the shard and has no goals', () => {
    const g = new Game(new Colony(3));
    g.restart(5, true);
    expect([g.colony.s.sandbox, g.guide, g.guided]).toEqual([true, true, false]);
    g.restart(5);
    expect(g.colony.s.sandbox).toBe(false);
  });
  it('saves by itself, restores, and starts afresh', () => {
    const s = store();
    const g = new Game(new Colony(3), s);
    for (let i = 0; i < 210; i++) g.update(0.1);
    expect(s.getItem(SAVE_KEY)).not.toBeNull();
    expect(restore(s, null).s.seed).toBe(3);
    expect(restore(s, null).s.time).toBeGreaterThan(15);
    expect(restore(s, 8).s.time).toBe(0);
    g.restart(9);
    expect(restore(s, null).s.seed).toBe(9);
    s.setItem(SAVE_KEY, '{');
    expect(restore(s, 4).s.seed).toBe(4);
  });
});
