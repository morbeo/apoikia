/** Static rules of Apoikia: goods, terrain kinds, buildings and their recipes. */
export const GOODS = [
  'stone', 'fibre', 'panel', 'ice', 'water', 'greens', 'ore', 'crystal', 'alloy', 'tool',
] as const;
export type Good = (typeof GOODS)[number];
export type Stock = Partial<Record<Good, number>>;

export const GOOD_INFO: Record<Good, { name: string; color: number }> = {
  stone: { name: 'Stone', color: 0x8d86a8 },
  fibre: { name: 'Fibre', color: 0x2f9c86 },
  panel: { name: 'Panels', color: 0xf0c987 },
  ice: { name: 'Ice', color: 0xa9e2f5 },
  water: { name: 'Water', color: 0x3f8fe0 },
  greens: { name: 'Greens', color: 0x7cc14a },
  ore: { name: 'Ore', color: 0xb0532f },
  crystal: { name: 'Crystal', color: 0xb765e8 },
  alloy: { name: 'Alloy', color: 0x5d6c85 },
  tool: { name: 'Tools', color: 0xe8584a },
};

export const enum Mat { Void, Regolith, Rock, Ice }
/** what can be harvested from a tile */
export const enum Dep { None, Ore, Crystal, Ice, Rock }

export type Group = 'Materials' | 'Water & food' | 'Mining' | 'Colony' | 'Terraforming';
export type Work =
  /** worker walks to a tile, works there and brings back `out` */
  | { kind: 'gather'; from: 'stalk' | Dep.Rock | Dep.Ice; out: Good; radius: number; time: number }
  | { kind: 'plant'; radius: number; time: number }
  /** worker stays in; `mine` also uses up a deposit under the hill */
  | { kind: 'craft'; use: Stock; out: Good; n: number; time: number; mine?: Dep; radius?: number }
  | { kind: 'home'; use: Stock; beds: number; time: number }
  | { kind: 'bloom'; use: Stock; radius: number; time: number; tiles: number }
  | { kind: 'store' }
  | { kind: 'none' };

export interface BuildingDef {
  name: string;
  group: Group;
  size: 2 | 3;
  cost: Stock;
  work: Work;
  /** territory radius it claims once built */
  claims?: number;
  hint: string;
}

