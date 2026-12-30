import { describe, expect, it } from 'vitest';
import { GOODS, Mat, bdef, type BType } from './defs';
import { bestSpot } from './autoplay';
import { footprint } from './path';
import { Colony, POST_CAP, shareKey } from './sim';
import { CENTER, N, TILES, neighbours, tx, tz } from './terrain';

/** a colony with these buildings placed and joined up */
function colony(...types: BType[]): Colony {
  const c = new Colony(3);
  for (const t of types) expect(c.autoConnect(c.place(t, bestSpot(c, t))!)).toBe(true);
  return c;
}
const find = (c: Colony, type: BType) => c.buildings.find((b) => b.type === type)!;
/** every unit of a good, wherever it is */
const total = (c: Colony, g: string) =>
  c.buildings.reduce((a, b) => a + ((b.stock as Record<string, number>)[g] ?? 0), 0) + Object.values(c.s.items).filter((i) => i.g === g).length;
/** the lander's post; the ground south of it is flat and free */
const post = (c: Colony) => c.s.posts[c.lander.post].t;

describe('building', () => {
  it('levels, supplies and builds a connected site, then recycles it in full', () => {
    const c = colony('cutter');
    const b = find(c, 'cutter');
    expect(c.status(b).ok).toBe(true);
    c.run(1);
    b.phase = 'supply';
    expect(c.status(b)).toEqual({ text: 'On the way: panels', ok: true });
    b.phase = 'level';
    c.run(60);
    expect(b.phase).toBe('active');
    expect(total(c, 'panel')).toBe(32);
    expect(c.demolish(b.t)).toBe(true);
    expect(total(c, 'panel')).toBe(34);
    c.run(40);
    expect(c.population).toBe(20);
    expect(c.people.filter((p) => !p.porter)).toHaveLength(0);
  });
  it('leaves an unconnected site alone and says why', () => {
    const c = new Colony(3);
    const b = c.place('cutter', bestSpot(c, 'cutter'))!;
    c.run(40);
    expect(b.stock).toEqual({});
    expect(c.status(b)).toEqual({ text: 'No road to the lander', ok: false });
  });
  it('refuses bad spots with a reason', () => {
    const c = new Colony(3);
    expect(c.blocked('cutter', c.lander.t)).toBe('Something stands here');
    expect(c.blocked('cutter', 0)).toBe('Needs solid ground');
    expect(c.blocked('cutter', TILES - 1)).toBe('Off the map');
    expect(c.blocked('skygate', CENTER)).toContain('living tiles');
    expect(c.blocked('oremine', CENTER + 3 * N)).toBe('No ore close enough');
    const wild = c.s.h.findIndex((h, t) => h > 0 && !c.s.terr[t] && c.s.h[t + N + 1] > 0 && c.s.h[t + 1] > 0 && c.s.h[t + N] > 0 && c.s.h[t + 2 * N + 1] > 0);
    expect(c.blocked('cutter', wild)).toBe('Outside your territory');
  });
  it('a beacon claims land, and losing it gives the land up', () => {
    const c = colony('beacon');
    const before = c.s.terr.reduce((a, b) => a + b);
    c.run(90);
    expect(c.s.terr.reduce((a, b) => a + b)).toBeGreaterThan(before);
    c.demolish(find(c, 'beacon').t);
    expect(c.s.terr.reduce((a, b) => a + b)).toBe(before);
  });
});

describe('turning', () => {
  it('moves door, post and road, keeps every good, and work goes on', () => {
    const c = colony('cutter', 'quarry', 'mill');
    c.s.target.panel = 999;
    c.run(70);
    const b = find(c, 'mill');
    const count = () => total(c, 'panel') + c.s.used.panel - c.s.made.panel;
    const panels = count();
    for (let i = 0; i < 4; i++) {
      const rot = b.rot;
      expect(c.rotate(b)).toBe(true);
      expect(b.rot).not.toBe(rot);
      expect(c.s.posts[b.post].door).toBe(b.id);
      expect(Object.values(c.s.posts).filter((p) => p.door === b.id)).toHaveLength(1);
      expect(c.connected(b)).toBe(true);
      c.run(15);
    }
    const made = c.s.made.panel;
    c.run(120);
    expect(c.s.made.panel).toBeGreaterThan(made);
    expect(count()).toBe(panels);
  });
  it('a site can be turned while it is being built', () => {
    const c = colony('mill');
    c.run(8);
    expect(c.rotate(find(c, 'mill'))).toBe(true);
    c.run(80);
    expect(find(c, 'mill').phase).toBe('active');
  });
  it('the lander stays as it is', () => {
    const c = new Colony(3);
    expect(c.rotate(c.lander)).toBe(false);
  });
});

