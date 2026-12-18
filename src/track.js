// Circuit data + runtime track queries.
//
// src/data/circuits.json stores 40 real-world F1 layouts (from the MIT-licensed
// bacinger/f1-circuits GeoJSONs, converted to local metres by
// tools/build_circuits.py) as compact base64 Int16 cm deltas plus a procedural
// elevation profile. Everything else (headings, curvature, kerbs, DRS zones,
// racing line helpers) is derived here.
//
// Conventions (must match physics.js):
//   heading yaw: nose along local -Z, F = (-sin yaw, -cos yaw), R = (cos yaw, -sin yaw)
//   lateral > 0  = right of the centreline
//   curvature > 0 = right-hand turn

import circuitsData from './data/circuits.json' with { type: 'json' };

export const CIRCUITS = circuitsData.circuits;
export const ENVELOPE = circuitsData.envelope;
export const SERIES_SOURCE = circuitsData.source;

const byId = new Map(CIRCUITS.map((c) => [c.id, c]));
export function circuitById(id) {
  return byId.get(id) || CIRCUITS[0];
}
export function circuitIndex(id) {
  const i = CIRCUITS.findIndex((c) => c.id === id);
  return i >= 0 ? i : 0;
}

function b64Bytes(b64) {
  if (typeof atob === 'function') {
    const s = atob(b64);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }
  return new Uint8Array(Buffer.from(b64, 'base64'));
}

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const wrapAngle = (a) => {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
};

/** Decode a circuit's centreline into simple world-space arrays (used by previews). */
export function decodeCenterline(entry) {
  const n = entry.n;
  const raw = b64Bytes(entry.deltas);
  const dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
  const x = new Float32Array(n);
  const z = new Float32Array(n);
  x[0] = entry.x0 || 0;
  z[0] = entry.z0 || 0;
  for (let i = 1; i < n; i++) {
    x[i] = x[i - 1] + dv.getInt16((i - 1) * 4, true) / 100;
    z[i] = z[i - 1] + dv.getInt16((i - 1) * 4 + 2, true) / 100;
  }
  return { x, z };
}

const RUNOFF = {
  grass: { type: 'grass', grip: 0.58, drag: 1.95 },
  gravel: { type: 'gravel', grip: 0.5, drag: 2.6 },
  concrete: { type: 'concrete', grip: 0.86, drag: 1.15 },
};
const TRACK_SURFACE = { type: 'track', grip: 1.0, drag: 1.0 };
const KERB_SURFACE = { type: 'kerb', grip: 0.985, drag: 1.03 };
const WALL_SURFACE = { type: 'wall', grip: 0.6, drag: 2.2 };

