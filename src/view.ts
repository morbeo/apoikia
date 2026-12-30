import * as THREE from 'three';
import { rng } from './rng';
import { skyOf } from './biomes';
import { Dep, Mat, bdef, type BType, type Good } from './defs';
import { COLONIST, GOOD_SHAPE, MODELS, PORTER, POST, PROPS, STALKS, VPT, goodColor } from './models';
import { doorOf, footprint, type Rot } from './path';
import type { Building, Colony, Role } from './sim';
import { N, TILES, around, neighbours, tx, tz } from './terrain';
import { CHUNK, LEVEL, chunkMesh } from './terrainMesh';
import { voxelMesh, type Box, type MeshData } from './voxel';

const CH = N / CHUNK;
const ROLE_COLOR: Record<Role, number> = { hauler: 0xffffff, worker: 0x8fd3ff, builder: 0xffd75e, digger: 0xff9d7a, home: 0xe6dcff };

/** what the pointer is about to do, drawn on the ground */
export interface Preview {
  build?: { type: BType; t: number; rot: Rot; ok: boolean; radius: number };
  road?: { tiles: number[]; ok: boolean };
  tiles?: { list: number[]; color: number };
}

/** the same 0..1 for a tile every time, to place scenery */
const scatter = (t: number) => ((Math.imul(t + 1, 2654435761) >>> 9) % 10007) / 10007;

function geometry(m: MeshData): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(m.position, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(m.normal, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(m.color, 3));
  return g;
}