describe('roads', () => {
  it('splits long roads into stretches, and a post removed joins two up again', () => {
    const c = new Colony(3);
    const from = post(c);
    expect(c.buildRoad(from, from + 7 * N)).toBe(true);
    expect(Object.keys(c.s.segs)).toHaveLength(2);
    const mid = Object.values(c.s.posts).find((p) => p.t !== from && p.t !== from + 7 * N)!;
    c.demolish(mid.t);
    expect(Object.values(c.s.segs)).toHaveLength(1);
    expect(Object.values(c.s.segs)[0].tiles).toHaveLength(8);
    expect(c.addPost(from + 3 * N)).toBe(true);
    expect(Object.keys(c.s.segs)).toHaveLength(2);
    expect(c.addPost(from + 3 * N)).toBe(false);
  });
  it('makes a junction where a road crosses another', () => {
    const c = new Colony(3);
    const a = post(c) + N;
    c.buildRoad(a, a + 4 * N);
    c.buildRoad(a + 2 * N - 2, a + 2 * N + 2);
    const x = c.s.posts[c.s.post[a + 2 * N]];
    expect(c.segsAt(x.id)).toHaveLength(4);
  });
  it('building the same road twice changes nothing', () => {
    const c = new Colony(3);
    const a = post(c);
    c.buildRoad(a, a + 5 * N);
    const before = Object.keys(c.s.segs);
    c.buildRoad(a, a + 5 * N);
    expect(Object.keys(c.s.segs)).toEqual(before);
  });
  it('removing a road drops its loose posts and sends the porter home', () => {
    const c = new Colony(3);
    const a = post(c);
    c.buildRoad(a, a + 4 * N);
    c.run(10);
    expect(c.people).toHaveLength(1);
    expect(c.wouldDemolish(a + 2 * N)).toHaveLength(3);
    c.demolish(a + 2 * N);
    expect(Object.keys(c.s.posts)).toHaveLength(1);
    c.run(15);
    expect(c.people).toHaveLength(0);
    expect(c.population).toBe(20);
  });
});

describe('logistics', () => {
  it('never loses or invents goods while hauling, whatever is torn down', () => {
    const c = colony('cutter', 'quarry', 'nursery');
    const count = () => total(c, 'panel') + c.s.used.panel - c.s.made.panel;
    const panels = count();
    c.run(12);
    const roads = Object.values(c.s.segs).filter((g) => g.tiles.length > 2);
    c.demolish(roads[0].tiles[1]);
    c.run(20);
    expect(count()).toBe(panels);
  });
  it('serves the high-priority site first', () => {
    const c = new Colony(3);
    c.lander.stock = { panel: 2, stone: 0 };
    const a = c.place('cutter', bestSpot(c, 'cutter'))!;
    c.autoConnect(a);
    const b = c.place('nursery', bestSpot(c, 'nursery'))!;
    c.autoConnect(b);
    b.prio = 2;
    c.run(60);
    expect(b.stock.panel ?? 2).toBe(2);
    expect(b.phase).toBe('active');
    expect(a.stock.panel ?? 0).toBe(0);
  });
  it('a share of zero keeps a good back', () => {
    const c = new Colony(3);
    c.s.share[shareKey('panel', 'site')] = 0;
    const b = c.place('cutter', bestSpot(c, 'cutter'))!;
    c.autoConnect(b);
    c.run(40);
    expect(b.stock.panel ?? 0).toBe(0);
    expect(c.stored('panel')).toBe(34);
  });
  it('makers rest at the target and pausing frees the worker', () => {
    const c = colony('quarry');
    c.s.target.stone = 28;
    c.run(200);
    expect(c.stored('stone')).toBeGreaterThanOrEqual(28);
    expect(total(c, 'stone')).toBeLessThanOrEqual(31);
    const b = find(c, 'quarry');
    expect(c.status(b).text).toContain('Resting');
    b.paused = true;
    c.run(30);
    expect(c.s.idle).toBe(20);
    expect(c.status(b).text).toBe('Paused');
  });
  it('a jam holds goods back instead of piling them up without end', () => {
    const c = colony('cutter', 'quarry', 'mill', 'cutter', 'nursery');
    c.s.target.stone = c.s.target.fibre = c.s.target.panel = 999;
    c.run(500);
    for (const p of Object.values(c.s.posts)) expect(p.items.length).toBeLessThanOrEqual(POST_CAP * 2 + 2);
  });
  it('always keeps colonists back to build with', () => {
    const c = new Colony(3);
    c.lander.stock = { panel: 200, stone: 200 };
    for (let i = 0; i < 18; i++) { const t = bestSpot(c, 'mill'); if (t >= 0) c.autoConnect(c.place('mill', t)!); }
    c.run(300);
    expect(c.people.filter((p) => p.role === 'worker').length).toBeLessThanOrEqual(16);
    expect(c.buildings.every((b) => b.phase === 'active' || !c.connected(b))).toBe(true);
  });
});

