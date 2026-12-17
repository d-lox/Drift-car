// Endless procedural city road for Drift Car.
//
// The centreline is generated chunk by chunk (48 m pieces with straights,
// sweeping bends, S-curves and the occasional tighter corner). Every sample is
// 2 m apart, and all static scenery for a chunk is baked into ONE vertex-coloured
// mesh, so the whole city costs only a handful of draw calls on mobile.

import * as THREE from 'three';
import { MeshBuilder, composeMatrix } from './meshBuilder.js';

export const ROAD = {
  halfWidth: 8.6,
  corridorHalf: 7.6,
  sidewalkWidth: 4.9,
  sidewalkHeight: 0.18,
  chunkLength: 48,
  sampleStep: 2,
  stepsPerChunk: 24,
};

const DS = ROAD.sampleStep;
const STEPS = ROAD.stepsPerChunk;
const CHUNK_LEN = ROAD.chunkLength;
const OUTER = ROAD.halfWidth + ROAD.sidewalkWidth;
const AHEAD = 440;
const KEEP_BEHIND = 96;

const BUILDING_PALETTE = [
  { wall: '#f2e6d4', roof: '#cdbda5', accent: '#e07a4f' },
  { wall: '#edc1ad', roof: '#c99d8b', accent: '#2f8f8a' },
  { wall: '#a9d6cf', roof: '#82b5ae', accent: '#e98a4f' },
  { wall: '#bfd7e8', roof: '#98b4c9', accent: '#f2a65a' },
  { wall: '#e9d6a8', roof: '#c6b284', accent: '#3b7f8c' },
  { wall: '#c9bfe3', roof: '#a79bc5', accent: '#f08a5d' },
  { wall: '#f5f1ea', roof: '#cfc9c0', accent: '#e2694a' },
  { wall: '#e3a28f', roof: '#bd8171', accent: '#2d7d86' },
  { wall: '#a8cfb5', roof: '#83ae94', accent: '#ee8b52' },
  { wall: '#dfc0a8', roof: '#ba9b85', accent: '#397c86' },
  { wall: '#9fc4c9', roof: '#7ba3a9', accent: '#e98a4f' },
  { wall: '#f0d9c0', roof: '#cbb69b', accent: '#2f8782' },
];

const TREE_GREENS = ['#5fa36c', '#74b37f', '#4e9164', '#86bd7a'];
const SKYLINE_COLORS = ['#8ea6b8', '#9fb0bf', '#b6b1a8', '#8fb2b0', '#a7b7c4'];

const PATTERNS = [
  { name: 'straight', weight: 1.1 },
  { name: 'gentle', weight: 2.5 },
  { name: 'medium', weight: 2.1 },
  { name: 'sweep', weight: 1.6 },
  { name: 'sCurve', weight: 1.5 },
  { name: 'tight', weight: 0.95 },
];

