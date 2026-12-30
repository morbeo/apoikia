import { SKYGATE_LIFE, type BType } from './defs';
import type { Colony } from './sim';

export interface Milestone {
  title: string;
  how: string;
  /** building the build menu should point at */
  build?: BType;
  /** 0..1 */
  progress(c: Colony): number;
}
const built = (type: BType) => (c: Colony) => {
  const best = Math.max(0, ...c.buildings.filter((b) => b.type === type).map((b) => (b.phase === 'active' ? 1 : 0.1 + b.progress * 0.8)));
  return best;
};
const all = (...types: BType[]) => (c: Colony) => types.reduce((a, t) => a + built(t)(c), 0) / types.length;

/** the guided route from landing to the Skygate, one step at a time */
export const MILESTONES: Milestone[] = [
  { title: 'Cut the first stalks', build: 'cutter', how: 'Place a Stalk cutter among the tall stalks. Its road to the lander is laid for you.', progress: built('cutter') },
  { title: 'Press panels, cut stone', build: 'mill', how: 'A Panel press turns fibre into panels. Put a Quarry by the grey rock.', progress: all('mill', 'quarry') },
  { title: 'Keep the stalks coming', build: 'nursery', how: 'Cutters run out of stalks. A Nursery beside them replants.', progress: built('nursery') },
  { title: 'Water and greens', build: 'icerig', how: 'Ice rig on the pale ice, then a Melter, then a Glasshouse.', progress: all('icerig', 'melter', 'glasshouse') },
  { title: 'Make room for more', build: 'habitat', how: 'Every workplace takes one colonist, and a few stay free to build and dig. Habitats bring more.', progress: built('habitat') },
  { title: 'Claim more land', build: 'beacon', how: 'Put a Beacon near the edge of your territory, towards ore (rust) and crystal (violet).', progress: built('beacon') },
  { title: 'Into the hills', build: 'oremine', how: 'Build an Ore mine and a Crystal mine beside their deposits. Miners eat greens.', progress: all('oremine', 'crystalmine') },
  { title: 'Smelt and forge', build: 'smelter', how: 'A Smelter makes alloy, the Toolworks makes tools. Raise their priority if goods run short.', progress: all('smelter', 'toolworks') },
  { title: 'Bring the shard to life', build: 'bloomer', how: `Bloomers spread moss with water. Reach ${SKYGATE_LIFE} living tiles.`, progress: (c) => c.living / SKYGATE_LIFE },
  { title: 'Open the Skygate', build: 'skygate', how: 'The Skygate takes a lot of everything. Set it to high priority.', progress: built('skygate') },
];

/** move past finished milestones; returns the ones just completed */
export function advance(c: Colony): Milestone[] {
  const done: Milestone[] = [];
  while (c.s.milestone < MILESTONES.length && MILESTONES[c.s.milestone].progress(c) >= 1) done.push(MILESTONES[c.s.milestone++]);
  return done;
}
