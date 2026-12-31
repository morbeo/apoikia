import type { BType } from './defs';

/** One kind of country. Every shard mixes a home biome with several others. */
export interface Biome {
  name: string;
  /** what it means for the player, in one short phrase */
  trait: string;
  /** can surround the landing site */
  home: boolean;
  /** three shades of open ground */
  ground: [number, number, number];
  /** just under the surface */
  soil: number;
  rock: number;
  moss: [number, number, number];
  /** stalk growth speed */
  grow: number;
  /** how much ground a bloomer covers per spray; its reach stays the same */
  bloom: number;
  /** work speed of buildings that stand here */
  boost: Partial<Record<BType, number>>;
}

export const BIOMES: Biome[] = [
  { name: 'Amber Dunes', trait: 'glasshouses grow 1.3× faster', home: true, ground: [0xf0c9a0, 0xecc296, 0xf4d1ab], soil: 0xd99a7c, rock: 0xa79fc4, moss: [0x7ad3a4, 0x6cc99c, 0x86dbae], grow: 1, bloom: 1, boost: { glasshouse: 1.3 } },
  { name: 'Glowcap Fen', trait: 'stalks grow twice as fast', home: true, ground: [0x93b7b0, 0x86aca9, 0x9fc2b4], soil: 0x6d8a96, rock: 0x7f92ad, moss: [0x58cfc0, 0x4cc3b8, 0x6adac6], grow: 2, bloom: 1, boost: {} },
  { name: 'Glass Steppe', trait: 'crystal mines work 1.5× faster', home: true, ground: [0xdff0dc, 0xd0e8d8, 0xeaf6e2], soil: 0xa9cdc4, rock: 0x9fc0cf, moss: [0x9be08a, 0x8dd67f, 0xabe89a], grow: 1, bloom: 1, boost: { crystalmine: 1.5 } },
  { name: 'Ember Scar', trait: 'smelters and melters work 1.5× faster, moss and stalks spread 30% slower', home: false, ground: [0xc8796b, 0xbb6c64, 0xd48873], soil: 0x9a5563, rock: 0x84627a, moss: [0xc6cf62, 0xb9c357, 0xd2da74], grow: 0.7, bloom: 0.7, boost: { smelter: 1.5, melter: 1.5 } },
  { name: 'Frost Hollow', trait: 'ice rigs work 1.5× faster, stalks grow slowly', home: false, ground: [0xe3ecfb, 0xd6e2f7, 0xeff4ff], soil: 0xa9bfe6, rock: 0x8fa2d0, moss: [0x86dcd6, 0x79d1ce, 0x98e6df], grow: 0.5, bloom: 1, boost: { icerig: 1.5 } },
  { name: 'Spore Meadow', trait: 'bloomers cover twice as much ground', home: true, ground: [0xf3b6c8, 0xeba9bf, 0xf8c4d1], soil: 0xc987ab, rock: 0xb392c9, moss: [0xa6dd7c, 0x99d271, 0xb5e68c], grow: 1, bloom: 2, boost: {} },
  { name: 'Comb Terraces', trait: 'quarries work 1.5× faster', home: false, ground: [0xf2cf5e, 0xe9c14f, 0xf7da78], soil: 0xc78f45, rock: 0xd9a24c, moss: [0x8fce6a, 0x82c25f, 0x9ed97b], grow: 1, bloom: 1, boost: { quarry: 1.5 } },
  { name: 'Mirror Flats', trait: 'flat ground, and habitats fill 1.5× faster', home: true, ground: [0xd5c8f2, 0xcabbee, 0xded4f7], soil: 0xa48fd0, rock: 0x8f86c0, moss: [0x7fd6b8, 0x72cbae, 0x90e0c5], grow: 1, bloom: 1, boost: { habitat: 1.5 } },
];
export const enum Bio { Dunes, Fen, Glass, Ember, Frost, Spore, Comb, Mirror }

/** sky of a shard: [below, low, horizon, above], and the neighbouring planet with its two rings */
export interface Sky { bands: [number, number, number, number]; planet: number; rings: [number, number] }
export const SKIES: Sky[] = [
  { bands: [0x9ea8ed, 0xedbddb, 0xffdbc2, 0xb3c2f7], planet: 0xb9a2ea, rings: [0xffe0b8, 0xf6a99a] },
  { bands: [0x8fcfd8, 0xb9e6d3, 0xfdf0c4, 0xa9dcee], planet: 0xf2a07e, rings: [0xfff0cf, 0x8fd0c4] },
  { bands: [0xc79be0, 0xf3a9bd, 0xffd0a0, 0xf4b9d6], planet: 0x7fc7c9, rings: [0xffe9a8, 0xd99be0] },
  { bands: [0x8eb2f0, 0xb7d3fb, 0xf1ecff, 0xc6c4fa], planet: 0xf0c35e, rings: [0xffffff, 0x9fb4f2] },
];
export const skyOf = (seed: number) => SKIES[seed % SKIES.length];
