import { BIOMES } from './biomes';
import { Mat } from './defs';
import { N, at } from './terrain';
import { FACES, quad, tint, type MeshData } from './voxel';

/** height of one terrain level in tiles */
export const LEVEL = 0.5;
export const CHUNK = 12;

type Columns = { h: number[]; base: number[]; mat: Mat[]; life: number[]; biome: number[] };

const ICE = 0xc4effb;
const STRATA = [0xd99a7c, 0xc98876, 0xb97a80, 0xa06f8b, 0x86658f, 0x6f5c8a];
/** repeatable per-block shade, so the ground isn't flat colour */
const grain = (x: number, y: number, z: number) => 0.95 + (((Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 1274126177)) >>> 8) % 100) / 1000;

/** visible faces of one CHUNK×CHUNK patch, in tile units with the map centred on 0 */
export function chunkMesh(s: Columns, cx: number, cz: number): MeshData {
  const m: MeshData = { position: [], normal: [], color: [] };
  const top = (x: number, z: number) => { const t = at(x, z); return t < 0 ? 0 : s.h[t]; };
  for (let z = cz * CHUNK; z < (cz + 1) * CHUNK; z++)
    for (let x = cx * CHUNK; x < (cx + 1) * CHUNK; x++) {
      const t = at(x, z);
      const h = s.h[t];
      if (h <= 0) continue;
      const base = s.base[t];
      const bio = BIOMES[s.biome[t]];
      const mat = s.mat[t];
      const hard = mat === Mat.Ice ? ICE : bio.rock;
      const shade = (x * 7 + z * 13 + ((x * z) >> 2)) % 3;
      const crust = s.life[t] ? bio.moss[shade] : mat === Mat.Regolith ? bio.ground[shade] : hard;
      const o = (y: number) => [x - N / 2, y * LEVEL, z - N / 2];
      const size = [1, LEVEL, 1];
      quad(m, 2, o(h - 1), size, (i) => {
        // darken corners that sit against higher ground
        const c = FACES[2].c[i];
        const dx = c[0] ? 1 : -1, dz = c[2] ? 1 : -1;
        const walls = +(top(x + dx, z) > h) + +(top(x, z + dz) > h) + +(top(x + dx, z + dz) > h);
        return tint(crust, grain(x, h, z) * (1 - walls * 0.13));
      });
      quad(m, 3, o(base), size, () => tint(STRATA[5], 0.8));
      for (const f of [0, 1, 4, 5]) {
        const n = at(x + FACES[f].n[0], z + FACES[f].n[2]);
        const nh = n < 0 ? 0 : s.h[n];
        const nb = nh > 0 ? s.base[n] : 0;
        for (let y = base; y < h; y++) {
          if (nh > 0 && y >= nb && y < nh) continue;
          const deep = h - 1 - y;
          const col = deep === 0 ? crust : mat !== Mat.Regolith && deep < 5 ? hard : deep < 3 ? bio.soil : STRATA[Math.min(5, Math.max(0, Math.floor((7 - y) / 4)))];
          quad(m, f, o(y), size, () => tint(col, grain(x, y, z) * (deep === 0 ? 0.97 : 0.93)));
        }
      }
    }
  return m;
}