function mulberry32(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function curvature(pattern, dir, u) {
  switch (pattern) {
    case 'gentle':
      return dir * 0.0058;
    case 'medium':
      return dir * 0.0102;
    case 'tight':
      return dir * 0.0165;
    case 'sweep':
      return dir * 0.0145 * Math.sin(Math.PI * u);
    case 'sCurve':
      return dir * 0.0135 * Math.sin(2 * Math.PI * u);
    case 'straight':
    default:
      return 0;
  }
}

export class World {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.seed = (options.seed ?? (Date.now() ^ Math.floor(Math.random() * 0xffffffff))) >>> 0;
    this.rng = mulberry32(this.seed);
    this.samples = [{ x: 0, z: 0, yaw: 0, s: 0 }];
    this.chunks = [];
    this.nextChunk = 0;
    this.endS = 0;
    this.hint = 0;
    this.lastPattern = null;
    this.lastDir = 1;

    this.material = new THREE.MeshLambertMaterial({
      vertexColors: true,
      side: THREE.DoubleSide,
    });
    this._icoGeo = new THREE.IcosahedronGeometry(1, 0);
    this._mat4 = new THREE.Matrix4();

    while (this.endS < AHEAD + 40) this._generateChunk();
  }

  _pickPattern() {
    const idx = this.nextChunk;
    if (idx === 0 || idx === 1) return 'straight';
    if (idx === 2) return 'gentle';
    if (idx === 3) return 'medium';
    let total = 0;
    for (const p of PATTERNS) total += p.weight;
    let roll = this.rng() * total;
    let chosen = 'gentle';
    for (const p of PATTERNS) {
      roll -= p.weight;
      if (roll <= 0) {
        chosen = p.name;
        break;
      }
    }
    // Avoid two tight corners in a row; give the player a breath. Likewise
    // break up straights so the endless road never feels empty.
    if (chosen === 'tight' && this.lastPattern === 'tight') chosen = 'gentle';
    if (chosen === 'straight' && this.lastPattern === 'straight') chosen = 'gentle';
    return chosen;
  }

  _generateChunk() {
    const pattern = this._pickPattern();
    let dir = 0;
    if (pattern !== 'straight') {
      dir = this.rng() < 0.5 ? 1 : -1;
      if (this.lastPattern === 'tight' && pattern === 'tight') dir = -this.lastDir;
    }
    this.lastPattern = pattern;
    if (dir !== 0) this.lastDir = dir;

    const samples = this.samples;
    const startIdx = samples.length - 1;
    let { x, z, yaw, s } = samples[startIdx];
    for (let j = 0; j < STEPS; j++) {
      const u = (j + 0.5) / STEPS;
      const k = curvature(pattern, dir, u);
      const yawMid = yaw + k * DS * 0.5;
      x += Math.sin(yawMid) * DS;
      z += Math.cos(yawMid) * DS;
      yaw += k * DS;
      s += DS;
      samples.push({ x, z, yaw, s });
    }
    const endIdx = samples.length - 1;
    const startS = samples[startIdx].s;
    const endS = samples[endIdx].s;

    const mb = new MeshBuilder();
    this._addRoad(mb, startIdx, endIdx);
    this._addScenery(mb, startIdx, endIdx);

    const geo = mb.build();
    const mesh = new THREE.Mesh(geo, this.material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.scene.add(mesh);

    const chunk = {
      index: this.nextChunk,
      startS,
      endS,
      startIdx,
      endIdx,
      mesh,
      pattern,
      dir,
    };
    this.chunks.push(chunk);
    this.endS = endS;
    this.nextChunk += 1;
    return chunk;
  }

  // ---------------------------------------------------------------- road ----
  _addRoad(mb, idx0, idx1) {
    const samples = this.samples;
    const HW = ROAD.halfWidth;

    const ribbon = (latA, latB, yA, yB, hex, from = idx0, to = idx1) => {
      for (let i = from; i < to; i++) {
        const a = samples[i];
        const b = samples[i + 1];
        const arx = Math.cos(a.yaw);
        const arz = -Math.sin(a.yaw);
        const brx = Math.cos(b.yaw);
        const brz = -Math.sin(b.yaw);
        mb.addQuad(
          [a.x + arx * latA, yA, a.z + arz * latA],
          [b.x + brx * latA, yA, b.z + brz * latA],
          [b.x + brx * latB, yB, b.z + brz * latB],
          [a.x + arx * latB, yB, a.z + arz * latB],
          hex,
        );
      }
    };

    // Surrounding ground so there is never a hole beside the city.
    ribbon(-160, -OUTER, -0.04, -0.04, '#7d8f93');
    ribbon(OUTER, 160, -0.04, -0.04, '#7d8f93');

    // Asphalt.
    ribbon(-HW, HW, 0.0, 0.0, '#30353d');

    // Slightly lighter asphalt band in the middle adds subtle depth.
    ribbon(-2.1, 2.1, 0.008, 0.008, '#343a43');

    // Sidewalks.
    ribbon(-OUTER, -HW, ROAD.sidewalkHeight, ROAD.sidewalkHeight, '#c7cace');
    ribbon(HW, OUTER, ROAD.sidewalkHeight, ROAD.sidewalkHeight, '#c7cace');
    // Kerb faces.
    ribbon(-HW, -HW, 0.0, ROAD.sidewalkHeight, '#eef0f2');
    ribbon(HW, HW, 0.0, ROAD.sidewalkHeight, '#eef0f2');
    // Outer sidewalk drop to the surrounding ground.
    ribbon(-OUTER, -OUTER, -0.04, ROAD.sidewalkHeight, '#969ea3');
    ribbon(OUTER, OUTER, -0.04, ROAD.sidewalkHeight, '#969ea3');

    // Solid edge lines.
    ribbon(-HW + 0.42, -HW + 0.66, 0.022, 0.022, '#e8ebed');
    ribbon(HW - 0.66, HW - 0.42, 0.022, 0.022, '#e8ebed');

    // Dashed lane dividers: 4 m dash, 4 m gap, three boundaries -> 4 lanes.
    for (const boundary of [-4.3, 0, 4.3]) {
      for (let i = idx0; i < idx1; i++) {
        const local = i - idx0;
        if (local % 4 < 2) {
          ribbon(boundary - 0.085, boundary + 0.085, 0.026, 0.026, '#f0f2f4', i, i + 1);
        }
      }
    }

    // A few tiny darker patches so the tarmac is not perfectly flat.
    for (let k = 0; k < 3; k++) {
      const i = idx0 + Math.floor(this.rng() * (STEPS - 2));
      const lat = (this.rng() * 2 - 1) * 5.5;
      ribbon(lat - 1.1, lat + 1.1, 0.012, 0.012, '#2b3038', i, i + 2);
    }
  }

  // ------------------------------------------------------------- scenery ----
  _worldPos(pose, lat, along = 0) {
    const fx = Math.sin(pose.yaw);
    const fz = Math.cos(pose.yaw);
    const rx = Math.cos(pose.yaw);
    const rz = -Math.sin(pose.yaw);
    return { x: pose.x + rx * lat + fx * along, z: pose.z + rz * lat + fz * along };
  }

  _addScenery(mb, idx0, idx1) {
    const rng = this.rng;
    const startS = this.samples[idx0].s;
    const chunkIndex = this.nextChunk;

    // Main street-front buildings on both sides.
    for (const side of [-1, 1]) {
      let localS = 1.0 + rng() * 2.2;
      let guard = 0;
      while (localS < CHUNK_LEN - 5 && guard++ < 10) {
        const widthAlong = 8.5 + rng() * 6.2;
        const gap = 0.9 + rng() * 2.4;
        if (localS + widthAlong > CHUNK_LEN - 0.4) break;
        const depth = 8.2 + rng() * 6.0;
        let height = 9.0 + rng() * 19.0;
        if (rng() > 0.84) height += 11.0 + rng() * 13.0;
        this._addBuilding(mb, startS + localS + widthAlong / 2, side, widthAlong, depth, height);
        localS += widthAlong + gap;
      }

      // A taller, hazier skyline tower or two further back.
      if (rng() < 0.8) {
        const towerS = startS + 6 + rng() * (CHUNK_LEN - 12);
        const along = 10 + rng() * 16;
        const lat = side * (OUTER + 24 + rng() * 22);
        const pose = this.poseAtS(towerS);
        const w = 11 + rng() * 7;
        const d = 10 + rng() * 7;
        const h = 28 + rng() * 36;
        const color = SKYLINE_COLORS[Math.floor(rng() * SKYLINE_COLORS.length)];
        const p = this._worldPos(pose, lat, (rng() - 0.5) * 10);
        mb.addBox(p.x, h / 2 - 0.04, p.z, d, h, w, color, pose.yaw);
        mb.addBox(p.x, h + 0.25, p.z, d + 0.5, 0.5, w + 0.5, '#c8d2da', pose.yaw);
      }
    }

    // Street trees near the kerb.
    for (let t = 0; t < 4; t++) {
      const along = 4.5 + t * 11.6 + rng() * 3.0;
      const side = (t + chunkIndex) % 2 === 0 ? -1 : 1;
      this._addTree(mb, startS + along, side);
    }

    // Two streetlights per chunk, staggered on opposite kerbs.
    this._addStreetlight(mb, startS + 13, chunkIndex % 2 === 0 ? -1 : 1);
    this._addStreetlight(mb, startS + 37, chunkIndex % 2 === 0 ? 1 : -1);
  }

  _addBuilding(mb, globalS, side, widthAlong, depth, height) {
    const rng = this.rng;
    const pose = this.poseAtS(globalS);
    const palette = BUILDING_PALETTE[Math.floor(rng() * BUILDING_PALETTE.length)];
    const baseY = -0.02;
    const latC = side * (OUTER + 0.75 + depth / 2);
    const facadeLat = latC - side * (depth / 2);
    const yaw = pose.yaw;

    // Main volume.
    let p = this._worldPos(pose, latC, 0);
    mb.addBox(p.x, baseY + height / 2, p.z, depth, height, widthAlong, palette.wall, yaw);

    // Roof slab and rooftop units.
    mb.addBox(p.x, baseY + height + 0.22, p.z, depth + 0.5, 0.44, widthAlong + 0.5, palette.roof, yaw);
    const unitW = Math.max(1.8, widthAlong * 0.28);
    const u1 = this._worldPos(pose, latC + (rng() - 0.5) * depth * 0.3, -widthAlong * 0.18);
    mb.addBox(u1.x, baseY + height + 0.44 + 0.55, u1.z, Math.max(2.4, depth * 0.28), 1.1, unitW, '#98a3ad', yaw);
    if (rng() < 0.6) {
      const u2 = this._worldPos(pose, latC - (rng() - 0.5) * depth * 0.3, widthAlong * 0.2);
      mb.addBox(u2.x, baseY + height + 0.44 + 0.4, u2.z, 1.8, 0.8, 1.6, '#b4bec6', yaw);
    }

    // Ground-floor shopfront glass and awning.
    const shop = this._worldPos(pose, facadeLat - side * 0.05, 0);
    mb.addBox(shop.x, baseY + 1.85, shop.z, 0.14, 2.1, widthAlong * 0.72, '#23394c', yaw);
    const awn = this._worldPos(pose, facadeLat - side * 0.38, 0);
    mb.addBox(awn.x, baseY + 3.35, awn.z, 0.85, 0.3, widthAlong * 0.8, palette.accent, yaw);
    // Door.
    const door = this._worldPos(pose, facadeLat - side * 0.1, widthAlong * 0.26);
    mb.addBox(door.x, baseY + 1.15, door.z, 0.16, 2.3, 1.15, '#1b2b3a', yaw);

    // Window grid on the road-facing facade.
    const cols = Math.max(1, Math.floor((widthAlong - 2.2) / 2.5));
    const colSpacing = (widthAlong - 2.2) / cols;
    const startAlong = -(widthAlong - 2.2) / 2 + colSpacing / 2;
    const rows = Math.max(0, Math.floor((height - 5.4) / 3.05));
    const winLat = facadeLat - side * 0.045;
    const rowStart = baseY + 5.15;
    for (let r = 0; r < rows; r++) {
      const y = rowStart + r * 3.05;
      if (y + 0.95 > baseY + height - 0.7) break;
      for (let c = 0; c < cols; c++) {
        const along = startAlong + c * colSpacing;
        const wp = this._worldPos(pose, winLat, along);
        const lit = rng() < 0.17;
        const hex = lit ? '#ffd48a' : rng() < 0.5 ? '#30465c' : '#3a5570';
        mb.addBox(wp.x, y, wp.z, 0.12, 1.55, 1.15, hex, yaw);
      }
    }
    // Horizontal floor bands (thin ledges) give the block some scale.
    const bands = Math.min(rows, 5);
    for (let b = 1; b <= bands; b++) {
      const y = rowStart - 1.35 + (b - 1) * 3.05;
      if (y > baseY + height - 1) break;
      const bp = this._worldPos(pose, facadeLat - side * 0.06, 0);
      mb.addBox(bp.x, y, bp.z, 0.18, 0.16, widthAlong + 0.14, palette.roof, yaw);
    }
  }

  _addTree(mb, globalS, side) {
    const rng = this.rng;
    const pose = this.poseAtS(globalS);
    const lat = side * (ROAD.halfWidth + 1.55 + rng() * 0.5);
    const p = this._worldPos(pose, lat, 0);
    const y0 = ROAD.sidewalkHeight;
    // Tree pit.
    mb.addBox(p.x, y0 + 0.012, p.z, 1.25, 0.024, 1.25, '#77695a', pose.yaw);
    // Trunk.
    mb.addBox(p.x, y0 + 1.15, p.z, 0.28, 2.3, 0.28, '#77573a', pose.yaw);
    // Low-poly crown (a faceted icosphere, slightly squashed).
    const s = 1.55 + rng() * 0.55;
    const color = TREE_GREENS[Math.floor(rng() * TREE_GREENS.length)];
    composeMatrix(p.x, y0 + 2.6 + s * 0.62, p.z, rng() * Math.PI * 2, 0, 0, s, s * 0.86, s, this._mat4);
    mb.addGeometry(this._icoGeo, this._mat4, color);
    if (rng() < 0.5) {
      const p2 = this._worldPos(pose, lat + side * 0.4, 0.5);
      composeMatrix(p2.x, y0 + 2.9 + s * 0.45, p2.z, rng() * Math.PI * 2, 0, 0, s * 0.62, s * 0.55, s * 0.62, this._mat4);
      mb.addGeometry(this._icoGeo, this._mat4, TREE_GREENS[(TREE_GREENS.indexOf(color) + 1) % TREE_GREENS.length]);
    }
  }

  _addStreetlight(mb, globalS, side) {
    const pose = this.poseAtS(globalS);
    const lat = side * (ROAD.halfWidth + 0.72);
    const y0 = ROAD.sidewalkHeight;
    const base = this._worldPos(pose, lat, 0);
    const yaw = pose.yaw;
    // Pole and arm.
    mb.addBox(base.x, y0 + 3.1, base.z, 0.17, 6.2, 0.17, '#3e4855', yaw);
    const arm = this._worldPos(pose, lat - side * 1.2, 0);
    mb.addBox(arm.x, y0 + 6.12, arm.z, 2.55, 0.13, 0.15, '#3e4855', yaw);
    const head = this._worldPos(pose, lat - side * 2.4, 0);
    mb.addBox(head.x, y0 + 6.0, head.z, 0.8, 0.15, 0.34, '#ffe8ae', yaw);
  }

  // ----------------------------------------------------------- streaming ----
  update(playerS) {
    while (this.endS - playerS < AHEAD) this._generateChunk();
    while (this.chunks.length && this.chunks[0].endS < playerS - KEEP_BEHIND) {
      const chunk = this.chunks.shift();
      this.scene.remove(chunk.mesh);
      chunk.mesh.geometry.dispose();
    }
  }

  /** Remove every chunk mesh from the scene and free its GPU buffers. */
  dispose() {
    for (const chunk of this.chunks) {
      this.scene.remove(chunk.mesh);
      chunk.mesh.geometry.dispose();
    }
    this.chunks.length = 0;
    this._icoGeo.dispose();
    this.material.dispose();
  }

  /** Position/yaw on the centreline at arc-length s, offset laterally. */
  poseAtS(s, lateral = 0) {
    const samples = this.samples;
    const n = samples.length;
    const clamped = Math.max(0, Math.min(s, (n - 1) * DS - 1e-6));
    const i = Math.min(n - 2, Math.floor(clamped / DS));
    const t = clamped / DS - i;
    const a = samples[i];
    const b = samples[i + 1];
    const yaw = a.yaw + (b.yaw - a.yaw) * t;
    const px = a.x + (b.x - a.x) * t;
    const pz = a.z + (b.z - a.z) * t;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    return { x: px + rx * lateral, z: pz + rz * lateral, yaw };
  }

  /**
   * Closest point on the centreline near a hint sample, in O(1) time.
   * Returns road-relative data used for kerb collisions and drift scoring.
   */
  nearest(x, z, hint = 0) {
    const samples = this.samples;
    const n = samples.length;
    const h = Math.max(0, Math.min(n - 1, Math.round(hint)));
    const lo = Math.max(0, h - 18);
    const hi = Math.min(n - 2, h + 32);
    let bestD2 = Infinity;
    let bestI = lo;
    let bestT = 0;
    let bestCx = 0;
    let bestCz = 0;
    for (let i = lo; i <= hi; i++) {
      const a = samples[i];
      const b = samples[i + 1];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len2 = dx * dx + dz * dz || 1e-9;
      let t = ((x - a.x) * dx + (z - a.z) * dz) / len2;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const cx = a.x + dx * t;
      const cz = a.z + dz * t;
      const ddx = x - cx;
      const ddz = z - cz;
      const d2 = ddx * ddx + ddz * ddz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestI = i;
        bestT = t;
        bestCx = cx;
        bestCz = cz;
      }
    }
    const a = samples[bestI];
    const b = samples[bestI + 1];
    const yaw = a.yaw + (b.yaw - a.yaw) * bestT;
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const fx = Math.sin(yaw);
    const fz = Math.cos(yaw);
    const lateral = (x - bestCx) * rx + (z - bestCz) * rz;
    return {
      seg: bestI,
      index: bestI + (bestT > 0.5 ? 1 : 0),
      s: a.s + DS * bestT,
      x: bestCx,
      z: bestCz,
      yaw,
      rx,
      rz,
      fx,
      fz,
      lateral,
    };
  }
}

export { DS as SAMPLE_STEP, OUTER as ROAD_OUTER };
