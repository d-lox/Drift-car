// Location-specific hero landmarks for Apex GP circuits. Each landmark is
// original low-poly geometry added to the existing TrackWorld chunk builders so
// it batches with the surroundings and is culled with its chunk. No spectators
// and no real-world trademarks or team branding are depicted.

import * as THREE from 'three';
import { composeMatrix } from './meshBuilder.js';

export const LANDMARK_CYL = new THREE.CylinderGeometry(1, 1, 1, 12);
export const LANDMARK_SPH = new THREE.SphereGeometry(1, 12, 8);

/**
 * @param {object} world TrackWorld instance (needs track, look, wallOuter, rng, chunkOf, baseY, _groundHeight)
 * @param {object} geo shared geometries: { ICO, CONE, TORUS, CYL, SPH }
 */
export function buildLandmarks(world, geo) {
  const tr = world.track;
  const L = world.look;
  const n = tr.n;
  const mark = L.landmark;
  if (!mark) return;
  const wall = world.wallOuter;
  const rng = world.rng;
  const S = tr.length;
  const night = L.night || L.neon;
  const streetWater = tr.street && L.water;
  const { ICO, CONE, TORUS, CYL, SPH } = geo;

  const anchorAt = (frac, side, lat) => {
    const k = ((Math.round((((frac % 1) + 1) % 1) * n) % n) + n) % n;
    const px = tr.x[k] + tr.rx[k] * side * lat;
    const pz = tr.z[k] + tr.rz[k] * side * lat;
    const clear = wall + 8 + Math.max(0, lat - wall - 8) * 0.3;
    if (!tr.isClearOfTrack(px, pz, clear)) return null;
    const gy = world._groundHeight(px, pz, side * lat, k);
    return { ch: world.chunkOf(k), x: px, z: pz, y: gy - 0.12, yaw: tr.yaw[k], side, lat };
  };
  const findSpot = (frac, side, lat) => {
    for (let d = 0; d <= 180; d += 10) {
      for (const s of d === 0 ? [0] : [d, -d]) {
        const a = anchorAt(frac + s / S, side, lat);
        if (a) return a;
      }
    }
    return null;
  };
  const P = (a, lx, ly, lz) => [
    a.x + Math.cos(a.yaw) * lx + Math.sin(a.yaw) * lz,
    a.y + ly,
    a.z - Math.sin(a.yaw) * lx + Math.cos(a.yaw) * lz,
  ];
  const box = (a, mb, lx, ly, lz, w, h, l, col, rot = 0, pitch = 0, roll = 0) => {
    const [wx, wy, wz] = P(a, lx, ly, lz);
    mb.addBox(wx, wy, wz, w, h, l, col, a.yaw + rot, pitch, roll);
  };
  const cyl = (a, mb, lx, ly, lz, r, h, col, rot = 0, pitch = 0, roll = 0) => {
    const [wx, wy, wz] = P(a, lx, ly, lz);
    mb.addGeometry(CYL, composeMatrix(wx, wy, wz, a.yaw + rot, pitch, roll, r, h, r), col);
  };
  const ball = (a, mb, lx, ly, lz, r, col, sy = 1, sx = 1, sz = 1) => {
    const [wx, wy, wz] = P(a, lx, ly, lz);
    mb.addGeometry(SPH, composeMatrix(wx, wy, wz, 0, 0, 0, r * sx, r * sy, r * sz), col);
  };
  const cone = (a, mb, lx, ly, lz, r, h, col, rot = 0, pitch = 0, roll = 0) => {
    const [wx, wy, wz] = P(a, lx, ly, lz);
    mb.addGeometry(CONE, composeMatrix(wx, wy, wz, a.yaw + rot, pitch, roll, r, h, r), col);
  };
  const flag = (a, lx, lz, h, cols, rot = 0) => {
    const g = a.ch.gloss;
    box(a, g, lx, h / 2, lz, 0.13, h, 0.13, '#e2e7ee');
    ball(a, g, lx, h + 0.18, lz, 0.2, '#ffd23f');
    for (let i = 0; i < cols.length; i++) {
      box(a, g, lx + 0.62 + i * 0.86, h - 0.55, lz, 0.86, 0.75, 0.07, cols[i], rot);
    }
  };
  const gableRoof = (a, mb, lx, ly, lz, w, d, col, slope = 0.55) => {
    const half = w / 2;
    const slabLen = half / Math.cos(slope) + 0.25;
    const rise = (Math.tan(slope) * half) / 2;
    box(a, mb, lx - half / 2, ly + rise, lz, slabLen, 0.28, d, col, 0, 0, slope);
    box(a, mb, lx + half / 2, ly + rise, lz, slabLen, 0.28, d, col, 0, 0, -slope);
  };
  const tower = (a, lx, lz, w, d, h, col, opt = {}) => {
    const g = a.ch.gloss;
    box(a, g, lx, h / 2, lz, w, h, d, col);
    box(a, g, lx, 2.2, lz, w + 1.0, 4.4, d + 1.0, shade(col, 0.74));
    const rows = Math.max(1, Math.min(12, Math.floor(h / 6.5)));
    for (let f = 0; f < rows; f++) {
      const fy = 5.6 + (f * (h - 7)) / rows;
      if (fy > h - 2.4) break;
      const litRow = night && rng() < 0.72;
      const bandCol = litRow ? opt.win || '#ffd27a' : opt.glass || '#354a63';
      const target = litRow ? a.ch.lights : g;
      box(a, target, lx, fy, lz, w + 0.14, 1.25, d + 0.14, bandCol);
    }
    box(a, g, lx, h + 0.55, lz, w * 0.52, 1.1, d * 0.52, shade(col, 0.9));
    if (opt.spire) {
      box(a, g, lx, h + 4.8, lz, 0.45, 7.6, 0.45, '#c9ced8');
      box(a, a.ch.lights, lx, h + 8.8, lz, 0.55, 0.55, 0.55, '#ff3b4a');
    }
    if (opt.neon) box(a, a.ch.lights, lx, h - 0.9, lz, w + 0.3, 0.42, d + 0.3, opt.neon);
    if (opt.crown) box(a, opt.crownLights ? a.ch.lights : g, lx, h + 1.6, lz, w * 0.8, 1.3, d * 0.8, opt.crown);
  };
  const dune = (a, lx, lz, r, col, h = 0.28) => {
    const [wx, , wz] = P(a, lx, 0, lz);
    a.ch.matte.addGeometry(ICO, composeMatrix(wx, a.y + r * h * 0.15, wz, rng() * 6, 0, 0, r, r * h, r * 0.85), col);
  };
  const wheel = (a, lx, lz, R, rimCol, gondolaCols, baseLift = 0) => {
    const cy = R + 2.2 + baseLift;
    const g = a.ch.gloss;
    const [wx, wy, wz] = P(a, lx, cy, lz);
    const yaw = a.yaw;
    g.addGeometry(TORUS, composeMatrix(wx, wy, wz, yaw, 0, 0, R, R, R), rimCol);
    g.addGeometry(TORUS, composeMatrix(wx, wy, wz, yaw, 0, 0, R * 0.84, R * 0.84, R * 0.84), rimCol);
    for (let sp = 0; sp < 8; sp++) {
      const ang = (sp / 8) * Math.PI * 2;
      g.addGeometry(CYL, composeMatrix(wx, wy, wz, yaw, 0, ang + Math.PI / 2, 0.09, R * 1.86, 0.09), '#9aa4b4');
    }
    for (const sx of [-1, 1]) {
      box(a, g, lx + sx * R * 0.42, cy * 0.5, lz, 0.55, Math.hypot(R * 0.42, cy) + 1, 0.55, '#8d96a6', 0, 0, sx * 0.34);
    }
    box(a, g, lx, cy, lz, R * 0.24, R * 0.24, 1.2, '#dfe5ec');
    const ng = 12;
    for (let i = 0; i < ng; i++) {
      const ang = (i / ng) * Math.PI * 2;
      const col = gondolaCols[i % gondolaCols.length];
      const lit = night ? a.ch.lights : g;
      box(a, lit, lx + Math.cos(ang) * R, cy + Math.sin(ang) * R, lz, 1.15, 1.35, 1.4, col);
    }
    if (night) {
      for (let i = 0; i < 16; i++) {
        const ang = (i / 16) * Math.PI * 2;
        const [bx, by, bz] = P(a, lx + Math.cos(ang) * R, cy + Math.sin(ang) * R, lz);
        a.ch.lights.addBox(bx, by, bz, 0.42, 0.42, 0.42, i % 2 ? '#ffffff' : '#ff7ad1', yaw);
      }
    }
  };
  const boat = (a, lx, lz, len, hullCol, trimCol, sail = false) => {
    const g = a.ch.gloss;
    const wy = world.baseY - 0.12 - a.y;
    const beam = len * 0.32;
    box(a, g, lx, wy + 0.55, lz, beam, 1.1, len, hullCol);
    box(a, g, lx, wy + 1.0, lz - len * 0.02, beam * 1.04, 0.24, len * 0.94, trimCol);
    box(a, g, lx, wy + 1.45, lz + len * 0.08, beam * 0.68, 0.95, len * 0.48, '#f5f7fa');
    box(a, g, lx, wy + 1.62, lz + len * 0.08, beam * 0.7, 0.34, len * 0.22, '#223247');
    box(a, g, lx, wy + 0.6, lz - len * 0.54, beam * 0.55, 0.9, len * 0.2, hullCol, 0, 0.35);
    if (sail) {
      cyl(a, g, lx, wy + len * 0.42, lz - len * 0.05, 0.09, len * 0.82, '#e8ecf1');
      box(a, g, lx, wy + len * 0.46, lz + len * 0.07, 0.1, len * 0.6, len * 0.36, '#f6f8fa');
    } else {
      cyl(a, g, lx, wy + 3.0, lz + len * 0.1, 0.06, 3.0, '#e2e7ee');
      if (night) box(a, a.ch.lights, lx, wy + 1.56, lz + len * 0.08, beam * 0.5, 0.25, len * 0.3, '#ffd88f');
    }
  };
  const placeBoat = (frac, side, len, hull, trim, sail = false) => {
    const lat = streetWater ? wall + 38 : L.water ? wall + 82 : wall + 40;
    const a = findSpot(frac, side, lat);
    if (a) boat(a, 0, 0, len, hull, trim, sail);
  };

  if (mark === 'shanghai') {
    // Modern Chinese city outskirts: glass skyline, a broadcast tower with
    // spheres and a traditional garden pavilion among deciduous parkland.
    const pal = ['#5f7f9e', '#6f8fb0', '#4f6f92', '#8aa3bd', '#7a93ae'];
    for (let i = 0; i < 8; i++) {
      const a = findSpot(0.05 + i * 0.035, i % 3 === 0 ? 1 : -1, wall + 58 + (i % 3) * 14);
      if (!a) continue;
      const h = 34 + ((i * 17) % 46) + (i === 2 ? 30 : 0);
      tower(a, (i % 3 - 1) * 12, -i * 6, 9 + (i % 3) * 2, 9 + (i % 2) * 3, h, pal[i % pal.length], {
        win: i % 2 ? '#9fd8ff' : '#ffd27a',
        spire: i === 2 || i === 5,
        neon: i % 3 === 0 ? '#39e6ff' : null,
      });
    }
    const tv = findSpot(0.14, 1, wall + 52);
    if (tv) {
      const g = tv.ch.gloss;
      const st = '#b8bfca';
      cyl(tv, g, 0, 14, 0, 1.9, 28, st);
      ball(tv, g, 0, 15, 0, 5.4, '#d9a14a');
      cyl(tv, g, 0, 33, 0, 1.25, 22, st);
      ball(tv, g, 0, 38, 0, 3.8, '#d9a14a');
      cyl(tv, g, 0, 52, 0, 0.55, 22, st);
      ball(tv, tv.ch.lights, 0, 63, 0, 0.8, '#ff3344');
      if (night) {
        ball(tv, tv.ch.lights, 0, 15, 0, 5.55, '#ffb347');
        ball(tv, tv.ch.lights, 0, 38, 0, 3.95, '#ffb347');
      }
    }
    const pv = findSpot(0.24, 1, wall + 19);
    if (pv) {
      const g = pv.ch.gloss;
      box(pv, g, 0, 3.2, 0, 5.2, 0.5, 5.2, '#7b2d2a');
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(pv, g, sx * 2.2, 1.8, sz * 2.2, 0.42, 3.2, 0.42, '#b03a32');
      box(pv, g, 0, 4.0, 0, 8.2, 0.42, 8.2, '#2e5d4a');
      box(pv, g, 0, 4.9, 0, 6.0, 0.42, 6.0, '#2e5d4a');
      box(pv, g, 0, 5.8, 0, 3.6, 0.42, 3.6, '#2e5d4a');
      ball(pv, g, 0, 6.5, 0, 0.5, '#e6c25a');
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          box(pv, g, sx * 4.2, 4.45, sz * 4.2, 1.7, 0.24, 1.7, '#3b7560', 0, 0.35 * sz, 0.35 * sx);
        }
      }
    }
    return;
  }

  if (mark === 'bahrain') {
    // Desert dunes, a sand-coloured fort with wind towers and red/white flags.
    const sandCols = ['#c9a06a', '#bd9460', '#d2ad78', '#b58a57'];
    for (let i = 0; i < 6; i++) {
      const a = findSpot(0.05 + i * 0.13, i % 2 ? 1 : -1, wall + 62 + (i % 2) * 24);
      if (!a) continue;
      dune(a, (i % 3 - 1) * 24, (i % 2) * 20, 26 + (i % 3) * 8, sandCols[i % 4], 0.3);
    }
    const w = findSpot(0.12, 1, wall + 30);
    if (w) {
      const g = w.ch.gloss;
      const sand = '#d8b37e';
      box(w, g, 0, 4.5, 0, 26, 9, 16, sand);
      for (let i = 0; i < 5; i++) box(w, g, -10 + i * 5, 9.5, 0, 2.2, 1.2, 2.2, '#c39a66');
      for (let t = 0; t < 3; t++) {
        const lx = -8 + t * 8;
        const h = 24 + t * 5;
        for (let s = 0; s < 4; s++) {
          const f = 1 - s * 0.16;
          box(w, g, lx, 9 + (h / 8) * (s * 2 + 1), 0, 5.4 * f, h / 4, 5.4 * f, t === 1 ? '#c9a877' : sand);
        }
        box(w, w.ch.lights, lx, 9 + h + 0.6, 0, 2.0, 1.0, 2.0, '#ffd27a');
        if (night) box(w, w.ch.lights, lx, 9 + h * 0.5, 0, 1.0, h * 0.7, 1.0, '#ffb85c');
      }
      box(w, g, 0, 45, 0, 0.5, 14, 0.5, '#b8bfca');
      box(w, w.ch.lights, 0, 52.4, 0, 0.7, 0.7, 0.7, '#ff3b4a');
      for (let i = 0; i < 4; i++) {
        const lx = -11 + i * 7.3;
        box(w, g, lx, 2.2, 8.6, 7.0, 4.4, 1.2, '#c5a06e');
        box(w, g, lx, 3.0, 9.25, 2.2, 2.6, 0.2, '#3a2b21');
      }
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.02 + i * 0.03, -1, wall + 16);
      if (f) flag(f, 0, 0, 14, ['#f4f6f8', '#ce1126']);
    }
    return;
  }

  if (mark === 'monaco') {
    // Harbour: yachts moored on the water side, pastel hillside terraces and
    // a belle-époque casino with green cupolas.
    for (let i = 0; i < 5; i++) {
      placeBoat(0.03 + i * 0.055, -1, 9 + (i % 3) * 2.5, '#f4f6f8', ['#1d3a8f', '#b3202c', '#1d7a86'][i % 3], false);
    }
    const cols = ['#f2d6b3', '#e9b8a3', '#f4e6cf', '#e7c18e', '#f6ddc9', '#dfb4b0'];
    for (let i = 0; i < 7; i++) {
      const a = findSpot(0.06 + i * 0.055, 1, wall + 34 + (i % 3) * 10);
      if (!a) continue;
      const h = 13 + (i % 4) * 7;
      tower(a, 0, 0, 10 + (i % 2) * 3, 9 + (i % 3) * 2, h, cols[i % cols.length], {
        win: '#ffe4a8',
        glass: '#5a7a92',
        crown: i % 2 ? '#c95d4a' : null,
      });
    }
    const c = findSpot(0.2, 1, wall + 30);
    if (c) {
      const g = c.ch.gloss;
      const cream = '#efdcc0';
      box(c, g, 0, 6.5, 0, 22, 13, 12, cream);
      box(c, g, 0, 1.1, 0, 23, 2.2, 13, '#d8bf9a');
      for (let k = 0; k < 6; k++) {
        const lx = -9 + k * 3.6;
        box(c, g, lx, 3.2, -6.06, 2.3, 4.6, 0.25, '#4a5a70');
        box(c, g, lx, 3.2, 6.06, 2.3, 4.6, 0.25, '#4a5a70');
        if (night) box(c, c.ch.lights, lx, 3.2, -6.2, 1.8, 3.8, 0.1, '#ffd98a');
      }
      box(c, g, 0, 13.3, 0, 23.4, 0.7, 13.4, '#e3cba6');
      for (const sx of [-1, 1]) {
        box(c, g, sx * 8.5, 15.6, 0, 4.6, 4.4, 4.6, cream);
        ball(c, g, sx * 8.5, 18.4, 0, 3.0, '#3f8f7c', 0.95);
        box(c, c.ch.lights, sx * 8.5, 21.5, 0, 0.3, 1.6, 0.3, '#ffd27a');
      }
      box(c, g, 0, 15.4, 0, 9, 4.2, 7, cream);
      ball(c, g, 0, 18.2, 0, 4.0, '#3f8f7c', 0.9);
      flag(c, -5, -7, 16, ['#ce1126', '#f4f6f8']);
      if (night) flag(c, 5, -7, 16, ['#ce1126', '#f4f6f8']);
    }
    return;
  }

  if (mark === 'singapore') {
    // Neon garden-city: lit supertrees, an observation wheel, and triple
    // towers joined by a sky park, glowing against the night sky.
    const treeCols = ['#b05cff', '#2ce0d0', '#ff4fa3', '#7dff7a', '#ffb347'];
    for (let i = 0; i < 6; i++) {
      const a = findSpot(0.04 + i * 0.038, 1, wall + 20 + (i % 2) * 2);
      if (!a) continue;
      const g = a.ch.gloss;
      const h = 13 + (i % 3) * 4;
      const tc = treeCols[i % treeCols.length];
      for (let s = 0; s < 3; s++) cyl(a, g, 0, 1 + s * (h / 3), 0, 1.15 - s * 0.16, h / 3, '#2a3345');
      ball(a, night ? a.ch.lights : g, 0, h + 1.6, 0, 4.6 + (i % 2) * 0.8, tc, 0.36);
      ball(a, night ? a.ch.lights : g, 0, h + 2.6, 0, 2.6, tc, 0.42);
    }
    for (let i = 0; i < 2; i++) {
      placeBoat(0.08 + i * 0.14, -1, 10 + i * 3, '#f4f6f8', i ? '#b3202c' : '#1d3a8f', false);
    }
    const w = findSpot(0.24, 1, wall + 40);
    if (w) wheel(w, 0, 0, 21, '#cfd8e6', ['#ff4fa3', '#2ce0d0', '#ffd400', '#b05cff'], 3.1);
    const t = findSpot(0.16, 1, wall + 56);
    if (t) {
      const g = t.ch.gloss;
      for (let i = 0; i < 3; i++) {
        tower(t, -13 + i * 13, 0, 10, 12, 58 + (i === 1 ? 6 : 0), '#3c5578', {
          win: '#ffe2a0',
          glass: '#213a5e',
          neon: '#2ce0d0',
          crown: '#2c4568',
        });
      }
      box(t, g, 0, 58.5, 0, 37, 1.8, 8, '#4a6588');
      if (night) box(t, t.ch.lights, 0, 59.5, -4.1, 36, 0.35, 0.3, '#2ce0d0');
      for (const sx of [-1, 1]) box(t, g, sx * 14, 60.5, 0, 6, 2.6, 6, '#3a8f7c');
    }
    return;
  }

  if (mark === 'silverstone') {
    // English airfield: arched hangars, a control tower, hedgerows and flags.
    for (let i = 0; i < 3; i++) {
      const a = findSpot(0.1 + i * 0.09, 1, wall + 36);
      if (!a) continue;
      const g = a.ch.gloss;
      box(a, g, 0, 3.4, 0, 26, 6.8, 18, '#8b9399');
      box(a, g, 0, 1.9, -9.1, 7.2, 3.8, 0.3, '#39424c');
      gableRoof(a, g, 0, 6.9, 0, 27, 18.6, '#5c6670', 0.5);
      box(a, g, -9, 3.6, -9.08, 2.0, 1.4, 0.2, '#e3263b');
      box(a, g, 9, 3.6, -9.08, 2.0, 1.4, 0.2, '#1f3fd6');
      if (night) box(a, a.ch.lights, 0, 6.0, -8.92, 16, 0.25, 0.2, '#dfeaff');
    }
    const c = findSpot(0.36, 1, wall + 30);
    if (c) {
      const g = c.ch.gloss;
      box(c, g, 0, 7, 0, 5.2, 14, 5.2, '#d9dde2');
      box(c, g, 0, 8.2, 0, 5.4, 0.6, 5.4, '#39424c');
      box(c, g, 0, 13.2, 0, 8.2, 2.8, 8.2, '#2a3748');
      box(c, g, 0, 13.2, -4.16, 7.4, 1.6, 0.15, '#a9d6ff');
      box(c, g, 0, 17.4, 0, 0.35, 6, 0.35, '#cfd5dd');
      box(c, c.ch.lights, 0, 20.5, 0, 0.6, 0.6, 0.6, '#ff3b4a');
    }
    for (let i = 0; i < 8; i++) {
      const h = findSpot(0.05 + i * 0.055, i % 2 ? 1 : -1, wall + 16);
      if (!h) continue;
      box(h, h.ch.matte, 0, 0.9, 0, 1.8, 1.8, 14, i % 2 ? '#2f6a35' : '#356f39');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.04 + i * 0.04, -1, wall + 14);
      if (f) flag(f, 0, 0, 13, ['#1f3fd6', '#f4f6f8', '#e3263b']);
    }
    return;
  }

  if (mark === 'spa') {
    // Ardennes: pine-covered ridges, a stone farmhouse and a small chapel.
    for (let i = 0; i < 10; i++) {
      const a = findSpot(0.04 + i * 0.095, i % 2 ? 1 : -1, wall + 50 + (i % 3) * 16);
      if (!a) continue;
      const s = 1.8 + (i % 3) * 0.7;
      ball(a, a.ch.matte, 0, 0.2, 0, 12 + (i % 3) * 4, '#2c4a33', 0.22);
      for (let p = 0; p < 4; p++) {
        const gx = -6 + p * 4 + (i % 2) * 1.5;
        const gz = (p % 2) * 5 - 2.5;
        const [wx, , wz] = P(a, gx, 0, gz);
        const gy = a.y + 12 * 0.22 * 0.55;
        a.ch.matte.addGeometry(CONE, composeMatrix(wx, gy + 5.5 * s, wz, p, 0, 0, 2.6 * s, 5.5 * s, 2.6 * s), '#1f4a2e');
        a.ch.matte.addGeometry(CONE, composeMatrix(wx, gy + 9.5 * s, wz, p + 1, 0, 0, 1.7 * s, 3.8 * s, 1.7 * s), '#245636');
      }
    }
    const f = findSpot(0.14, 1, wall + 26);
    if (f) {
      const g = f.ch.gloss;
      box(f, g, 0, 2.6, 0, 12, 5.2, 9, '#8f8a80');
      gableRoof(f, g, 0, 5.2, 0, 13, 10, '#3a3430', 0.62);
      box(f, g, 0, 4.2, 0, 12.2, 0.35, 9.2, '#5a4a3a');
      box(f, g, 5, 7.6, 0, 1.4, 3.2, 1.4, '#6f6a62');
      for (let k = 0; k < 3; k++) {
        box(f, g, -3.6 + k * 3.6, 3.0, -4.55, 1.6, 1.6, 0.2, night ? '#3d4b59' : '#3c4a58');
        if (night) box(f, f.ch.lights, -3.6 + k * 3.6, 3.0, -4.68, 1.4, 1.4, 0.1, '#ffd88f');
      }
    }
    const c = findSpot(0.46, -1, wall + 26);
    if (c) {
      const g = c.ch.gloss;
      box(c, g, 0, 2.5, 0, 6, 5, 9, '#a39c90');
      gableRoof(c, g, 0, 5, 0, 7, 10, '#3f3a35', 0.68);
      box(c, g, 0, 8.4, -3.6, 2.4, 6.8, 2.4, '#999287');
      box(c, g, 0, 12.6, -3.6, 2.6, 2.4, 2.6, '#3a3a3e');
      box(c, g, 0, 14.4, -3.6, 0.8, 2.8, 0.8, '#cfd5dd');
    }
    return;
  }

  if (mark === 'suzuka') {
    // Japanese forest circuit: Ferris wheel, torii gate, pagoda and ridge pines.
    const w = findSpot(0.2, 1, wall + 28);
    if (w) wheel(w, 0, 0, 25, '#eef1f5', ['#e3263b', '#1f5bd6', '#ffd23f', '#2ca86a', '#ff8f2e'], 1.5);
    const t = findSpot(0.06, 1, wall + 18);
    if (t) {
      const g = t.ch.gloss;
      const red = '#c92a2a';
      for (const sx of [-1, 1]) {
        box(t, g, sx * 4.2, 4.4, 0, 0.8, 8.8, 0.8, red);
        box(t, g, sx * 4.2, 0.4, 0, 1.4, 0.8, 1.4, '#2b2b30');
      }
      box(t, g, 0, 8.9, 0, 11.6, 0.7, 1.0, red);
      box(t, g, 0, 9.15, 0, 12.6, 0.35, 1.3, '#1f1f24');
      box(t, g, 0, 6.9, 0, 9.6, 0.55, 0.7, red);
    }
    const p = findSpot(0.32, -1, wall + 24);
    if (p) {
      const g = p.ch.gloss;
      box(p, g, 0, 1.4, 0, 8.6, 2.8, 8.6, '#6b2a24');
      for (let k = 0; k < 4; k++) {
        const wdt = 10.5 - k * 2.1;
        box(p, g, 0, 3.4 + k * 2.6, 0, wdt, 1.8, wdt, k % 2 ? '#f3e6cf' : '#8e2f27');
        box(p, g, 0, 4.75 + k * 2.6, 0, wdt + 2.2, 0.38, wdt + 2.2, '#2d3a38');
        if (night) box(p, p.ch.lights, 0, 4.0 + k * 2.6, -wdt / 2 - 0.05, wdt * 0.5, 0.4, 0.12, '#ffcf7a');
      }
      cyl(p, g, 0, 14.6, 0, 0.25, 3.0, '#d9b44a');
    }
    for (let i = 0; i < 8; i++) {
      const a = findSpot(0.05 + i * 0.1, i % 2 ? 1 : -1, wall + 46 + (i % 3) * 12);
      if (!a) continue;
      for (let k = 0; k < 3; k++) {
        const [wx, , wz] = P(a, -5 + k * 5, 0, (k % 2) * 4 - 2);
        a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 9 + (k % 2) * 2, wz, k, 0, 0, 3.0, 9 + (k % 2) * 2, 3.0), '#1e5233');
        a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 15, wz, k + 1, 0, 0, 2.0, 6, 2.0), '#276240');
      }
    }
    return;
  }

  if (mark === 'monza') {
    // Royal park: neoclassical villa, brick chapel, flags and giant park trees.
    const v = findSpot(0.16, 1, wall + 36);
    if (v) {
      const g = v.ch.gloss;
      const cream = '#efe3c8';
      box(v, g, 0, 6.4, 0, 28, 12.8, 13, cream);
      box(v, g, 0, 1.0, 0, 29, 2.0, 14, '#d9c9a8');
      gableRoof(v, g, 0, 12.8, 0, 29, 14, '#b4553f', 0.42);
      box(v, g, 0, 13.9, -6.42, 9.5, 2.8, 0.5, cream);
      for (let k = 0; k < 6; k++) {
        const lx = -9 + k * 3.6;
        cyl(v, g, lx, 6.4, -6.8, 0.46, 10.5, '#f6efdd');
        box(v, g, lx, 1.6, -6.85, 2.6, 0.5, 1.6, '#e5d8bc');
        box(v, g, lx, 7.0, -6.52, 1.6, 3.6, 0.15, night ? '#3f4c5e' : '#3f4c5e');
        if (night) box(v, v.ch.lights, lx, 7.0, -6.64, 1.4, 3.2, 0.1, '#ffcf7a');
      }
      for (const sx of [-1, 1]) {
        box(v, g, sx * 12, 3.8, -6.56, 2.2, 4.6, 0.15, '#3f4c5e');
        box(v, g, sx * 11.5, 14.2, 0, 3.2, 2.8, 3.2, cream);
        gableRoof(v, g, sx * 11.5, 15.6, 0, 4.2, 4.2, '#a94a36', 0.55);
      }
    }
    const c = findSpot(0.42, -1, wall + 28);
    if (c) {
      const g = c.ch.gloss;
      box(c, g, 0, 4.2, 0, 11, 8.4, 14, '#9c5b45');
      gableRoof(c, g, 0, 8.4, 0, 12, 15, '#7d4638', 0.6);
      box(c, g, 0, 11.8, 4.2, 3.0, 8.4, 3.0, '#9c5b45');
      ball(c, g, 0, 16.4, 4.2, 1.5, '#6f8f7c', 1.2);
      box(c, g, 0, 11.6, 4.2, 0.3, 1.8, 0.3, '#dfe5ec');
    }
    for (let i = 0; i < 10; i++) {
      const a = findSpot(0.05 + i * 0.085, i % 2 ? 1 : -1, wall + 22 + (i % 3) * 9);
      if (!a) continue;
      const s = 2.1 + (i % 3) * 0.7;
      const [wx, , wz] = P(a, 0, 0, 0);
      a.ch.matte.addBox(wx, a.y + 2.2 * s, wz, 0.55 * s, 4.4 * s, 0.55 * s, '#5c4630');
      a.ch.matte.addGeometry(ICO, composeMatrix(wx, a.y + 6.0 * s, wz, i, 0, 0, 4.2 * s, 3.6 * s, 4.2 * s), i % 2 ? '#357a3c' : '#3f8a42');
      a.ch.matte.addGeometry(ICO, composeMatrix(wx + 1.4 * s, a.y + 7.6 * s, wz - 1.0 * s, i + 1, 0, 0, 2.8 * s, 2.4 * s, 2.8 * s), '#2f6d36');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.05 + i * 0.04, 1, wall + 13);
      if (f) flag(f, 0, 0, 13, ['#1f8a4c', '#f4f6f8', '#d3262f']);
    }
    return;
  }

  if (mark === 'vegas') {
    // Neon Strip: glowing hotel towers, a giant wheel, a golden pyramid and a
    // huge roadside marquee beside the start straight.
    const neons = ['#ff2e88', '#1fe6ff', '#ffd400', '#b967ff', '#ff7a1a', '#3dff9a'];
    const hotelCols = ['#1e2740', '#26314f', '#302846', '#1a2c44', '#3a2b3f'];
    for (let i = 0; i < 9; i++) {
      const a = findSpot(0.05 + i * 0.05, i % 2 ? 1 : -1, wall + 54 + (i % 3) * 16);
      if (!a) continue;
      const h = 58 + ((i * 23) % 62);
      tower(a, (i % 3 - 1) * 12, (i % 2) * 14, 12 + (i % 2) * 4, 11 + (i % 3) * 3, h, hotelCols[i % 5], {
        win: neons[i % neons.length],
        glass: '#243450',
        neon: neons[(i + 2) % neons.length],
        crown: '#2b3650',
        crownLights: true,
        spire: i % 4 === 0,
      });
    }
    const py = findSpot(0.24, 1, wall + 44);
    if (py) {
      const [wx, , wz] = P(py, 0, 0, 0);
      const g = py.ch.gloss;
      g.addGeometry(CONE, composeMatrix(wx, py.y + 17, wz, py.yaw + Math.PI / 4, 0, 0, 19, 34, 19), '#2c2f45');
      if (night) {
        g.addGeometry(CONE, composeMatrix(wx, py.y + 17.2, wz, py.yaw + Math.PI / 4, 0, 0, 17.8, 33.0, 17.8), '#e8b24a');
        box(py, py.ch.lights, 0, 34, 0, 0.7, 5, 0.7, '#ffd86b');
      }
    }
    const w = findSpot(0.18, -1, wall + 40);
    if (w) wheel(w, 0, 0, 22, '#e6ebf2', neons, 2.5);
    const m = findSpot(0.012, 1, wall + 13);
    if (m) {
      const g = m.ch.gloss;
      const lit = night ? m.ch.lights : g;
      box(m, g, 0, 5.5, 0, 1.3, 11, 1.3, '#232a3a');
      box(m, g, 0, 12.2, 0, 14, 8.0, 1.2, '#1b2130');
      box(m, lit, 0, 15.2, -0.65, 12.6, 1.0, 0.2, '#ff2e88');
      box(m, lit, 0, 12.4, -0.65, 12.6, 1.0, 0.2, '#1fe6ff');
      box(m, lit, 0, 9.7, -0.65, 12.6, 1.0, 0.2, '#ffd400');
      for (let k = 0; k < 4; k++) box(m, lit, -4.5 + k * 3, 11.0, -0.66, 1.8, 0.4, 0.12, '#ffffff');
    }
    return;
  }

  if (mark === 'yas') {
    // Abu Dhabi marina: yachts, a geometric lattice hotel, lit pavilion.
    for (let i = 0; i < 4; i++) {
      placeBoat(0.04 + i * 0.06, 1, 11 + (i % 2) * 3, '#f5f6f8', ['#c9a14a', '#1f5fa8', '#b3202c'][i % 3], false);
    }
    const h = findSpot(0.18, -1, wall + 40);
    if (h) {
      const g = h.ch.gloss;
      const shell = '#d9dde3';
      box(h, g, 0, 7.5, 0, 40, 15, 15, '#c4ccd6');
      box(h, g, -19, 11, 0, 8, 22, 17, shell);
      box(h, g, 19, 11, 0, 8, 22, 17, shell);
      box(h, g, 0, 3.2, 0, 36, 6.4, 11, '#b7c0cc');
      for (let k = 0; k < 9; k++) {
        const lx = -17 + k * 4.25;
        box(h, g, lx, 14, -7.6, 0.8, 15.5, 0.6, '#eef1f5');
        box(h, g, lx, 14, 7.6, 0.8, 15.5, 0.6, '#eef1f5');
        box(h, g, lx, 6.4, -7.2, 3.2, 2.6, 0.3, night ? '#2f3f55' : '#2f3f55');
        if (night) box(h, h.ch.lights, lx, 6.4, -7.36, 2.8, 2.2, 0.1, '#ffcf7a');
      }
      for (let d = 0; d < 3; d++) {
        box(h, g, -10 + d * 10, 14.2, -7.85, 6.4, 4.2, 0.3, '#33455e');
        if (night) box(h, h.ch.lights, -10 + d * 10, 14.2, -8.0, 5.8, 3.6, 0.1, '#ffcf7a');
      }
      if (night) {
        box(h, h.ch.lights, 0, 22.2, 0, 46, 0.5, 0.5, '#ffd27a');
        box(h, h.ch.lights, 0, 7.9, -7.9, 40, 0.4, 0.3, '#7fe9ff');
      }
    }
    const p = findSpot(0.3, 1, wall + 24);
    if (p) {
      const g = p.ch.gloss;
      cyl(p, g, 0, 0.35, 0, 8.5, 0.7, '#c9ced6');
      for (let k = 0; k < 6; k++) {
        const ang = (k / 6) * Math.PI * 2;
        cyl(p, g, Math.cos(ang) * 6.5, 3.6, Math.sin(ang) * 6.5, 0.28, 6.4, '#dfe4ea');
      }
      cyl(p, g, 0, 7.4, 0, 9.2, 0.9, '#e8ebef');
      if (night) {
        const [wx, wy, wz] = P(p, 0, 7.1, 0);
        p.ch.lights.addGeometry(CYL, composeMatrix(wx, wy, wz, 0, 0, 0, 8.2, 0.35, 8.2), '#ffe0a0');
      }
    }
    return;
  }

  if (mark === 'jeddah') {
    // Red Sea corniche: yachts, balcony towers and a lit waterfront arch.
    for (let i = 0; i < 4; i++) {
      placeBoat(0.04 + i * 0.07, -1, 10 + (i % 3) * 2.5, '#f4f6f8', ['#1d7a86', '#c9a14a', '#1f5fa8'][i % 3], false);
    }
    const pal = ['#d7dde5', '#e7e2d8', '#bcc7d4', '#cfd8e2'];
    for (let i = 0; i < 6; i++) {
      const a = findSpot(0.06 + i * 0.06, 1, wall + 40 + (i % 3) * 10);
      if (!a) continue;
      const h = 34 + ((i * 17) % 38);
      const w = 10 + (i % 2) * 3;
      const g = a.ch.gloss;
      box(a, g, 0, h / 2, 0, w, h, w, pal[i % 4]);
      for (let f = 0; f < Math.floor(h / 6); f++) {
        const fy = 5 + f * 6;
        if (fy > h - 2) break;
        box(a, g, 0, fy, 0, w + 2.2, 0.5, w + 2.2, '#f0f2f5');
        if (night) box(a, a.ch.lights, 0, fy + 1.2, 0, w + 0.3, 0.8, w + 0.3, f % 2 ? '#ffe0a0' : '#a9dcff');
      }
      box(a, g, 0, h + 1.2, 0, w * 0.6, 2.4, w * 0.6, '#d9dfe7');
      box(a, a.ch.lights, 0, h + 2.8, 0, w * 0.62, 0.4, w * 0.62, '#ffd27a');
    }
    const s = findSpot(0.015, 1, wall + 21);
    if (s) {
      const g = s.ch.gloss;
      for (const sx of [-1, 1]) {
        for (let k = 0; k < 5; k++) {
          box(s, g, sx * (4.4 - k * 0.55), 2 + k * 3.4, 0, 1.5, 3.6, 2.0, k % 2 ? '#e8ecf1' : '#3ea6c9', 0, 0, sx * (0.1 + k * 0.085));
        }
      }
      if (night) {
        for (let k = 0; k < 5; k++) box(s, s.ch.lights, 0, 2 + k * 3.4, 1.05, 4.6 - k * 0.9, 0.35, 0.2, '#7fe9ff');
      }
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.03 + i * 0.035, 1, wall + 12);
      if (f) flag(f, 0, 0, 12, ['#1d8a4c', '#f4f6f8']);
    }
    return;
  }

  if (mark === 'miami') {
    // Biscayne Bay: pastel art-deco pavilion, yachts, palms and a big wheel.
    const neon = ['#ff4fa3', '#2ce0d0', '#ffd400', '#b05cff'];
    for (let i = 0; i < 3; i++) {
      placeBoat(0.05 + i * 0.09, -1, 10 + i * 2, '#f5f7f9', ['#ff4fa3', '#2ce0d0', '#1f5fa8'][i], i === 1);
    }
    const p = findSpot(0.09, 1, wall + 30);
    if (p) {
      const g = p.ch.gloss;
      const col = '#ffb4c8';
      box(p, g, 0, 5.4, 0, 13, 10.8, 12, col);
      box(p, g, 0, 12.0, 0, 7.2, 2.6, 6.2, '#8fe3cf');
      box(p, g, 0, 13.9, 0, 3.4, 1.4, 3.2, '#ffe6ad');
      box(p, g, 0, 2.6, -6.55, 11.4, 0.4, 0.2, '#ffe6ad');
      box(p, g, 0, 5.4, -6.55, 11.4, 0.4, 0.2, '#ffe6ad');
      for (let k = 0; k < 4; k++) box(p, g, -4.4 + k * 2.9, 3.8, -6.2, 1.5, 2.8, 0.3, '#22415c');
      box(p, night ? p.ch.lights : g, 0, 10.3, -6.62, 12.8, 0.4, 0.2, '#ff4fa3');
      box(p, night ? p.ch.lights : g, 0, 12.5, -3.25, 6.4, 0.3, 0.2, '#2ce0d0');
      if (night) box(p, p.ch.lights, 0, 3.0, -6.75, 10.8, 1.4, 0.12, '#ffe4b0');
    }
    const w = findSpot(0.3, 1, wall + 38);
    if (w) wheel(w, 0, 0, 19, '#eef2f6', neon, 3.0);
    for (let i = 0; i < 3; i++) {
      const a = findSpot(0.04 + i * 0.07, 1, wall + 26);
      if (a) {
        cyl(a, a.ch.matte, 0, 4.6, 0, 0.32, 9.2, '#8a6a45');
        ball(a, a.ch.matte, 0, 9.6, 0, 3.2, '#2f8a4a', 0.42);
      }
    }
    return;
  }

  if (mark === 'baku') {
    // Caspian waterfront: flame-shaped towers, sandstone old-city wall, yachts.
    for (let i = 0; i < 3; i++) placeBoat(0.05 + i * 0.1, -1, 10 + i * 2, '#f4f6f8', ['#1d7a86', '#c9a14a', '#b3202c'][i], false);
    const f = findSpot(0.14, 1, wall + 52);
    if (f) {
      const g = f.ch.gloss;
      const cols = ['#ff9d3c', '#ffb347', '#ff7a2e'];
      for (let t = 0; t < 3; t++) {
        const lx = -15 + t * 15;
        const h = 62 - Math.abs(t - 1) * 8;
        const lean = t === 1 ? 0 : t === 0 ? -0.07 : 0.07;
        for (let s = 0; s < 6; s++) {
          const wdt = 8.6 - s * 1.05;
          box(f, g, lx + lean * s * 4, 5 + s * 10, 0, wdt, 10.2, wdt * 0.9, '#3e5670', 0, 0, lean * 1.6);
        }
        box(f, g, lx, 5 + 30, -4.0, 3.0, 50, 0.2, night ? cols[t] : '#546d88');
        if (night) for (let s = 0; s < 5; s++) box(f, f.ch.lights, lx, 12 + s * 11, -4.15, 2.6, 6.0, 0.12, cols[(t + s) % 3]);
        box(f, f.ch.lights, lx, h + 7, 0, 1.2, 2.0, 1.2, '#ffd27a');
      }
    }
    const w = findSpot(0.1, 1, wall + 24);
    if (w) {
      const g = w.ch.gloss;
      const stone = '#cdb58f';
      for (let i = 0; i < 6; i++) {
        box(w, g, 0, 1.7, -5 + i * 2.6, 16, 3.4, 2.2, stone);
        for (let c = 0; c < 5; c++) box(w, g, -6.4 + c * 3.2, 3.8, -5 + i * 2.6, 1.2, 0.9, 1.0, shade(stone, 0.9));
        if (i === 2 || i === 4) {
          box(w, g, 0, 5.4, -5 + i * 2.6, 3.0, 4.4, 2.0, stone);
          ball(w, g, 0, 7.8, -5 + i * 2.6, 1.5, '#b89f78', 0.9);
        }
      }
      box(w, g, 7.5, 5.5, 0, 2.4, 11, 2.4, stone);
      box(w, g, 7.5, 11.2, 0, 3.2, 1.0, 3.2, shade(stone, 0.86));
    }
    return;
  }

  if (mark === 'lusail') {
    // Desert city: golden towers, a crescent sculpture and a sand fort.
    const pal = ['#d9c7a6', '#c7b28c', '#e2d3b5', '#b8c2cc', '#cfbf9f'];
    for (let i = 0; i < 7; i++) {
      const a = findSpot(0.05 + i * 0.06, i % 2 ? 1 : -1, wall + 42 + (i % 3) * 14);
      if (!a) continue;
      const h = 40 + ((i * 19) % 50);
      tower(a, (i % 3 - 1) * 10, (i % 2) * 10, 9 + (i % 2) * 3, 9 + (i % 3) * 2, h, pal[i % 5], {
        win: '#ffd88a',
        glass: '#4a5c75',
        crown: '#c9b28c',
        crownLights: true,
        spire: i % 3 === 0,
      });
    }
    const c = findSpot(0.2, 1, wall + 26);
    if (c) {
      const g = c.ch.gloss;
      for (const sx of [-1, 1]) {
        for (let k = 0; k < 7; k++) {
          box(c, g, sx * (5.2 - k * 0.62), 1.4 + k * 2.4, 0, 1.6, 2.6, 2.2, k % 2 ? '#e7e2d8' : '#c9b48f', 0, 0, sx * 0.1);
        }
      }
      box(c, c.ch.lights, 0, 18.2, 0, 2.2, 0.8, 0.8, '#ffd27a');
      if (night) for (let k = 0; k < 6; k++) box(c, c.ch.lights, 0, 3 + k * 2.4, 1.2, 3.6 - k * 0.44, 0.26, 0.15, k % 2 ? '#7fe9ff' : '#ffd27a');
    }
    // low sand fort with crenellations
    const f = findSpot(0.07, -1, wall + 30);
    if (f) {
      const g = f.ch.gloss;
      const sand = '#d3b382';
      box(f, g, 0, 3.4, 0, 20, 6.8, 13, sand);
      for (let k = 0; k < 6; k++) box(f, g, -8 + k * 3.2, 7.3, -6.2, 1.6, 1.2, 1.0, sand);
      for (let k = 0; k < 4; k++) box(f, g, -6.5 + k * 4.3, 2.4, -6.55, 2.0, 3.0, 0.2, '#4b3828');
      for (const sx of [-1, 1]) {
        box(f, g, sx * 9, 8.2, 6, 2.4, 4.6, 2.4, sand);
        box(f, g, sx * 9, 11, 6, 3.0, 0.8, 3.0, shade(sand, 0.88));
      }
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.03 + i * 0.04, 1, wall + 13);
      if (f) flag(f, 0, 0, 13, ['#8a1538', '#f4f6f8']);
    }
    return;
  }

  if (mark === 'mexico') {
    // Volcanic horizon, colourful hillside houses and a big empty stadium bowl.
    const v = findSpot(0.3, -1, wall + 95);
    if (v) {
      const [wx, , wz] = P(v, 0, 0, 0);
      v.ch.matte.addGeometry(CONE, composeMatrix(wx, v.y + 55, wz, v.yaw, 0, 0, 78, 110, 78), '#4a5d55');
      v.ch.matte.addGeometry(CONE, composeMatrix(wx, v.y + 108, wz, v.yaw + 0.3, 0, 0, 22, 22, 22), '#eef2f5');
    }
    const cols = ['#e85d4a', '#f4c542', '#4a9ad8', '#f08a5d', '#7b5ea7', '#56b28a', '#ffd9a0'];
    for (let i = 0; i < 10; i++) {
      const a = findSpot(0.05 + i * 0.06, 1, wall + 30 + (i % 3) * 9);
      if (!a) continue;
      const g = a.ch.gloss;
      const h = 6 + (i % 4) * 2.6;
      box(a, g, 0, h / 2, 0, 8 + (i % 2) * 2, h, 8, cols[i % cols.length]);
      box(a, g, 0, h + 0.5, 0, 8.6 + (i % 2) * 2, 0.7, 8.6, '#d8c9b4');
      box(a, g, 0, 2.1, -4.08, 1.6, 2.2, 0.2, '#35404e');
      if (i % 3 === 0) box(a, g, 2.2, h + 2.0, 0, 1.0, 2.6, 1.0, shade(cols[i % cols.length], 0.85));
    }
    const st = findSpot(0.24, -1, wall + 46);
    if (st) {
      const g = st.ch.gloss;
      for (let k = 0; k < 10; k++) {
        const ang = (k / 10) * Math.PI * 2;
        const lx = Math.cos(ang) * 21;
        const lz = Math.sin(ang) * 21;
        box(st, g, lx, 6.5, lz, 11, 13, 7, k % 2 ? '#d9d2c4' : '#cbc3b5', ang + Math.PI / 2);
        box(st, g, lx, 13.6, lz, 11.6, 1.6, 7.6, '#c94c3e', ang + Math.PI / 2);
        if (night) box(st, st.ch.lights, lx * 0.9, 8.5, lz * 0.9, 8, 0.5, 0.5, '#ffe6a8', ang + Math.PI / 2);
      }
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.04 + i * 0.04, -1, wall + 14);
      if (f) flag(f, 0, 0, 13, ['#1f8a4c', '#f4f6f8', '#d3262f']);
    }
    return;
  }

  if (mark === 'albert') {
    // Lake park: sail boats, city skyline, a lakeside pavilion and tall oaks.
    for (let i = 0; i < 4; i++) placeBoat(0.04 + i * 0.07, 1, 9 + (i % 2) * 2, '#f5f7f9', ['#1f5fa8', '#b3202c', '#1d7a86'][i % 3], i % 2 === 0);
    const pal = ['#7f8b9d', '#93a0b3', '#6c7a90', '#a7b2c2'];
    for (let i = 0; i < 8; i++) {
      const a = findSpot(0.08 + i * 0.05, -1, wall + 82 + (i % 3) * 18);
      if (!a) continue;
      tower(a, (i % 3 - 1) * 13, (i % 2) * 16, 10 + (i % 2) * 4, 10 + (i % 3) * 2, 36 + ((i * 21) % 44), pal[i % 4], {
        win: '#ffe0a0',
        glass: '#3a4f6a',
        spire: i % 3 === 0,
      });
    }
    const p = findSpot(0.16, 1, wall + 28);
    if (p) {
      const g = p.ch.gloss;
      box(p, g, 0, 3.4, 0, 16, 6.8, 10, '#f0e6d2');
      gableRoof(p, g, 0, 6.8, 0, 17, 11, '#3f7f8f', 0.45);
      for (let k = 0; k < 4; k++) box(p, g, -5.4 + k * 3.6, 1.6, -5.15, 2.4, 3.2, 0.2, '#2f3f55');
      if (night) for (let k = 0; k < 4; k++) box(p, p.ch.lights, -5.4 + k * 3.6, 1.6, -5.3, 2.0, 2.8, 0.1, '#ffdf9a');
    }
    for (let i = 0; i < 8; i++) {
      const a = findSpot(0.05 + i * 0.1, i % 2 ? 1 : -1, wall + 22 + (i % 3) * 8);
      if (!a) continue;
      const s = 2.0 + (i % 3) * 0.6;
      const [wx, , wz] = P(a, 0, 0, 0);
      a.ch.matte.addBox(wx, a.y + 2.4 * s, wz, 0.5 * s, 4.8 * s, 0.5 * s, '#b8aa90');
      a.ch.matte.addGeometry(ICO, composeMatrix(wx, a.y + 6.4 * s, wz, i, 0, 0, 3.6 * s, 4.2 * s, 3.6 * s), '#4c8a55');
      a.ch.matte.addGeometry(ICO, composeMatrix(wx + 1.2 * s, a.y + 5.2 * s, wz - 0.8 * s, i + 1, 0, 0, 2.6 * s, 2.4 * s, 2.6 * s), '#3f7a4a');
    }
    return;
  }

  if (mark === 'montreal') {
    // River: yachts, skyline, a hillside cross and rowing markers.
    for (let i = 0; i < 4; i++) placeBoat(0.04 + i * 0.06, -1, 9 + i, '#f4f6f8', ['#1f5fa8', '#b3202c', '#c9a14a', '#1d7a86'][i], i % 2 === 0);
    const pal = ['#7c8798', '#94a0b2', '#6a778c', '#a6b0bf'];
    for (let i = 0; i < 7; i++) {
      const a = findSpot(0.07 + i * 0.055, 1, wall + 86 + (i % 3) * 16);
      if (!a) continue;
      tower(a, (i % 3 - 1) * 12, (i % 2) * 14, 10 + (i % 2) * 3, 10 + (i % 3) * 2, 38 + ((i * 23) % 46), pal[i % 4], {
        win: '#ffe0a0',
        glass: '#3a4f6a',
        spire: i % 3 === 0,
      });
    }
    const h = findSpot(0.28, 1, wall + 44);
    if (h) {
      ball(h, h.ch.matte, 0, 0, 0, 34, '#3d6b45', 0.3);
      const [wx, , wz] = P(h, 0, 0, 0);
      const gy = h.y + 34 * 0.3 * 0.5;
      h.ch.gloss.addBox(wx, gy + 14, wz, 1.0, 28, 1.0, '#eef2f5', h.yaw);
      h.ch.gloss.addBox(wx, gy + 21, wz, 10, 1.1, 1.1, '#eef2f5', h.yaw);
      h.ch.lights.addBox(wx, gy + 22, wz, 9, 0.5, 1.3, '#ffd27a', h.yaw);
    }
    const p = findSpot(0.18, 1, wall + 34);
    if (p) {
      const g = p.ch.gloss;
      box(p, g, 0, 4.2, 0, 20, 8.4, 12, '#e7e3da');
      box(p, g, 0, 8.9, 0, 14, 1.4, 8, '#bfc7d2');
      for (let k = 0; k < 6; k++) box(p, g, -8 + k * 3.2, 4.0, -6.1, 2.0, 3.4, 0.2, night ? '#ffcf7a' : '#2e3f56');
      if (night) for (let k = 0; k < 6; k++) box(p, p.ch.lights, -8 + k * 3.2, 4.0, -6.25, 1.7, 3.0, 0.1, '#ffe1a4');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.05 + i * 0.04, -1, wall + 15);
      if (f) flag(f, 0, 0, 13, ['#d3262f', '#f4f6f8', '#d3262f']);
    }
    return;
  }

  if (mark === 'interlagos') {
    // São Paulo: skyline, colourful hillside houses, flags and big trees.
    const pal = ['#6f7c90', '#8a96a8', '#596a82', '#9aa5b5'];
    for (let i = 0; i < 9; i++) {
      const a = findSpot(0.05 + i * 0.05, i % 2 ? 1 : -1, wall + 48 + (i % 3) * 16);
      if (!a) continue;
      tower(a, (i % 3 - 1) * 12, (i % 2) * 12, 9 + (i % 2) * 4, 9 + (i % 3) * 3, 32 + ((i * 17) % 46), pal[i % 4], {
        win: '#ffe0a0',
        glass: '#364a64',
        spire: i % 4 === 0,
      });
    }
    const cols = ['#e85d4a', '#f4c542', '#4a9ad8', '#f08a5d', '#56b28a', '#e8a0c0'];
    for (let i = 0; i < 10; i++) {
      const a = findSpot(0.06 + i * 0.065, -1, wall + 26 + (i % 3) * 8);
      if (!a) continue;
      const g = a.ch.gloss;
      const h = 5.4 + (i % 4) * 2.4;
      box(a, g, 0, h / 2, 0, 8 + (i % 2) * 2, h, 7.4, cols[i % cols.length]);
      box(a, g, 0, h + 0.45, 0, 8.8, 0.7, 8.2, '#c9c2b6');
      box(a, g, 0, 2.0, -3.8, 1.4, 2.0, 0.2, '#2f3948');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.03 + i * 0.035, 1, wall + 12);
      if (f) flag(f, 0, 0, 13, ['#1f8a4c', '#ffd400', '#1f4fa8']);
    }
    return;
  }

  if (mark === 'spielberg') {
    // Austrian Alps: snowy peaks, timber chalets and dark pine ridges.
    for (let i = 0; i < 4; i++) {
      const a = findSpot(0.1 + i * 0.23, i % 2 ? 1 : -1, wall + 130 + (i % 2) * 50);
      if (!a) continue;
      const [wx, , wz] = P(a, 0, 0, 0);
      const h = 120 + (i % 3) * 30;
      const r = 70 + (i % 2) * 18;
      a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + h / 2, wz, i, 0, 0, r, h, r), i % 2 ? '#5c6b5c' : '#4e6156');
      a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + h * 0.82, wz, i + 0.4, 0, 0, r * 0.42, h * 0.36, r * 0.42), '#eef3f7');
    }
    for (let i = 0; i < 2; i++) {
      const a = findSpot(0.14 + i * 0.2, i % 2 ? 1 : -1, wall + 27);
      if (!a) continue;
      const g = a.ch.gloss;
      box(a, g, 0, 1.8, 0, 11, 3.6, 9, '#e8e2d4');
      box(a, g, 0, 5.2, 0, 11, 3.4, 9, '#7a5636');
      gableRoof(a, g, 0, 6.9, 0, 13.5, 11.5, '#4a3830', 0.62);
      box(a, g, 0, 4.2, -5.1, 9.4, 0.25, 1.3, '#5a4028');
      for (let k = 0; k < 3; k++) box(a, g, -3.2 + k * 3.2, 4.6, -5.55, 1.8, 0.5, 0.4, '#c94c64');
      if (night) box(a, a.ch.lights, 0, 2.4, -4.6, 7, 1.2, 0.12, '#ffdb9a');
    }
    for (let i = 0; i < 8; i++) {
      const a = findSpot(0.04 + i * 0.11, i % 2 ? 1 : -1, wall + 34 + (i % 3) * 12);
      if (!a) continue;
      for (let k = 0; k < 3; k++) {
        const s = 1.4 + (k % 2) * 0.5;
        const [wx, , wz] = P(a, -4 + k * 4, 0, (k % 2) * 4 - 2);
        a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 6 * s, wz, k, 0, 0, 1.9 * s, 6 * s, 1.9 * s), '#1f4a2e');
        a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 10 * s, wz, k + 1, 0, 0, 1.2 * s, 4 * s, 1.2 * s), '#265a39');
      }
    }
    return;
  }

  if (mark === 'catalunya') {
    // Catalan countryside: stone masia with terracotta roof, cypresses, oaks.
    const f = findSpot(0.16, 1, wall + 32);
    if (f) {
      const g = f.ch.gloss;
      const stone = '#c7b28f';
      box(f, g, 0, 3.1, 0, 16, 6.2, 11, stone);
      gableRoof(f, g, 0, 6.2, 0, 17.5, 12.5, '#b4553f', 0.55);
      box(f, g, 5.2, 8.6, 0, 3.4, 7.2, 3.4, stone);
      gableRoof(f, g, 5.2, 12.2, 0, 4.4, 4.4, '#a94a36', 0.6);
      for (let k = 0; k < 4; k++) {
        box(f, g, -5.4 + k * 3.6, 3.0, -5.55, 1.7, 2.6, 0.2, night ? '#ffcf7a' : '#39485a');
        if (night) box(f, f.ch.lights, -5.4 + k * 3.6, 3.0, -5.68, 1.4, 2.2, 0.1, '#ffd98a');
      }
      box(f, g, 0, 2.0, -5.56, 2.2, 3.2, 0.22, '#5a3f2a');
    }
    for (let i = 0; i < 7; i++) {
      const a = findSpot(0.05 + i * 0.07, i % 2 ? 1 : -1, wall + 26 + (i % 3) * 9);
      if (!a) continue;
      const s = 1.5 + (i % 3) * 0.5;
      const [wx, , wz] = P(a, 0, 0, 0);
      a.ch.matte.addBox(wx, a.y + 2.0 * s, wz, 0.34 * s, 4.0 * s, 0.34 * s, '#5e4630');
      a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 7.2 * s, wz, i, 0, 0, 1.25 * s, 6.4 * s, 1.25 * s), '#28573a');
    }
    for (let i = 0; i < 3; i++) {
      const f2 = findSpot(0.04 + i * 0.04, 1, wall + 13);
      if (f2) flag(f2, 0, 0, 13, ['#c60b1e', '#ffc400', '#c60b1e']);
    }
    return;
  }

  if (mark === 'cota') {
    // Texas: tall red-and-white observation tower, flags, oaks, far skyline.
    const t = findSpot(0.09, 1, wall + 28);
    if (t) {
      const g = t.ch.gloss;
      for (let k = 0; k < 8; k++) {
        cyl(t, g, 0, 3 + k * 6, 0, 2.9 - k * 0.16, 6, k % 2 ? '#f4f6f8' : '#d3262f');
      }
      cyl(t, g, 0, 1.2, 0, 5.4, 2.4, '#8d96a6');
      cyl(t, g, 0, 35.4, 0, 5.6, 2.2, '#2b3445');
      cyl(t, g, 0, 37.6, 0, 5.8, 0.9, '#f4f6f8');
      for (let k = 0; k < 8; k++) {
        const ang = (k / 8) * Math.PI * 2;
        box(t, k % 2 ? t.ch.lights : g, Math.cos(ang) * 5.7, 35.5, Math.sin(ang) * 5.7, 1.1, 1.3, 0.3, '#a9d6ff', ang + Math.PI / 2);
      }
      box(t, g, 0, 43, 0, 0.4, 10, 0.4, '#cfd5dd');
      box(t, t.ch.lights, 0, 48.2, 0, 0.6, 0.6, 0.6, '#ff3b4a');
    }
    const pal = ['#8f98a6', '#a4adba', '#7d8796'];
    for (let i = 0; i < 5; i++) {
      const a = findSpot(0.2 + i * 0.05, -1, wall + 76 + (i % 2) * 14);
      if (!a) continue;
      tower(a, (i % 3 - 1) * 10, 0, 10 + (i % 2) * 3, 10, 32 + ((i * 23) % 38), pal[i % 3], {
        win: '#ffe0a0',
        glass: '#3d5068',
        spire: i % 2 === 0,
      });
    }
    for (let i = 0; i < 4; i++) {
      const f = findSpot(0.03 + i * 0.03, -1, wall + 14);
      if (!f) continue;
      const g = f.ch.gloss;
      box(f, g, 0, 6.5, 0, 0.14, 13, 0.14, '#e2e7ee');
      box(f, g, 1.5, 10.6, 0, 2.8, 3.4, 0.08, '#21386e');
      box(f, g, 1.5, 12.6, 0.01, 2.8, 1.6, 0.07, '#f4f6f8');
      box(f, g, 1.5, 9.8, 0.01, 2.8, 1.6, 0.07, '#d3262f');
    }
    return;
  }

  if (mark === 'zandvoort') {
    // North Sea dunes: sand hills, striped lighthouse, beach pavilion, flags.
    const sands = ['#d9c08a', '#cfb37b', '#e2cb98', '#c6a870'];
    for (let i = 0; i < 7; i++) {
      const a = findSpot(0.05 + i * 0.12, i % 2 ? 1 : -1, wall + 40 + (i % 3) * 18);
      if (!a) continue;
      dune(a, (i % 3 - 1) * 20, (i % 2) * 16, 20 + (i % 3) * 8, sands[i % 4], 0.26);
    }
    const lh = findSpot(0.14, 1, wall + 48);
    if (lh) {
      const g = lh.ch.gloss;
      for (let k = 0; k < 6; k++) cyl(lh, g, 0, 3.4 + k * 6.8, 0, 3.5 - k * 0.32, 6.8, k % 2 ? '#f4f6f8' : '#d3262f');
      cyl(lh, g, 0, 41.8, 0, 3.4, 1.4, '#2b3445');
      cyl(lh, g, 0, 43.4, 0, 2.2, 1.8, '#eef2f6');
      cone(lh, g, 0, 46.0, 0, 2.6, 3.4, '#b3202c');
      box(lh, lh.ch.lights, 0, 43.4, -2.1, 1.9, 1.3, 0.3, '#fff2b0');
      if (night) ball(lh, lh.ch.lights, 0, 43.4, 0, 2.4, '#fff2b0', 1);
    }
    const p = findSpot(0.22, 1, wall + 32);
    if (p) {
      const g = p.ch.gloss;
      box(p, g, 0, 1.8, 0, 14, 3.6, 9, '#f0e6d2');
      gableRoof(p, g, 0, 3.6, 0, 15, 10, '#2c7f86', 0.5);
      box(p, g, -4, 2.0, -4.6, 4.2, 2.4, 0.2, '#2f3f55');
      box(p, night ? p.ch.lights : g, 0, 3.2, -4.55, 12, 0.35, 0.2, '#ff7a3d');
      if (night) box(p, p.ch.lights, 0, 1.7, -4.7, 10, 1.6, 0.1, '#ffe0a0');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.04 + i * 0.04, -1, wall + 14);
      if (f) flag(f, 0, 0, 13, ['#ae1c28', '#f4f6f8', '#21468b']);
    }
    return;
  }

  if (mark === 'imola') {
    // Emilia-Romagna: brick farmhouse and old water tower among park oaks.
    const f = findSpot(0.15, 1, wall + 30);
    if (f) {
      const g = f.ch.gloss;
      const brick = '#a8684d';
      box(f, g, 0, 3.2, 0, 15, 6.4, 10, brick);
      gableRoof(f, g, 0, 6.4, 0, 16.5, 11.5, '#8a4b38', 0.5);
      box(f, g, 6.3, 6.8, 0, 2.6, 6.4, 2.6, brick);
      gableRoof(f, g, 6.3, 10.0, 0, 3.6, 3.6, '#8a4b38', 0.6);
      for (let k = 0; k < 4; k++) {
        box(f, g, -5.1 + k * 3.4, 3.1, -5.05, 1.7, 2.6, 0.2, night ? '#3a4858' : '#39485a');
        if (night) box(f, f.ch.lights, -5.1 + k * 3.4, 3.1, -5.2, 1.4, 2.2, 0.1, '#ffd98a');
      }
      box(f, g, -1.0, 1.9, -5.1, 2.0, 3.0, 0.2, '#5a3f2a');
      for (const sx of [-1, 1]) box(f, g, sx * 7.6, 1.4, 0, 1.0, 2.8, 10.6, shade(brick, 0.88));
    }
    const w = findSpot(0.34, -1, wall + 26);
    if (w) {
      const g = w.ch.gloss;
      cyl(w, g, 0, 8, 0, 2.2, 16, '#b7a58c');
      ball(w, g, 0, 17.4, 0, 3.0, '#8d9aa6', 0.75);
      cyl(w, g, 0, 19.6, 0, 0.35, 2.0, '#6b7584');
    }
    for (let i = 0; i < 7; i++) {
      const a = findSpot(0.05 + i * 0.075, i % 2 ? 1 : -1, wall + 22 + (i % 3) * 8);
      if (!a) continue;
      const s = 2.0 + (i % 3) * 0.6;
      const [wx, , wz] = P(a, 0, 0, 0);
      a.ch.matte.addBox(wx, a.y + 2.3 * s, wz, 0.5 * s, 4.6 * s, 0.5 * s, '#5c4630');
      a.ch.matte.addGeometry(ICO, composeMatrix(wx, a.y + 6.3 * s, wz, i, 0, 0, 4.0 * s, 3.6 * s, 4.0 * s), i % 2 ? '#3a7f40' : '#448c46');
    }
    for (let i = 0; i < 3; i++) {
      const f2 = findSpot(0.04 + i * 0.04, -1, wall + 13);
      if (f2) flag(f2, 0, 0, 13, ['#1f8a4c', '#f4f6f8', '#d3262f']);
    }
    return;
  }

  if (mark === 'mugello') {
    // Tuscany: ochre villa with terracotta roof and rows of cypress trees.
    const v = findSpot(0.15, 1, wall + 34);
    if (v) {
      const g = v.ch.gloss;
      const ochre = '#e6c68f';
      box(v, g, 0, 3.0, 0, 18, 6.0, 11, ochre);
      gableRoof(v, g, 0, 6.0, 0, 19.5, 12.5, '#b4553f', 0.45);
      box(v, g, -5, 8.4, 0, 4.4, 6.8, 5.4, ochre);
      gableRoof(v, g, -5, 11.8, 0, 5.8, 6.6, '#a94a36', 0.55);
      for (let k = 0; k < 4; k++) {
        cyl(v, g, -4.4 + k * 3.0, 3.4, -6.0, 0.34, 5.6, '#f4ead6');
        box(v, g, -4.4 + k * 3.0, 3.2, -6.25, 1.6, 3.0, 0.15, night ? '#ffcf7a' : '#3a4658');
      }
      box(v, g, 0, 7.0, 0, 19.2, 0.35, 12.2, '#cf9c63');
    }
    for (let i = 0; i < 12; i++) {
      const a = findSpot(0.05 + i * 0.05, i % 2 ? 1 : -1, wall + 24 + (i % 2) * 6);
      if (!a) continue;
      const s = 1.7 + (i % 3) * 0.4;
      const [wx, , wz] = P(a, 0, 0, 0);
      a.ch.matte.addBox(wx, a.y + 1.6 * s, wz, 0.34 * s, 3.2 * s, 0.34 * s, '#5e4630');
      a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 6.6 * s, wz, i, 0, 0, 1.0 * s, 8.2 * s, 1.0 * s), i % 2 ? '#28573a' : '#2f6340');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.04 + i * 0.04, 1, wall + 13);
      if (f) flag(f, 0, 0, 13, ['#1f8a4c', '#f4f6f8', '#d3262f']);
    }
    return;
  }

  if (mark === 'nurburgring') {
    // Eifel: a hilltop castle keep, turrets, flags and dense dark pines.
    const c = findSpot(0.18, 1, wall + 44);
    if (c) {
      const g = c.ch.gloss;
      ball(c, c.ch.matte, 0, 0, 0, 30, '#3a5638', 0.3);
      const base = 30 * 0.3 * 0.5;
      box(c, g, 0, base + 7, 0, 14, 14, 12, '#8a8478');
      for (let k = 0; k < 5; k++) box(c, g, -5.4 + k * 2.7, base + 14.7, -5.6, 1.6, 1.4, 1.0, '#8a8478');
      for (const sx of [-1, 1]) {
        box(c, g, sx * 8, base + 10, 5, 4.4, 20, 4.4, '#969083');
        box(c, g, sx * 8, base + 20.8, 5, 5.4, 1.6, 5.4, '#7c766b');
        for (let k = 0; k < 3; k++) box(c, g, sx * 8 - 2 + k * 2, base + 22.2, 5, 1.0, 1.2, 5.0, '#8a8478');
        cone(c, g, sx * 8, base + 24.6, 5, 2.8, 5.2, '#3f4a55');
        box(c, g, sx * 8, base + 28.4, 5, 0.4, 3.0, 0.4, '#cfd5dd');
      }
      box(c, g, 0, base + 15.6, -6.2, 3.2, 4.2, 0.4, '#2f3a46');
      box(c, c.ch.lights, 0, base + 18.4, -6.5, 1.4, 1.8, 0.1, '#ffd27a');
      flag(c, -5.5, -6.5, base + 20, ['#d3262f']);
    }
    for (let i = 0; i < 9; i++) {
      const a = findSpot(0.04 + i * 0.1, i % 2 ? 1 : -1, wall + 34 + (i % 3) * 12);
      if (!a) continue;
      for (let k = 0; k < 3; k++) {
        const s = 1.5 + (k % 2) * 0.6;
        const [wx, , wz] = P(a, -4 + k * 4, 0, (k % 2) * 4 - 2);
        a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 6.5 * s, wz, k, 0, 0, 2.0 * s, 6.5 * s, 2.0 * s), '#1d452c');
        a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 11 * s, wz, k + 1, 0, 0, 1.3 * s, 4.5 * s, 1.3 * s), '#245236');
      }
    }
    return;
  }

  if (mark === 'hockenheim' || mark === 'reims' || mark === 'watkins' || mark === 'portimao' || mark === 'kyalami' || mark === 'argentina') {
    // Countryside towns: gabled houses, church/steeple, flags and trees.
    const pal = ['#efe6d2', '#e8d9bd', '#f2e9da', '#dcc9a8', '#e6dcc8'];
    const roofs = ['#a94a36', '#8a4b38', '#7d4638', '#b4553f'];
    let accent = ['#1f3fd6', '#f4f6f8', '#e3263b'];
    if (mark === 'reims') accent = ['#1f3fd6', '#f4f6f8', '#e3263b'];
    else if (mark === 'watkins') accent = ['#d3262f', '#f4f6f8', '#21386e'];
    else if (mark === 'portimao') accent = ['#1f8a4c', '#d3262f'];
    else if (mark === 'argentina') accent = ['#74acdf', '#f4f6f8', '#74acdf'];
    else if (mark === 'kyalami') accent = ['#1f8a4c', '#ffd400', '#d3262f'];
    const sideLand = streetWater ? 1 : 1;
    for (let i = 0; i < 9; i++) {
      const a = findSpot(0.06 + i * 0.07, sideLand, wall + 34 + (i % 3) * 10);
      if (!a) continue;
      const g = a.ch.gloss;
      const w = 8 + (i % 2) * 2.4;
      const h = 5.2 + (i % 3) * 1.8;
      box(a, g, 0, h / 2, 0, w, h, 7.5, pal[i % pal.length]);
      gableRoof(a, g, 0, h, 0, w + 1.2, 8.4, roofs[i % roofs.length], 0.55);
      for (let k = 0; k < 3; k++) {
        const lx = -w / 2 + 1.7 + k * (w - 3.4) / 2;
        box(a, g, lx, h * 0.52, -3.8, 1.4, 2.2, 0.2, night ? '#ffcf7a' : '#39485a');
        if (night) box(a, a.ch.lights, lx, h * 0.52, -3.93, 1.1, 1.8, 0.1, '#ffd98a');
      }
      if (i % 3 === 0) {
        box(a, g, 0, h * 0.22, -3.82, 1.8, 2.6, 0.22, '#5a3f2a');
        box(a, g, w * 0.25, h + 3.4, 0, 1.0, 4.4, 1.0, '#8a8478');
      }
    }
    // church / town landmark with steeple
    const c = findSpot(0.26, -1, wall + 32);
    if (c) {
      const g = c.ch.gloss;
      box(c, g, 0, 4.2, 0, 12, 8.4, 16, '#e4d6bd');
      gableRoof(c, g, 0, 8.4, 0, 13.2, 17, '#7d4638', 0.6);
      box(c, g, 0, 11.0, 5.0, 3.4, 13, 3.4, '#e4d6bd');
      cone(c, g, 0, 20.4, 5.0, 2.3, 6.0, '#4a5560');
      box(c, g, 0, 19.6, 5.0, 0.5, 2.6, 0.5, '#d9b44a');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.04 + i * 0.04, -1, wall + 14);
      if (f) flag(f, 0, 0, 13, accent);
    }
    if (mark === 'watkins') {
      const st = findSpot(0.05, 1, wall + 15);
      if (st) {
        const g = st.ch.gloss;
        box(st, g, 0, 6.5, 0, 0.14, 13, 0.14, '#e2e7ee');
        for (let k = 0; k < 5; k++) box(st, g, 1.5, 11.9 - k * 0.58, 0, 2.8, 0.44, 0.08, k % 2 ? '#f4f6f8' : '#d3262f');
        box(st, g, 1.5, 12.0, 0.04, 1.4, 1.4, 0.06, '#21386e');
      }
    }
    return;
  }

  if (mark === 'hungaroring') {
    // Budapest-inspired domed parliament silhouette, plain village houses.
    const p = findSpot(0.16, -1, wall + 46);
    if (p) {
      const g = p.ch.gloss;
      const cream = '#e3d4b4';
      box(p, g, 0, 5.4, 0, 32, 10.8, 12, cream);
      gableRoof(p, g, 0, 10.8, 0, 34, 13.5, '#7d5a4a', 0.5);
      for (const sx of [-1, 1]) {
        box(p, g, sx * 7.5, 8.4, 0, 6.0, 16.8, 6.6, cream);
        ball(p, g, sx * 7.5, 18.2, 0, 3.2, '#5d8a86', 1.15);
        cone(p, g, sx * 7.5, 21.8, 0, 0.7, 3.6, '#3f5f5c');
      }
      box(p, g, 0, 10.4, 0, 12, 10.4, 10, cream);
      ball(p, g, 0, 17.4, 0, 5.6, '#5d8a86', 1.12);
      cone(p, g, 0, 24.4, 0, 0.8, 5.0, '#3f5f5c');
      for (let k = 0; k < 8; k++) {
        box(p, g, -13 + k * 3.7, 4.6, -6.075, 1.6, 4.4, 0.2, night ? '#ffcf7a' : '#44566b');
        if (night) box(p, p.ch.lights, -13 + k * 3.7, 4.6, -6.2, 1.3, 4.0, 0.1, '#ffd98a');
      }
    }
    const pal = ['#efe6d2', '#f2e9da', '#e6dcc8'];
    for (let i = 0; i < 6; i++) {
      const a = findSpot(0.06 + i * 0.08, i % 2 ? 1 : -1, wall + 28 + (i % 2) * 8);
      if (!a) continue;
      const g = a.ch.gloss;
      const w = 9 + (i % 2) * 2;
      const h = 4.8 + (i % 3) * 1.5;
      box(a, g, 0, h / 2, 0, w, h, 8, pal[i % 3]);
      gableRoof(a, g, 0, h, 0, w + 1.2, 9, '#a94a36', 0.58);
      for (let k = 0; k < 3; k++) box(a, g, -w / 2 + 1.7 + k * (w - 3.4) / 2, h * 0.52, -4.05, 1.4, 2.2, 0.2, night ? '#ffcf7a' : '#39485a');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.04 + i * 0.04, 1, wall + 13);
      if (f) flag(f, 0, 0, 13, ['#c8102e', '#f4f6f8', '#2b8a5a']);
    }
    return;
  }

  if (mark === 'sepang' || mark === 'madring' || mark === 'istanbul') {
    // Modern skyline clusters with distinctive twin towers / mosque / domes.
    const pal = ['#8f9aac', '#a3adbc', '#7d88a0', '#b6bfcc', '#76839a'];
    for (let i = 0; i < 7; i++) {
      const a = findSpot(0.06 + i * 0.07, i % 2 ? 1 : -1, wall + 46 + (i % 3) * 14);
      if (!a) continue;
      tower(a, (i % 3 - 1) * 11, (i % 2) * 12, 10 + (i % 2) * 3, 10 + (i % 3) * 2, 34 + ((i * 19) % 42), pal[i % 5], {
        win: '#ffe0a0',
        glass: '#3a4f6a',
        spire: i % 3 === 0,
      });
    }
    if (mark === 'sepang') {
      const t = findSpot(0.2, -1, wall + 44);
      if (t) {
        const g = t.ch.gloss;
        for (const sx of [-1, 1]) {
          box(t, g, sx * 6, 28, 0, 10, 56, 10, '#b9c2ce');
          for (let f = 0; f < 8; f++) box(t, g, sx * 6, 5 + f * 6.5, -5.06, 8.6, 0.5, 0.2, '#8d98a8');
          box(t, g, sx * 6, 57.2, 0, 6.0, 2.4, 6.0, '#cfd6df');
          box(t, t.ch.lights, sx * 6, 59.0, 0, 0.4, 4.4, 0.4, '#ff3b4a');
        }
        box(t, g, 0, 26, 0, 15, 1.5, 4.6, '#aeb8c5');
      }
      for (let i = 0; i < 5; i++) {
        const a = findSpot(0.05 + i * 0.06, 1, wall + 27 + (i % 2) * 5);
        if (!a) continue;
        const g = a.ch.gloss;
        box(a, g, 0, 2.4, 0, 10, 4.8, 9, '#efe3c8');
        for (let k = 0; k < 3; k++) box(a, g, 0, 5.1 + k * 1.1, 0, 11.6 - k * 2.2, 0.5, 10.4 - k * 2.2, k % 2 ? '#b4553f' : '#d3262f');
        box(a, g, 0, 8.8, 0, 2.4, 2.0, 2.4, '#e0b64a');
      }
    } else if (mark === 'istanbul') {
      const m = findSpot(0.22, 1, wall + 34);
      if (m) {
        const g = m.ch.gloss;
        const stone = '#d9d0bf';
        box(m, g, 0, 4.4, 0, 26, 8.8, 16, stone);
        ball(m, g, 0, 9.6, 0, 8.4, '#7c8b98', 0.78);
        ball(m, g, 0, 8.8, 0, 7.6, '#a9b8c4', 0.76);
        box(m, g, 0, 17.2, 0, 0.5, 3.6, 0.5, '#d9b44a');
        for (const sx of [-1, 1]) {
          for (const sz of [-1, 1]) {
            box(m, g, sx * 15.5, 11.5, sz * 9.5, 2.0, 23, 2.0, stone);
            cone(m, g, sx * 15.5, 25.2, sz * 9.5, 1.7, 5.0, '#6f7f8e');
          }
        }
        for (let k = 0; k < 5; k++) {
          const ang = Math.PI * 0.15 + (k / 4) * Math.PI * 0.7;
          box(m, g, 0, 14.6, -Math.sin(ang) * 9, 0.4, 9, 0.4, stone);
        }
      }
    } else {
      for (let i = 0; i < 4; i++) {
        const a = findSpot(0.1 + i * 0.06, 1, wall + 44 + (i % 2) * 10);
        if (!a) continue;
        tower(a, 0, 0, 12 + i, 11, 64 + i * 9, i % 2 ? '#c9b28c' : '#9aa6b6', { win: '#ffe0a0', glass: '#3b4d63', crownLights: true });
      }
    }
    return;
  }

  if (mark === 'jacarepagua') {
    // Rio de Janeiro: steep granite peaks, bay sailboats, palms, skyline.
    for (let i = 0; i < 3; i++) {
      const a = findSpot(0.12 + i * 0.22, i % 2 ? 1 : -1, wall + 90 + (i % 2) * 24);
      if (!a) continue;
      const [wx, , wz] = P(a, 0, 0, 0);
      const h = 70 + (i % 2) * 34;
      a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + h / 2, wz, i, 0, 0.08, 24 + (i % 2) * 6, h, 22 + (i % 2) * 6), i % 2 ? '#5f7268' : '#6b7d72');
      a.ch.matte.addGeometry(ICO, composeMatrix(wx - 6, a.y + h * 0.7, wz + 2, i, 0, 0, 15, 16, 15), '#63766c');
    }
    const pal = ['#8f9aac', '#a3adbc', '#7d88a0', '#b6bfcc'];
    for (let i = 0; i < 6; i++) {
      const a = findSpot(0.06 + i * 0.06, 1, wall + 52 + (i % 3) * 12);
      if (!a) continue;
      tower(a, (i % 3 - 1) * 10, 0, 10 + (i % 2) * 3, 10, 30 + ((i * 21) % 40), pal[i % 4], { win: '#ffe0a0', glass: '#3a4f6a', spire: i % 3 === 0 });
    }
    for (let i = 0; i < 3; i++) placeBoat(0.05 + i * 0.08, -1, 10 + i, '#f5f7f9', ['#1f8a4c', '#ffd400', '#1f5fa8'][i], true);
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.04 + i * 0.04, 1, wall + 13);
      if (f) flag(f, 0, 0, 13, ['#1f8a4c', '#ffd400', '#1f4fa8']);
    }
    return;
  }

  if (mark === 'estoril' || mark === 'ricard') {
    // Atlantic / Riviera: casino-villa, sailboats, pines and flags.
    const accent = mark === 'estoril' ? ['#1f8a4c', '#d3262f'] : ['#1f3fd6', '#f4f6f8', '#e3263b'];
    for (let i = 0; i < 3; i++) placeBoat(0.05 + i * 0.09, -1, 9 + i * 2, '#f5f7f9', ['#1f5fa8', '#b3202c', '#c9a14a'][i], i % 2 === 0);
    const v = findSpot(0.16, 1, wall + 32);
    if (v) {
      const g = v.ch.gloss;
      box(v, g, 0, 6.4, 0, 22, 12.8, 12, '#f1e4cc');
      box(v, g, 0, 13.2, 0, 23, 0.8, 13, '#d9c6a4');
      gableRoof(v, g, 0, 13.6, 0, 24, 14, '#b4553f', 0.42);
      for (const sx of [-1, 1]) {
        box(v, g, sx * 8.4, 15.4, 0, 4.2, 3.8, 4.2, '#f1e4cc');
        ball(v, g, sx * 8.4, 17.8, 0, 2.7, '#3f8f7c', 0.95);
      }
      for (let k = 0; k < 6; k++) {
        box(v, g, -9 + k * 3.6, 6.8, -6.1, 2.0, 5.0, 0.2, night ? '#ffcf7a' : '#3f4c5e');
        if (night) box(v, v.ch.lights, -9 + k * 3.6, 6.8, -6.25, 1.7, 4.4, 0.1, '#ffd98a');
      }
      for (let k = 0; k < 4; k++) cyl(v, g, -6 + k * 4, 4.0, -7.1, 0.36, 8.0, '#fbf4e4');
    }
    for (let i = 0; i < 7; i++) {
      const a = findSpot(0.05 + i * 0.08, i % 2 ? 1 : -1, wall + 24 + (i % 3) * 8);
      if (!a) continue;
      const s = 1.6 + (i % 3) * 0.5;
      const [wx, , wz] = P(a, 0, 0, 0);
      a.ch.matte.addBox(wx, a.y + 1.8 * s, wz, 0.34 * s, 3.6 * s, 0.34 * s, '#5e4630');
      a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + 6.4 * s, wz, i, 0, 0, 1.1 * s, 6.2 * s, 1.1 * s), '#28573a');
    }
    for (let i = 0; i < 3; i++) {
      const f = findSpot(0.04 + i * 0.04, 1, wall + 13);
      if (f) flag(f, 0, 0, 13, accent);
    }
    return;
  }

  if (mark === 'sochi') {
    // Olympic park: snowy Caucasus peaks, domed arena, towers and palms.
    for (let i = 0; i < 3; i++) {
      const a = findSpot(0.14 + i * 0.26, i % 2 ? 1 : -1, wall + 125 + (i % 2) * 36);
      if (!a) continue;
      const [wx, , wz] = P(a, 0, 0, 0);
      const h = 110 + (i % 2) * 34;
      const r = 70 + (i % 2) * 14;
      a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + h / 2, wz, i, 0, 0, r, h, r), '#556b68');
      a.ch.matte.addGeometry(CONE, composeMatrix(wx, a.y + h * 0.82, wz, i + 0.3, 0, 0, r * 0.42, h * 0.36, r * 0.42), '#f0f4f7');
    }
    const s = findSpot(0.16, 1, wall + 42);
    if (s) {
      const g = s.ch.gloss;
      cyl(s, g, 0, 6, 0, 20, 12, '#e9edf1');
      ball(s, g, 0, 12.4, 0, 20, '#dfe5ec', 0.42);
      ball(s, g, 0, 13.0, 0, 13.5, '#b8c5d2', 0.42);
      if (night) {
        const [wx, wy, wz] = P(s, 0, 13.4, 0);
        s.ch.lights.addGeometry(TORUS, composeMatrix(wx, wy, wz, 0, 0, 0, 19, 19, 19), '#7fe9ff');
      }
      for (let k = 0; k < 8; k++) {
        const ang = (k / 8) * Math.PI * 2;
        box(s, g, Math.cos(ang) * 20, 3.2, Math.sin(ang) * 20, 3.4, 6.4, 3.4, '#c9d2dc', ang);
      }
    }
    const pal = ['#a9b3c2', '#8f9aac', '#bcc5d2'];
    for (let i = 0; i < 5; i++) {
      const a = findSpot(0.24 + i * 0.05, -1, wall + 42 + (i % 2) * 10);
      if (!a) continue;
      tower(a, 0, 0, 10 + (i % 2) * 3, 10, 40 + i * 7, pal[i % 3], { win: '#ffe0a0', glass: '#3a4f6a', spire: i % 2 === 0 });
    }
    for (let i = 0; i < 2; i++) placeBoat(0.08 + i * 0.12, -1, 11 + i * 3, '#f4f6f8', i ? '#1f5fa8' : '#b3202c', true);
    return;
  }

  if (mark === 'indy') {
    // Brickyard: low brick wall, pagoda-style control tower, big flags.
    const k = findSpot(0.05, 1, wall + 28);
    if (k) {
      const g = k.ch.gloss;
      box(k, g, 0, 8.4, 0, 6.4, 16.8, 6.4, '#e9e4d6');
      for (let f = 0; f < 4; f++) box(k, g, 0, 4.6 + f * 3.6, -3.3, 5.4, 1.9, 0.2, night ? '#ffcf7a' : '#2f4055');
      for (let s = 0; s < 4; s++) {
        const wdt = 11.5 - s * 2.0;
        box(k, g, 0, 17.6 + s * 2.1, 0, wdt, 0.5, wdt, s % 2 ? '#25806d' : '#f0ece0');
        box(k, g, 0, 18.7 + s * 2.1, 0, wdt + 1.8, 0.34, wdt + 1.8, '#b7b0a0');
      }
      cone(k, g, 0, 26.8, 0, 2.4, 3.4, '#25806d');
      box(k, g, 0, 28.8, 0, 0.3, 3.0, 0.3, '#d9b44a');
      if (night) for (let f = 0; f < 4; f++) box(k, k.ch.lights, 0, 4.6 + f * 3.6, -3.42, 4.8, 1.5, 0.1, '#ffe0a0');
    }
    for (let i = 0; i < 4; i++) {
      const f = findSpot(0.03 + i * 0.03, -1, wall + 13);
      if (!f) continue;
      const g = f.ch.gloss;
      box(f, g, 0, 7, 0, 0.14, 14, 0.14, '#e2e7ee');
      for (let k = 0; k < 6; k++) box(f, g, 1.55, 12.7 - k * 0.55, 0, 2.9, 0.45, 0.07, k % 2 ? '#f4f6f8' : '#d3262f');
      box(f, g, 1.46, 12.55, 0.04, 1.3, 1.5, 0.06, '#21386e');
    }
    return;
  }

  // Fallback skyline for any other marked venue: modern towers and flags.
  const pal = night ? ['#2b3650', '#3a4460', '#243048', '#39425c'] : ['#8f9aac', '#a3adbc', '#7d88a0', '#b6bfcc'];
  const neonCols = ['#2ce0d0', '#ff4fa3', '#ffd400', '#7f9dff'];
  for (let i = 0; i < 6; i++) {
    const a = findSpot(0.08 + i * 0.075, i % 2 ? 1 : -1, wall + 46 + (i % 3) * 12);
    if (!a) continue;
    const h = 30 + ((i * 19) % 40);
    tower(a, (i % 3 - 1) * 10, (i % 2) * 12, 10 + (i % 2) * 4, 10 + (i % 3) * 2, h, pal[i % pal.length], {
      win: neonCols[i % neonCols.length],
      glass: '#2f4360',
      neon: night && i % 2 === 0 ? neonCols[i % neonCols.length] : null,
      spire: i % 3 === 0,
    });
  }
  for (let i = 0; i < 3; i++) {
    const f = findSpot(0.04 + i * 0.04, -1, wall + 13);
    if (f) flag(f, 0, 0, 13, ['#2ce0d0', '#f4f6f8', '#ff4fa3']);
  }
}

function shade(hex, f) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(f);
  return `#${c.getHexString()}`;
}

