import { SKYGATE_LIFE, bdef, Dep, type BType } from './defs';
import { doorOf } from './path';
import { advance } from './goals';
import { Colony } from './sim';
import { TILES, around, dist } from './terrain';

/** a plain scripted player for balance tests: it only uses the commands a person has */
export function bestSpot(c: Colony, type: BType, skip = new Set<number>()): number {
  const s = c.s;
  const w = bdef(type).work;
  const home = c.lander.t;
  let best = -1;
  let score = -Infinity;
  for (let t = 0; t < TILES; t++) {
    if (!s.terr[t] || skip.has(t) || c.blocked(type, t)) continue;
    const door = doorOf(t, bdef(type).size);
    let v = -dist(t, home) * 0.5;
    // leave a lane between buildings so roads fit
    v -= around(door, 2).filter((q) => s.occ[q]).length * 1.5;
    if (w.kind === 'gather') {
      const n = around(t, w.radius).filter((q) => (w.from === 'stalk' ? s.stalk[q] > 0 : s.dep[q] === w.from)).length;
      if (n < 6) continue;
      v += Math.min(n, 40) * 0.5;
    }
    if (type === 'nursery') v -= Math.min(...c.buildings.filter((b) => b.type === 'cutter').map((b) => dist(b.t, t)));
    if (w.kind === 'bloom') v += around(t, w.radius).filter((q) => s.mat[q] === 1 && !s.life[q]).length * 0.15;
    if (w.kind === 'craft' && w.mine) v += around(t, w.radius!).filter((q) => s.dep[q] === w.mine).length * 3;
    if (type === 'beacon') {
      const ore = c.buildings.some((b) => b.type === 'beacon' && around(b.t, 10).some((q) => s.dep[q] === Dep.Ore));
      const want = ore ? Dep.Crystal : Dep.Ore;
      let near = 99;
      for (let q = 0; q < TILES; q++) if (s.dep[q] === want) near = Math.min(near, dist(q, t));
      v = -near;
    }
    if (v > score) { score = v; best = t; }
  }
  return best;
}

const PLAN: BType[] = [
  'cutter', 'quarry', 'mill', 'nursery', 'icerig', 'melter', 'glasshouse', 'cutter', 'habitat', 'beacon', 'beacon', 'nursery',
  'oremine', 'crystalmine', 'smelter', 'toolworks', 'icerig', 'melter', 'bloomer', 'glasshouse', 'bloomer', 'habitat', 'skygate',
];

/** play until the Skygate opens or `limit` seconds of colony time pass */
export function autoplay(c: Colony, limit: number, log?: (line: string) => void): void {
  const plan = [...PLAN];
  const skip = new Set<number>();
  /** worked-out mines that already have a successor planned */
  const replaced = new Set<number>();
  while (!c.s.won && c.s.time < limit) {
    const sites = c.buildings.filter((b) => b.phase !== 'active');
    if (sites.length < 3 && c.s.idle <= 5 && c.population >= c.beds && !sites.some((b) => b.type === 'habitat')) plan.unshift('habitat');
    const bloomers = c.buildings.filter((b) => b.type === 'bloomer');
    if (plan[0] === 'skygate' && c.living < SKYGATE_LIFE && bloomers.every((b) => b.spent)) plan.unshift('bloomer');
    for (const b of c.buildings) {
      if (b.spent && !replaced.has(b.id) && (b.type === 'oremine' || b.type === 'crystalmine')) { replaced.add(b.id); plan.unshift(b.type); }
    }
    const type = plan[0];
    const t = type && sites.length < 3 ? bestSpot(c, type, skip) : -1;
    if (t >= 0) {
      const b = c.place(type, t)!;
      if (c.autoConnect(b)) {
        plan.shift();
        log?.(`${Math.round(c.s.time)}s ${type} pop ${c.population} idle ${c.s.idle}`);
        if (type === 'skygate') b.prio = 2;
      } else {
        c.demolish(t);
        skip.add(t);
      }
    }
    c.run(5);
    for (const m of advance(c)) log?.(`${Math.round(c.s.time)}s * ${m.title}`);
  }
}
