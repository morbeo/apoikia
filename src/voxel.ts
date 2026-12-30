import { rng } from './rng';

/** [x, y, z, width, height, depth, colour] in voxels; colour -1 carves */
export type Box = [number, number, number, number, number, number, number];
export interface MeshData { position: number[]; normal: number[]; color: number[] }

/** corners of each cube face, counter-clockwise seen from outside */
export const FACES: { n: [number, number, number]; c: [number, number, number][] }[] = [
  { n: [1, 0, 0], c: [[1, 0, 1], [1, 0, 0], [1, 1, 0], [1, 1, 1]] },
  { n: [-1, 0, 0], c: [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]] },
  { n: [0, 1, 0], c: [[0, 1, 1], [1, 1, 1], [1, 1, 0], [0, 1, 0]] },
  { n: [0, -1, 0], c: [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]] },
  { n: [0, 0, 1], c: [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]] },
  { n: [0, 0, -1], c: [[1, 0, 0], [0, 0, 0], [0, 1, 0], [1, 1, 0]] },
];
const srgb = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
/** hex → linear rgb, scaled by `k` */
export const tint = (hex: number, k = 1): [number, number, number] => [
  srgb(((hex >> 16) & 255) / 255) * k, srgb(((hex >> 8) & 255) / 255) * k, srgb((hex & 255) / 255) * k,
];
export function quad(m: MeshData, face: number, o: number[], s: number[], shade: (corner: number) => [number, number, number]): void {
  const f = FACES[face];
  for (const i of [0, 1, 2, 0, 2, 3]) {
    const c = f.c[i];
    m.position.push(o[0] + c[0] * s[0], o[1] + c[1] * s[1], o[2] + c[2] * s[2]);
    m.normal.push(...f.n);
    m.color.push(...shade(i));
  }
}

/**
 * Boxes → one mesh of visible voxel faces, centred on x/z. Faces come out bottom to top, so
 * drawing only the first part of the mesh shows a building half built.
 */
export function voxelMesh(boxes: Box[], width: number, scale: number): MeshData {
  const cells = new Map<string, number>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  for (const [x, y, z, w, h, d, c] of boxes)
    for (let i = x; i < x + w; i++) for (let j = y; j < y + h; j++) for (let k = z; k < z + d; k++)
      if (c < 0) cells.delete(key(i, j, k));
      else cells.set(key(i, j, k), c);
  const list = [...cells].map(([k, c]) => ({ p: k.split(',').map(Number), c })).sort((a, b) => a.p[1] - b.p[1]);
  const r = rng(7);
  const m: MeshData = { position: [], normal: [], color: [] };
  for (const { p, c } of list) {
    const col = tint(c, 0.94 + r() * 0.12);
    FACES.forEach((f, i) => {
      if (cells.has(key(p[0] + f.n[0], p[1] + f.n[1], p[2] + f.n[2]))) return;
      quad(m, i, [(p[0] - width / 2) * scale, p[1] * scale, (p[2] - width / 2) * scale], [scale, scale, scale], () => col);
    });
  }
  return m;
}