export class Track {
  constructor(entry) {
    this.entry = entry;
    this.id = entry.id;
    this.name = entry.name;
    this.n = entry.n;
    this.ds = entry.ds;
    this.length = entry.n * entry.ds;
    this.halfWidth = entry.halfWidth;
    this.kerbWidth = entry.kerbWidth;
    this.barrier = entry.barrierM;
    this.runoffWidth = Math.max(0.5, this.barrier - this.halfWidth - this.kerbWidth);
    this.time = entry.time;
    this.theme = entry.theme;
    this.ground = entry.ground;
    this.street = !!entry.street;
    this.targetLapS = entry.targetLapS;
    this.runoffType = entry.ground === 'grass' ? 'grass' : entry.ground === 'sand' ? (entry.street ? 'concrete' : 'gravel') : 'concrete';

    const n = this.n;
    const { x, z } = decodeCenterline(entry);
    const rawElev = b64Bytes(entry.elev || '');
    const ev = new DataView(rawElev.buffer, rawElev.byteOffset, rawElev.byteLength);
    const y = new Float32Array(n);
    let minY = Infinity;
    let maxY = -Infinity;
    for (let i = 0; i < n; i++) {
      y[i] = rawElev.byteLength >= (i + 1) * 2 ? ev.getInt16(i * 2, true) / 100 : 0;
      if (y[i] < minY) minY = y[i];
      if (y[i] > maxY) maxY = y[i];
    }
    this.x = x;
    this.z = z;
    this.y = y;
    this.minY = minY;
    this.maxY = maxY;

    const yaw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      yaw[i] = Math.atan2(-(x[j] - x[i]), -(z[j] - z[i]));
    }
    this.yaw = yaw;
    const rx = new Float32Array(n);
    const rz = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      rx[i] = Math.cos(yaw[i]);
      rz[i] = -Math.sin(yaw[i]);
    }
    this.rx = rx;
    this.rz = rz;

    // Signed curvature (+ = right turn), smoothed over +-3 samples like the Python twin.
    const curvRaw = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const d = wrapAngle(yaw[i] - yaw[(i + 1) % n]);
      curvRaw[i] = d / this.ds;
    }
    const curv = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = -3; k <= 3; k++) s += curvRaw[(i + k + n) % n];
      curv[i] = s / 7;
    }
    this.curv = curv;

    // Racing-line helpers: smoothed curvature -> gentle line offset toward the inside.
    const kLine = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      for (let k = -10; k <= 10; k++) s += curv[(i + k + n) % n];
      kLine[i] = s / 21;
    }
    this.kLine = kLine;
    const maxOff = Math.max(0.8, Math.min(3.0, this.halfWidth - 2.0));
    const latLine = new Float32Array(n);
    for (let i = 0; i < n; i++) latLine[i] = clamp(kLine[i] * 55, -maxOff, maxOff);
    this.latLine = latLine;

    // DRS zones: straight sections at least ~160 m long.
    const straight = new Uint8Array(n);
    const drsZone = new Uint8Array(n);
    const straightThreshold = 0.0024;
    let runStart = -1;
    const runs = [];
    // Find a non-straight index to start scanning so runs wrap cleanly.
    let startScan = 0;
    while (startScan < n && Math.abs(curv[startScan]) < straightThreshold) startScan++;
    for (let step = 0; step <= n; step++) {
      const i = (startScan + step) % n;
      const isStraight = Math.abs(curv[i]) < straightThreshold;
      if (isStraight) {
        straight[i] = 1;
        if (runStart < 0) runStart = step;
      } else if (runStart >= 0) {
        const len = (step - runStart) * this.ds;
        if (len >= 120) {
          const run = { startIdx: (startScan + runStart) % n, len, drs: len >= 165 };
          runs.push(run);
          for (let k = runStart; k < step; k++) {
            if (run.drs) drsZone[(startScan + k) % n] = 1;
          }
        }
        runStart = -1;
      }
    }
    this.straights = runs;
    this.drsZone = drsZone;

    // Spatial hash for scenery placement / quick proximity queries.
    this._cell = 30;
    this._grid = new Map();
    for (let i = 0; i < n; i++) {
      const key = this._key(x[i], z[i]);
      let arr = this._grid.get(key);
      if (!arr) {
        arr = [];
        this._grid.set(key, arr);
      }
      if (arr.length < 400) arr.push(i);
    }

    // Bounding box (for minimap + far scenery).
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < n; i++) {
      if (x[i] < minX) minX = x[i];
      if (x[i] > maxX) maxX = x[i];
      if (z[i] < minZ) minZ = z[i];
      if (z[i] > maxZ) maxZ = z[i];
    }
    this.bounds = { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2, size: Math.max(maxX - minX, maxZ - minZ) };
  }

  _key(x, z) {
    return `${Math.floor(x / this._cell)},${Math.floor(z / this._cell)}`;
  }

  /** True if (px, pz) is at least `minDist` metres away from every track centreline point. */
  isClearOfTrack(px, pz, minDist) {
    const c = this._cell;
    const cx = Math.floor(px / c);
    const cz = Math.floor(pz / c);
    const reach = Math.ceil((minDist + this.ds) / c);
    const min2 = minDist * minDist;
    for (let gx = cx - reach; gx <= cx + reach; gx++) {
      for (let gz = cz - reach; gz <= cz + reach; gz++) {
        const arr = this._grid.get(`${gx},${gz}`);
        if (!arr) continue;
        for (let k = 0; k < arr.length; k += 3) {
          const i = arr[k];
          const dx = this.x[i] - px;
          const dz = this.z[i] - pz;
          if (dx * dx + dz * dz < min2) return false;
        }
      }
    }
    return true;
  }

  wrapIndex(i) {
    const n = this.n;
    return ((i % n) + n) % n;
  }

  /** World position at sample index + lateral offset (+ = right). */
  point(index, lateral = 0) {
    const i = this.wrapIndex(index);
    return {
      x: this.x[i] + this.rx[i] * lateral,
      z: this.z[i] + this.rz[i] * lateral,
      y: this.y[i],
      yaw: this.yaw[i],
    };
  }

  /** Position at arc length s (metres from start line) + lateral offset, interpolated. */
  posAtS(s, lateral = 0) {
    const n = this.n;
    let u = s / this.ds;
    u = ((u % n) + n) % n;
    const i = Math.floor(u) % n;
    const j = (i + 1) % n;
    const t = u - Math.floor(u);
    const x = this.x[i] + (this.x[j] - this.x[i]) * t;
    const z = this.z[i] + (this.z[j] - this.z[i]) * t;
    const y = this.y[i] + (this.y[j] - this.y[i]) * t;
    const yaw = this.yaw[i] + wrapAngle(this.yaw[j] - this.yaw[i]) * t;
    return { x: x + Math.cos(yaw) * lateral, z: z - Math.sin(yaw) * lateral, y, yaw };
  }

  /**
   * Locate a world point relative to the centreline.
   * With a hint index, searches a local window around it (fast, used per frame).
   */
  locate(px, pz, hint = -1, back = 10, ahead = 45) {
    const n = this.n;
    // Nearest point on the centreline polyline: project onto each local
    // segment so cars running wide (large lateral offsets) still map to the
    // right index and lateral distance, even in tight corners.
    let best = -1;
    let bestU = 0;
    let bestD = Infinity;
    const testSeg = (i) => {
      const j = i + 1 === n ? 0 : i + 1;
      const ax = this.x[i];
      const az = this.z[i];
      const dx = this.x[j] - ax;
      const dz = this.z[j] - az;
      const len2 = dx * dx + dz * dz || 1e-9;
      let u = ((px - ax) * dx + (pz - az) * dz) / len2;
      u = u < 0 ? 0 : u > 1 ? 1 : u;
      const cx = ax + dx * u - px;
      const cz = az + dz * u - pz;
      const d = cx * cx + cz * cz;
      if (d < bestD) {
        bestD = d;
        best = i;
        bestU = u;
      }
    };
    if (hint < 0) {
      for (let i = 0; i < n; i++) testSeg(i);
    } else {
      const h = this.wrapIndex(hint);
      for (let k = -back; k <= ahead; k++) testSeg((h + k + n) % n);
      // If we somehow ran far away from the hint, fall back to a global search.
      if (bestD > 60 * 60) {
        bestD = Infinity;
        best = -1;
        for (let i = 0; i < n; i++) testSeg(i);
      }
    }
    const i = best;
    const j = i + 1 === n ? 0 : i + 1;
    const t = bestU;
    const dx = this.x[j] - this.x[i];
    const dz = this.z[j] - this.z[i];
    const yaw = Math.atan2(-dx, -dz);
    const rx = Math.cos(yaw);
    const rz = -Math.sin(yaw);
    const cxp = this.x[i] + dx * t;
    const czp = this.z[i] + dz * t;
    const lateral = (px - cxp) * rx + (pz - czp) * rz;
    const y = this.y[i] + (this.y[j] - this.y[i]) * t;
    return {
      index: i,
      t,
      s: (i + t) * this.ds,
      lateral,
      y,
      yaw,
      curvature: this.curv[i] + (this.curv[j] - this.curv[i]) * t,
      nextYaw: this.yaw[j],
    };
  }

  /** Surface info for a lateral offset (right positive). */
  surfaceAt(lateral) {
    const a = Math.abs(lateral);
    if (a <= this.halfWidth) return TRACK_SURFACE;
    if (a <= this.halfWidth + this.kerbWidth) return KERB_SURFACE;
    if (a >= this.barrier - 0.25) return WALL_SURFACE;
    return RUNOFF[this.runoffType] || RUNOFF.grass;
  }

  /**
   * Grip/drag multipliers for the physics step, blending smoothly across the
   * track edge so crossing kerbs does not feel like a step change.
   */
  surfaceInput(lateral) {
    const s = this.surfaceAt(lateral);
    if (s.type === 'track') return { grip: 1, drag: 1, surface: s };
    if (s.type === 'kerb') return { grip: 0.985, drag: 1.03, surface: s };
    return { grip: s.grip, drag: s.drag, surface: s };
  }

  /** Upcoming corner prediction for the minimap HUD (GTA-style). */
  upcomingTurn(index, speed = 30) {
    const n = this.n;
    const i0 = this.wrapIndex(index);
    const here = this.curv[i0];
    const step = Math.max(1, Math.round(4 / this.ds));
    const horizon = Math.max(60, Math.min(150, speed * 2.2 + 40));
    let found = null;
    for (let d = 0; d <= horizon; d += step * this.ds) {
      const j = (i0 + Math.round(d / this.ds)) % n;
      const k = this.curv[j];
      if (Math.abs(k) > 1 / 110) {
        if (Math.abs(k) > 0.006) {
          found = { index: j, dist: d, k };
        }
        break;
      }
    }
    // Look for the maximum curvature in the next window for severity.
    let peak = 0;
    let peakDir = 0;
    const scan = Math.round(Math.max(70, Math.min(170, speed * 2.4 + 45)) / this.ds);
    for (let k = 8; k < scan; k += step) {
      const kk = this.curv[(i0 + k) % n];
      if (Math.abs(kk) > Math.abs(peak)) peak = kk;
    }
    const inCorner = Math.abs(here) > 1 / 90;
    let dir = 0;
    let dist = 0;
    let severity = 0;
    if (inCorner) {
      dir = Math.sign(here);
      dist = 0;
      severity = clamp(Math.abs(here) / 0.05, 0.2, 1);
    } else if (peak !== 0 && Math.abs(peak) > 1 / 95) {
      dir = Math.sign(peak);
      severity = clamp(Math.abs(peak) / 0.05, 0.2, 1);
      // Distance to the corner start.
      for (let d = 0; d <= horizon; d += step * this.ds) {
        const j = (i0 + Math.round(d / this.ds)) % n;
        if (Math.abs(this.curv[j]) > 1 / 110) {
          dist = d;
          break;
        }
      }
    }
    return { dir, dist, severity, inCorner, found };
  }

  /** Grid slot (gridPos 0 = pole) behind the start line on alternating sides. */
  gridSlot(gridPos) {
    const s = this.length - 16 - gridPos * 8.5;
    const lateral = gridPos % 2 === 0 ? -2.3 : 2.3;
    return this.posAtS(s, lateral);
  }
}