/** an InstancedMesh refilled from scratch whenever its contents change */
class Crowd {
  mesh: THREE.InstancedMesh;
  n = 0;
  private o = new THREE.Object3D();
  private c = new THREE.Color();
  constructor(scene: THREE.Scene, geo: THREE.BufferGeometry, mat: THREE.Material, private max: number, shadow = true) {
    this.mesh = new THREE.InstancedMesh(geo, mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow;
    this.mesh.receiveShadow = shadow;
    this.mesh.count = 0;
    this.mesh.setColorAt(0, this.c);
    scene.add(this.mesh);
  }
  begin(): void { this.n = 0; }
  put(x: number, y: number, z: number, sx: number, sy: number, sz: number, ry = 0, color = 0xffffff, rx = 0): void {
    if (this.n >= this.max) return;
    this.o.position.set(x, y, z);
    this.o.rotation.set(rx, ry, 0, 'YXZ');
    this.o.scale.set(sx, sy, sz);
    this.o.updateMatrix();
    this.mesh.setMatrixAt(this.n, this.o.matrix);
    this.mesh.setColorAt(this.n++, this.c.setHex(color));
  }
  end(): void {
    this.mesh.count = this.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor!.needsUpdate = true;
  }
}

export class View {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(32, 1, 1, 900);
  /** where the camera looks, and from where */
  look = { x: 0, z: 4, dist: 46, yaw: 0.7, pitch: 0.82 };
  traffic = false;
  private at = { x: 0, y: 3, z: 4, dist: 90, yaw: 0.2, pitch: 0.5 };
  private solid = new THREE.MeshLambertMaterial({ vertexColors: true });
  private plain = new THREE.MeshLambertMaterial();
  private ghostOk = new THREE.MeshLambertMaterial({ color: 0xa8f0c8, transparent: true, opacity: 0.75 });
  private ghostBad = new THREE.MeshLambertMaterial({ color: 0xff8a7a, transparent: true, opacity: 0.75 });
  private glow = new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.55, depthWrite: false });
  private chunks: THREE.Mesh[] = [];
  private models = new Map<BType, THREE.BufferGeometry>();
  private buildings = new Map<number, { mesh: THREE.Mesh; phase: string; floor: number }>();
  private spots = new Map<number, THREE.Vector3>();
  private sun = new THREE.DirectionalLight(0xfff0dc, 2.6);
  private drift = new THREE.Group();
  private crowd: Record<'post' | 'road' | 'gem' | 'person' | 'porter' | 'good' | 'plan' | 'edge' | 'puff', Crowd>;
  /** one crowd per biome */
  private stalks: Crowd[];
  private props: Crowd[];
  private skyBands = [0, 1, 2, 3].map(() => new THREE.Color());
  private planet = new THREE.MeshLambertMaterial();
  private rings = [0, 1].map(() => new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, transparent: true, opacity: 0.85 }));
  private ghost = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(undefined, this.ghostOk);
  private ring = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(Array.from({ length: 96 }, (_, i) => new THREE.Vector3(Math.cos((i / 48) * Math.PI), 0, Math.sin((i / 48) * Math.PI)))),
    new THREE.LineBasicMaterial({ color: 0xffffff }),
  );
  private puffs: { p: THREE.Vector3; v: THREE.Vector3; age: number; life: number; color: number; size: number }[] = [];
  private seen = -1;
  private groundAge = 0;
  private preview: Preview = {};
  private still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor(private colony: Colony, host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.shadowMap.enabled = true;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    host.appendChild(this.renderer.domElement);
    const box = new THREE.BoxGeometry(1, 1, 1);
    const small = (b: Box[], tiles: number) => geometry(voxelMesh(b, 5, tiles / 5));
    const make = (g: THREE.BufferGeometry, m: THREE.Material, n: number, shadow = true) => new Crowd(this.scene, g, m, n, shadow);
    this.crowd = {
      post: make(small(POST, 0.4), this.solid, 600),
      road: make(box, this.plain, 3000), gem: make(box, this.plain, 5000),
      person: make(small(COLONIST, 0.36), this.solid, 200), porter: make(small(PORTER, 0.4), this.solid, 600),
      good: make(box, this.plain, 2000), plan: make(box, this.glow, 3000, false), edge: make(box, this.glow, 1500, false), puff: make(box, this.plain, 400, false),
    };
    this.stalks = STALKS.map((b) => make(small(b, 0.75), this.solid, 2600));
    this.props = PROPS.map((p) => make(small(p.boxes, 0.8), this.solid, 900));
    this.sky();
    this.scene.add(new THREE.HemisphereLight(0xdfe6ff, 0xe8a9a0, 1.7), this.sun, this.sun.target, this.ghost, this.ring, this.drift);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0006;
    this.sun.shadow.normalBias = 0.03;
    for (let i = 0; i < CH * CH; i++) {
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.solid);
      mesh.castShadow = mesh.receiveShadow = true;
      this.chunks.push(mesh);
      this.scene.add(mesh);
    }
    this.reset(colony);
    new ResizeObserver(() => this.resize(host)).observe(host);
    this.resize(host);
  }
  private resize(host: HTMLElement): void {
    const w = host.clientWidth || 1, h = host.clientHeight || 1;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    // keep about the same ground in view on a tall phone screen
    this.camera.fov = w < h ? 46 : 32;
    this.camera.updateProjectionMatrix();
  }

  reset(colony: Colony): void {
    this.colony = colony;
    const sky = skyOf(colony.s.seed);
    // the sky shader writes screen colours straight out, so skip the linear conversion
    sky.bands.forEach((c, i) => this.skyBands[i].setHex(c, THREE.LinearSRGBColorSpace));
    this.planet.color.setHex(sky.planet);
    sky.rings.forEach((c, i) => this.rings[i].color.setHex(c));
    for (const { mesh } of this.buildings.values()) this.scene.remove(mesh);
    this.buildings.clear();
    this.spots.clear();
    this.chunks.forEach((_, i) => this.remesh(i));
    colony.dirty.clear();
    this.seen = -1;
  }
  private remesh(i: number): void {
    this.chunks[i].geometry.dispose();
    this.chunks[i].geometry = geometry(chunkMesh(this.colony.s, i % CH, Math.floor(i / CH)));
  }

  /** daylight in space: a pale nebula, faint stars, a ringed neighbour and loose rocks */
  private sky(): void {
    const dome = new THREE.Mesh(
      new THREE.SphereGeometry(600, 32, 24),
      new THREE.ShaderMaterial({
        side: THREE.BackSide, depthWrite: false, uniforms: { band: { value: this.skyBands } },
        vertexShader: 'varying vec3 d; void main(){ d = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: `varying vec3 d; uniform vec3 band[4];
          void main(){
            float y = d.y + 0.10 * sin(d.x * 4.0 + 1.0) + 0.06 * sin(d.z * 7.0);
            vec3 c = mix(band[0], band[1], smoothstep(-0.95, -0.45, y));
            c = mix(c, band[2], smoothstep(-0.5, 0.05, y));
            c = mix(c, band[3], smoothstep(0.05, 0.8, y));
            gl_FragColor = vec4(c, 1.0);
          }`,
      }),
    );
    this.scene.add(dome);
    const r = rng(99);
    const pts: number[] = [];
    for (let i = 0; i < 700; i++) {
      const v = new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize().multiplyScalar(560);
      pts.push(v.x, v.y, v.z);
    }
    const stars = new THREE.BufferGeometry();
    stars.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.scene.add(new THREE.Points(stars, new THREE.PointsMaterial({ color: 0xffffff, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.85 })));
    const planet = new THREE.Group();
    planet.add(new THREE.Mesh(new THREE.SphereGeometry(46, 40, 28), this.planet));
    for (const [a, b, i] of [[58, 72, 0], [75, 82, 1]]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(a, b, 80), this.rings[i]);
      ring.rotation.x = 1.25;
      planet.add(ring);
    }
    planet.position.set(-190, -120, -330);
    planet.rotation.z = 0.35;
    this.scene.add(planet);
    for (let i = 0; i < 26; i++) {
      const s = 0.6 + r() * 2.6;
      const rock = new THREE.Mesh(geometry(voxelMesh([[1, 0, 1, 3, 5, 3, 0xa06f8b], [0, 1, 1, 5, 3, 3, 0xb97a80], [1, 1, 0, 3, 3, 5, 0xc98876], [1, 4, 1, 3, 1, 3, 0xf0c9a0]], 5, s / 5)), this.solid);
      const a = r() * Math.PI * 2, d = 46 + r() * 40;
      rock.position.set(Math.cos(a) * d, -14 + r() * 22, Math.sin(a) * d);
      this.drift.add(rock);
    }
  }

  x(t: number): number { return tx(t) - N / 2 + 0.5; }
  z(t: number): number { return tz(t) - N / 2 + 0.5; }
  y(t: number): number { return this.colony.s.h[t] * LEVEL; }

  /** show new terraforming orders at once */
  refreshPlan(): void { this.plants(); }
  setPreview(p: Preview): void { this.preview = p; }

  /** the tile under a screen position, or -1; `sea` also returns empty tiles beside the shore */
  pick(px: number, py: number, sea = false): number {
    const r = this.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((px - r.left) / r.width) * 2 - 1, 1 - ((py - r.top) / r.height) * 2), this.camera);
    const { origin: o, direction: d } = ray.ray;
    const s = this.colony.s;
    for (let k = Math.max(0, (o.y - 14) / -d.y); k < 220; k += 0.08) {
      const x = Math.floor(o.x + d.x * k + N / 2), z = Math.floor(o.z + d.z * k + N / 2);
      if (x < 0 || z < 0 || x >= N || z >= N) continue;
      const t = z * N + x;
      const y = o.y + d.y * k;
      if (s.h[t] > 0 && y <= s.h[t] * LEVEL && y >= s.base[t] * LEVEL) return t;
      if (sea && s.h[t] === 0) {
        const shore = Math.max(...neighbours(t).map((n) => s.h[n]));
        if (shore > 0 && y <= shore * LEVEL) return t;
      }
    }
    return -1;
  }

  puff(t: number, color: number, n: number, force = 1): void {
    if (this.still) return;
    for (let i = 0; i < n && this.puffs.length < 380; i++) {
      const a = Math.random() * 6.3;
      this.puffs.push({
        p: new THREE.Vector3(this.x(t) + Math.random() - 0.5, this.y(t) + 0.3, this.z(t) + Math.random() - 0.5),
        v: new THREE.Vector3(Math.cos(a) * force, 1 + Math.random() * 2 * force, Math.sin(a) * force),
        age: 0, life: 0.8 + Math.random() * 0.8, color, size: 0.12 + Math.random() * 0.16 * force,
      });
    }
  }

  frame(dt: number, now: number, moving: boolean): void {
    const c = this.colony;
    const s = c.s;
    this.groundAge += dt;
    if ((c.dirty.size && this.groundAge > 0.12) || this.groundAge > 1.5) {
      this.groundAge = 0;
      const hit = new Set<number>();
      for (const t of c.dirty)
        // a column also changes the faces of its neighbours, which may be in the next chunk
        for (const q of [t, ...neighbours(t)]) hit.add(Math.floor(tz(q) / CHUNK) * CH + Math.floor(tx(q) / CHUNK));
      c.dirty.clear();
      for (const i of hit) this.remesh(i);
      this.plants();
    }
    if (this.seen !== c.version || Math.floor(now) !== Math.floor(now - dt)) {
      this.seen = c.version;
      this.roads();
    }
    this.syncBuildings(now);
    this.syncPeople(dt, now, moving);
    this.syncPreview();
    this.syncPuffs(dt);
    if (!this.still) this.drift.rotation.y += dt * 0.004;

    const k = 1 - Math.exp(-dt * 9);
    const L = this.look, A = this.at;
    const under = around(Math.max(0, Math.min(TILES - 1, Math.floor(L.z + N / 2) * N + Math.floor(L.x + N / 2))), 1);
    const ground = Math.max(4, ...under.map((t) => s.h[t])) * LEVEL;
    for (const key of ['x', 'z', 'dist', 'yaw', 'pitch'] as const) A[key] += (L[key] - A[key]) * k;
    A.y += (ground - A.y) * k * 0.4;
    this.camera.position.set(
      A.x + Math.sin(A.yaw) * Math.cos(A.pitch) * A.dist, A.y + Math.sin(A.pitch) * A.dist, A.z + Math.cos(A.yaw) * Math.cos(A.pitch) * A.dist,
    );
    this.camera.lookAt(A.x, A.y, A.z);
    this.sun.target.position.set(A.x, A.y, A.z);
    this.sun.position.set(A.x + 38, A.y + 62, A.z + 22);
    const cam = this.sun.shadow.camera;
    const reach = Math.min(48, 10 + A.dist * 0.55);
    if (Math.abs(cam.right - reach) > 1) {
      cam.left = cam.bottom = -reach;
      cam.right = cam.top = reach;
      cam.near = 10;
      cam.far = 150;
      cam.updateProjectionMatrix();
    }
    this.renderer.render(this.scene, this.camera);
  }

  private plants(): void {
    const s = this.colony.s;
    const { gem, plan, edge } = this.crowd;
    const all = [gem, plan, edge, ...this.stalks, ...this.props];
    for (const c of all) c.begin();
    for (let t = 0; t < TILES; t++) {
      const x = this.x(t), y = this.y(t), z = this.z(t);
      const j = ((t * 7919) % 97) / 97;
      if (s.stalk[t] > 0) {
        const k = 0.25 + s.stalk[t] * (0.85 + j * 0.4);
        this.stalks[s.biome[t]].put(x + (j - 0.5) * 0.3, y, z + (0.5 - j) * 0.3, k, k, k, j * 6);
      } else if (s.h[t] > 0 && s.mat[t] === Mat.Regolith && !s.occ[t] && !s.road[t] && !s.post[t] && scatter(t) < PROPS[s.biome[t]].often) {
        const k = 0.8 + j * 0.45;
        this.props[s.biome[t]].put(x, y, z, k, k, k, Math.floor(j * 4) * (Math.PI / 2));
      }
      if (!s.occ[t] && s.dep[t] === Dep.Ore) {
        gem.put(x - 0.2, y + 0.1, z + j * 0.4 - 0.2, 0.34, 0.3, 0.34, j * 3, 0xc2592f);
        gem.put(x + 0.22, y + 0.06, z - 0.2, 0.22, 0.22, 0.24, j * 5, 0xdc7a45);
      } else if (!s.occ[t] && s.dep[t] === Dep.Crystal) {
        gem.put(x, y + 0.25, z, 0.2, 0.7 + j * 0.5, 0.2, j * 6, 0xb765e8, 0.25);
        gem.put(x + 0.22, y + 0.12, z + 0.15, 0.14, 0.45, 0.14, j * 4, 0xd89bff, -0.3);
      }
      const to = s.goals[t];
      if (to !== undefined) plan.put(x, Math.max(to, s.h[t]) * LEVEL + 0.06, z, 0.8, 0.06, 0.8, 0, to > s.h[t] ? 0xffe27a : 0xff7a66);
      if (s.terr[t] && s.h[t] > 0)
        for (const n of neighbours(t))
          if (!s.terr[n]) edge.put(x + (tx(n) - tx(t)) * 0.46, y + 0.05, z + (tz(n) - tz(t)) * 0.46, n === t + 1 || n === t - 1 ? 0.08 : 0.7, 0.08, n === t + 1 || n === t - 1 ? 0.7 : 0.08);
    }
    for (const c of all) c.end();
  }

  /** one slab per step of a path */
  private slabs(crowd: Crowd, tiles: number[], width: number, color: number, lift: number): void {
    for (let i = 1; i < tiles.length; i++) {
      const a = tiles[i - 1], b = tiles[i];
      const dy = this.y(b) - this.y(a);
      const dx = this.x(b) - this.x(a), dz = this.z(b) - this.z(a);
      crowd.put(
        (this.x(a) + this.x(b)) / 2, (this.y(a) + this.y(b)) / 2 + lift, (this.z(a) + this.z(b)) / 2,
        width, 0.08, Math.hypot(1, dy) + width * 0.4, Math.atan2(dx, dz), color, -Math.atan2(dy, 1),
      );
    }
  }
  private roads(): void {
    const s = this.colony.s;
    const { road, post } = this.crowd;
    road.begin();
    post.begin();
    for (const g of Object.values(s.segs)) {
      const heat = g.load < 0.3 ? 0x9fd8c0 : g.load < 1.2 ? 0xffd75e : g.load < 2.5 ? 0xff9a5c : 0xe8483a;
      this.slabs(road, g.tiles, g.wide ? 0.62 : 0.4, this.traffic ? heat : g.wide ? 0xffe2a0 : 0xfff6e6, 0.05);
    }
    for (const p of Object.values(s.posts)) post.put(this.x(p.t), this.y(p.t) + 0.03, this.z(p.t), 1, 1, 1);
    road.end();
    post.end();
  }

  private model(type: BType): THREE.BufferGeometry {
    let g = this.models.get(type);
    if (!g) {
      g = geometry(voxelMesh(MODELS[type], bdef(type).size * VPT, 0.96 / VPT));
      this.models.set(type, g);
    }
    return g;
  }
  private syncBuildings(now: number): void {
    const c = this.colony;
    for (const [id, v] of this.buildings)
      if (!c.s.buildings[id]) { this.scene.remove(v.mesh); this.buildings.delete(id); }
    for (const b of c.buildings) {
      let v = this.buildings.get(b.id);
      const full = this.model(b.type);
      if (!v || v.phase !== b.phase) {
        if (v) {
          this.scene.remove(v.mesh);
          if (b.phase === 'active') this.puff(b.t, 0xfff3c4, 26, 1.6);
        }
        // sites share the model's data but draw only the finished part of it
        const geo = new THREE.BufferGeometry();
        for (const k of ['position', 'normal', 'color']) geo.setAttribute(k, full.getAttribute(k));
        const mesh = new THREE.Mesh(geo, this.solid);
        mesh.castShadow = mesh.receiveShadow = true;
        this.scene.add(mesh);
        v = { mesh, phase: b.phase, floor: 0 };
        this.buildings.set(b.id, v);
      }
      const total = full.getAttribute('position').count;
      // a site always shows its whole floor, so the plot reads at a glance
      const y = full.getAttribute('position');
      let floor = v.floor;
      while (floor < total && y.getY(floor) + y.getY(floor + 1) + y.getY(floor + 2) < 3.01 * (0.96 / VPT)) floor += 3;
      v.floor = floor;
      v.mesh.geometry.setDrawRange(0, b.phase === 'active' ? total : Math.max(floor, Math.floor((total * b.progress) / 6) * 6));
      const busy = b.phase === 'active' && b.progress > 0 && !this.still;
      v.mesh.scale.y = busy ? 1 + Math.sin(now * 7 + b.id) * 0.018 : 1;
      // while the plot is uneven the floor lies on its highest tile
      const h = b.phase === 'level' ? Math.max(...footprint(b.t, bdef(b.type).size)!.map((t) => c.s.h[t])) : b.h;
      this.place(v.mesh, b.type, b.t, h, b.rot);
      if (busy && Math.random() < 0.02) this.smoke(b);
    }
  }
  private smoke(b: Building): void {
    const w = bdef(b.type).work;
    if (w.kind === 'bloom') for (const t of around(b.t, 4).slice(0, 5)) this.puff(t, 0x8ce8bd, 1, 0.5);
    else if (w.kind === 'craft') this.puff(b.t, 0xffffff, 1, 0.3);
  }
  private place(mesh: THREE.Object3D, type: BType, t: number, h: number, rot: Rot): void {
    mesh.rotation.y = (rot * Math.PI) / 2;
    const half = bdef(type).size / 2;
    mesh.position.set(tx(t) - N / 2 + half, h * LEVEL, tz(t) - N / 2 + half);
  }

  private syncPeople(dt: number, now: number, moving: boolean): void {
    const c = this.colony;
    const { person, porter, good } = this.crowd;
    for (const x of [person, porter, good]) x.begin();
    const k = 1 - Math.exp(-dt * 14);
    const goal = new THREE.Vector3();
    const item = (g: Good, x: number, y: number, z: number, ry = 0) => {
      const [w, h, d] = GOOD_SHAPE[g];
      good.put(x, y + h * 0.1, z, w * 0.2, h * 0.2, d * 0.2, ry, goodColor(g));
    };
    const alive = new Set<number>();
    for (const p of c.people) {
      const i = Math.min(p.route.length - 1, Math.floor(p.ri));
      const a = p.route[i], b = p.route[Math.min(p.route.length - 1, i + 1)];
      const f = p.ri - i;
      const inside = p.role === 'worker' && p.st === 'in';
      goal.set(this.x(a) + (this.x(b) - this.x(a)) * f, this.y(a) + (this.y(b) - this.y(a)) * f + 0.07, this.z(a) + (this.z(b) - this.z(a)) * f);
      let q = this.spots.get(p.id);
      if (!q) this.spots.set(p.id, (q = goal.clone()));
      alive.add(p.id);
      q.lerp(goal, k);
      if (inside) continue;
      const walking = a !== b;
      const ry = walking ? Math.atan2(this.x(b) - this.x(a), this.z(b) - this.z(a)) : p.id;
      const bob = (walking || p.st === 'work') && moving && !this.still ? Math.abs(Math.sin(now * 11 + p.id)) * 0.07 : 0;
      // two porters on one road keep to their right
      const side = p.role === 'hauler' && walking ? 0.1 : 0;
      const x = q.x - Math.cos(ry) * side, z = q.z + Math.sin(ry) * side;
      (p.porter ? porter : person).put(x, q.y + (p.porter ? 0 : bob), z, 1, 1, 1, ry, p.porter ? 0xffffff : ROLE_COLOR[p.role]);
      if (p.carry) item(p.carry, x, q.y + (p.porter ? 0.26 : 0.6 + bob), z, ry);
    }
    for (const id of this.spots.keys()) if (!alive.has(id)) this.spots.delete(id);
    for (const p of Object.values(c.s.posts))
      p.items.forEach((id, i) => {
        const it = c.s.items[id];
        const a = (i % 6) * 1.05 + 0.4;
        item(it.g, this.x(p.t) + Math.cos(a) * 0.32, this.y(p.t) + 0.1 + Math.floor(i / 6) * 0.2, this.z(p.t) + Math.sin(a) * 0.32, a);
      });
    for (const x of [person, porter, good]) x.end();
  }

  private syncPreview(): void {
    const { build, road, tiles } = this.preview;
    this.ghost.visible = this.ring.visible = !!build;
    if (build) {
      const s = this.colony.s;
      const door = doorOf(build.t, bdef(build.type).size, build.rot);
      this.ghost.geometry = this.model(build.type);
      this.ghost.material = build.ok ? this.ghostOk : this.ghostBad;
      this.place(this.ghost, build.type, build.t, s.h[door] || s.h[build.t], build.rot);
      this.ring.visible = build.radius > 0;
      this.ring.position.set(this.x(build.t), this.y(build.t) + 0.6, this.z(build.t));
      this.ring.scale.set(build.radius, 1, build.radius);
    }
    // drawn on top of the terraforming plan, which only refreshes with the ground
    const { plan } = this.crowd;
    const keep = plan.n;
    if (road) this.slabs(plan, road.tiles, 0.5, road.ok ? 0x5fe0a0 : 0xff6a5a, 0.14);
    if (build) {
      const door = doorOf(build.t, bdef(build.type).size, build.rot);
      if (door >= 0) plan.put(this.x(door), this.y(door) + 0.1, this.z(door), 0.6, 0.1, 0.6, 0, build.ok ? 0x5fe0a0 : 0xff6a5a);
    }
    for (const t of tiles?.list ?? []) plan.put(this.x(t), Math.max(this.y(t), this.shore(t)) + 0.1, this.z(t), 0.92, 0.06, 0.92, 0, tiles!.color);
    plan.end();
    plan.n = keep;
  }
  private shore(t: number): number {
    return this.colony.s.h[t] > 0 ? 0 : Math.max(0, ...neighbours(t).map((n) => this.y(n)));
  }

  private syncPuffs(dt: number): void {
    const { puff } = this.crowd;
    puff.begin();
    this.puffs = this.puffs.filter((p) => (p.age += dt) < p.life);
    for (const p of this.puffs) {
      p.p.addScaledVector(p.v, dt);
      p.v.multiplyScalar(Math.exp(-dt * 1.8));
      const k = p.size * (1 - p.age / p.life);
      puff.put(p.p.x, p.p.y, p.p.z, k, k, k, p.age * 3, p.color);
    }
    puff.end();
  }
}