describe('terraforming', () => {
  const plot = () => footprint(CENTER + 4 * N - 6, 2)!;
  it('diggers lower and raise ground, and soil balances', () => {
    const c = new Colony(3);
    const tiles = plot();
    const h = tiles.map((t) => c.s.h[t]);
    expect(c.shape(tiles, 'lower')).toBe(4);
    c.run(60);
    expect(tiles.map((t) => c.s.h[t])).toEqual(h.map((v) => v - 1));
    expect(c.s.soil).toBe(34);
    c.shape(tiles, 'raise');
    c.run(60);
    expect(tiles.map((t) => c.s.h[t])).toEqual(h);
    expect(c.s.soil).toBe(30);
    expect(c.s.idle).toBe(20);
  });
  it('waits when there is no soil, and orders can be taken back', () => {
    const c = new Colony(3);
    c.s.soil = 0;
    const [t] = plot();
    const h = c.s.h[t];
    c.shape([t], 'raise');
    c.run(20);
    expect(c.s.h[t]).toBe(h);
    c.shape([t], 'clear');
    expect(c.s.goals).toEqual({});
  });
  it('makes new land off the edge', () => {
    const c = new Colony(3);
    c.s.terr.fill(1);
    const t = c.s.h.findIndex((h, q) => h === 0 && c.shapeable(q) && neighbours(q).some((n) => c.s.h[n] > 0));
    expect(c.shape([t], 'lower')).toBe(0);
    c.shape([t], 'raise');
    c.run(60);
    expect(c.s.h[t]).toBeGreaterThan(0);
    expect(c.s.mat[t]).toBe(Mat.Regolith);
    expect(c.s.soil).toBe(27);
  });
  it('leaves roads and buildings alone', () => {
    const c = colony('cutter');
    const road = Object.values(c.s.segs)[0].tiles;
    expect(c.shape([...road, c.lander.t], 'lower')).toBe(0);
  });
});

describe('sandbox', () => {
  it('builds and digs at once, for free, anywhere', () => {
    const c = new Colony(3, true);
    const t = CENTER + 4 * N;
    const stock = { ...c.lander.stock };
    const b = c.place('smelter', t)!;
    expect(b.phase).toBe('active');
    expect(footprint(t, 3)!.every((q) => c.s.h[q] === b.h)).toBe(true);
    expect(c.lander.stock).toEqual(stock);
    const p = CENTER + 4 * N - 6;
    const h = c.s.h[p];
    c.shape([p], 'raise');
    c.shape([p], 'raise');
    expect(c.s.h[p]).toBe(h + 2);
    expect([c.s.soil, c.s.goals]).toEqual([30, {}]);
    expect(c.blocked('skygate', CENTER + 8 * N)).toBeNull();
    const far = c.s.h.findIndex((x) => x > 0);
    expect(c.s.terr[far]).toBe(1);
    c.demolish(t);
    expect(c.lander.stock).toEqual(stock);
  });
  it('still hauls goods, staffs every workplace and drops no meteors', () => {
    const c = new Colony(3, true);
    for (const type of ['cutter', 'mill', 'quarry'] as BType[]) c.autoConnect(c.place(type, bestSpot(c, type))!);
    c.supply(50);
    expect(c.stored('ore')).toBe(50);
    c.s.target.panel = 999;
    c.s.nextMeteor = 0;
    c.run(60);
    expect(c.s.made.panel).toBeGreaterThan(0);
    expect(c.events.some((e) => e.kind === 'meteor')).toBe(false);
    expect(Colony.load(c.save())!.s.sandbox).toBe(true);
  });
  it('normal colonies get no free goods', () => {
    const c = new Colony(3);
    c.supply(50);
    expect(c.stored('ore')).toBe(0);
  });
});

describe('saves and determinism', () => {
  it('a loaded colony carries on exactly like the original', () => {
    const c = colony('cutter', 'quarry', 'mill');
    c.run(50);
    const copy = Colony.load(JSON.stringify(c.s))!;
    c.run(60);
    copy.run(60);
    expect(copy.s).toEqual(c.s);
    expect(Colony.load('nope')).toBeNull();
    expect(Colony.load('{"v":0}')).toBeNull();
  });
  it('the compact save loads and keeps running', () => {
    const c = colony('cutter', 'quarry');
    c.run(30);
    const copy = Colony.load(c.save())!;
    copy.run(60);
    expect(copy.has('cutter')).toBe(true);
  });
  it('loads colonies saved before biomes and rotation', () => {
    const c = colony('cutter');
    const old = JSON.parse(c.save());
    delete old.biome;
    delete old.sandbox;
    for (const b of Object.values(old.buildings) as { rot?: number }[]) delete b.rot;
    const copy = Colony.load(JSON.stringify(old))!;
    copy.run(60);
    expect(copy.has('cutter')).toBe(true);
    expect(copy.rotate(find(copy, 'cutter'))).toBe(true);
  });
  it('a meteor leaves ore and hits nothing that was built', () => {
    const c = colony('cutter');
    c.run(60);
    c.s.nextMeteor = c.s.time;
    c.step();
    const hit = c.events.find((e) => e.kind === 'meteor')!;
    expect(c.s.dep[hit.t]).toBe(1);
    expect(c.s.occ[hit.t]).toBe(0);
    expect(tx(hit.t) + tz(hit.t)).toBeGreaterThan(0);
  });
});

it('every good is made by something or in the first stores, and every cost can be met', () => {
  const made = new Set(['stone', 'fibre', 'panel', 'ice', 'water', 'greens', 'ore', 'crystal', 'alloy', 'tool']);
  expect(new Set(GOODS)).toEqual(made);
  for (const g of Object.keys(bdef('skygate').cost)) expect(made.has(g)).toBe(true);
});