const def = (d: BuildingDef) => d;
export const BUILDINGS = {
  lander: def({ name: 'Lander', group: 'Colony', size: 3, cost: {}, work: { kind: 'store' }, claims: 12, hint: 'Your first store. Colonists without a job live here.' }),
  cutter: def({ name: 'Stalk cutter', group: 'Materials', size: 2, cost: { panel: 2 }, work: { kind: 'gather', from: 'stalk', out: 'fibre', radius: 8, time: 4 }, hint: 'Fells grown stalks nearby for fibre.' }),
  nursery: def({ name: 'Stalk nursery', group: 'Materials', size: 2, cost: { panel: 2 }, work: { kind: 'plant', radius: 6, time: 5 }, hint: 'Plants new stalks nearby. They grow twice as fast on moss.' }),
  mill: def({ name: 'Panel press', group: 'Materials', size: 2, cost: { panel: 2, stone: 2 }, work: { kind: 'craft', use: { fibre: 1 }, out: 'panel', n: 1, time: 7 }, hint: 'Presses fibre into building panels.' }),
  quarry: def({ name: 'Quarry', group: 'Materials', size: 2, cost: { panel: 3 }, work: { kind: 'gather', from: Dep.Rock, out: 'stone', radius: 7, time: 5 }, hint: 'Cuts stone from nearby rock. The hill shrinks as it goes.' }),
  icerig: def({ name: 'Ice rig', group: 'Water & food', size: 2, cost: { panel: 2, stone: 1 }, work: { kind: 'gather', from: Dep.Ice, out: 'ice', radius: 7, time: 4 }, hint: 'Cuts ice from nearby ice fields.' }),
  melter: def({ name: 'Melter', group: 'Water & food', size: 2, cost: { panel: 2, stone: 2 }, work: { kind: 'craft', use: { ice: 1 }, out: 'water', n: 2, time: 8 }, hint: 'Melts one ice into two water.' }),
  glasshouse: def({ name: 'Glasshouse', group: 'Water & food', size: 3, cost: { panel: 4, stone: 2 }, work: { kind: 'craft', use: { water: 1 }, out: 'greens', n: 1, time: 9 }, hint: 'Grows greens from water. Surrounding moss makes it faster.' }),
  oremine: def({ name: 'Ore mine', group: 'Mining', size: 2, cost: { panel: 4, stone: 2, tool: 1 }, work: { kind: 'craft', use: { greens: 1 }, out: 'ore', n: 3, time: 16, mine: Dep.Ore, radius: 6 }, hint: 'Must stand by rust-red ore. Miners eat greens.' }),
  crystalmine: def({ name: 'Crystal mine', group: 'Mining', size: 2, cost: { panel: 4, stone: 2, tool: 1 }, work: { kind: 'craft', use: { greens: 1 }, out: 'crystal', n: 3, time: 16, mine: Dep.Crystal, radius: 6 }, hint: 'Must stand by violet crystal. Miners eat greens.' }),
  smelter: def({ name: 'Smelter', group: 'Mining', size: 3, cost: { panel: 3, stone: 5, tool: 1 }, work: { kind: 'craft', use: { ore: 1, crystal: 1 }, out: 'alloy', n: 1, time: 12 }, hint: 'Burns crystal to turn ore into alloy.' }),
  toolworks: def({ name: 'Toolworks', group: 'Mining', size: 2, cost: { panel: 3, stone: 3, tool: 1 }, work: { kind: 'craft', use: { alloy: 1, panel: 1 }, out: 'tool', n: 1, time: 12 }, hint: 'Makes the tools that mines and the Skygate need.' }),
  habitat: def({ name: 'Habitat', group: 'Colony', size: 3, cost: { panel: 4, stone: 3 }, work: { kind: 'home', use: { greens: 1, water: 1 }, beds: 10, time: 14 }, hint: 'Beds for 10 more colonists. Each arrival needs greens and water.' }),
  beacon: def({ name: 'Beacon', group: 'Colony', size: 2, cost: { panel: 2, stone: 3 }, work: { kind: 'none' }, claims: 10, hint: 'Claims the land around it.' }),
  depot: def({ name: 'Depot', group: 'Colony', size: 3, cost: { panel: 4, stone: 4 }, work: { kind: 'store' }, claims: 5, hint: 'A second store. Goods go to whichever is closest.' }),
  bloomer: def({ name: 'Bloomer', group: 'Terraforming', size: 2, cost: { panel: 3, stone: 2 }, work: { kind: 'bloom', use: { water: 1 }, radius: 9, time: 8, tiles: 5 }, hint: 'Sprays water to spread living moss around it.' }),
  skygate: def({ name: 'Skygate', group: 'Terraforming', size: 3, cost: { panel: 24, stone: 24, crystal: 12, alloy: 20, tool: 8 }, work: { kind: 'none' }, hint: 'Links the shard to other worlds. Needs 300 living tiles first.' }),
} satisfies Record<string, BuildingDef>;
export type BType = keyof typeof BUILDINGS;
export const BTYPES = Object.keys(BUILDINGS) as BType[];
export const bdef = (t: BType): BuildingDef => BUILDINGS[t];

export const SKYGATE_LIFE = 300;

/** who competes for a good; 'site' stands for every construction site */
export type Consumer = BType | 'site';
export const inputsOf = (t: BType): Stock => {
  const w = bdef(t).work;
  return 'use' in w ? w.use : {};
};
export const consumersOf = (g: Good): Consumer[] => {
  const users: Consumer[] = BTYPES.filter((t) => inputsOf(t)[g]);
  return BTYPES.some((t) => bdef(t).cost[g]) ? ['site', ...users] : users;
};
/** goods a building makes, so targets are only offered where they do something */
export const outputOf = (t: BType): Good | null => {
  const w = bdef(t).work;
  return 'out' in w ? w.out : null;
};
