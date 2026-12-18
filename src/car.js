// Original Formula-style car model for Apex GP, built procedurally from
// simple primitives merged into a handful of vertex-coloured meshes.
//
// Local frame: origin on the ground under the centre of gravity, nose toward
// -Z, right side toward +X, wheels touching y = 0. Fully original shape and
// liveries; nothing is copied from any real team.

import * as THREE from 'three';
import { MeshBuilder, composeMatrix } from './meshBuilder.js';

export const CAR_DIMS = {
  wheelRadius: 0.36,
  frontZ: -1.9,
  rearZ: 1.62,
  frontX: 0.8,
  rearX: 0.76,
  frontWidth: 0.36,
  rearWidth: 0.42,
  length: 5.75,
  width: 2.02,
};

const DARK = '#0d0f13';
const CARBON = '#191c22';
const CARBON_LT = '#252a32';
const STEEL = '#9aa1ab';
const TYRE = '#0b0b0e';
const LIGHT_RED = '#ff2436';

const cylCache = new Map();
function cylinderGeo(r, h, seg = 24) {
  const key = `${r}|${h}|${seg}`;
  let g = cylCache.get(key);
  if (!g) {
    g = new THREE.CylinderGeometry(r, r, h, seg, 1, false);
    g.rotateZ(Math.PI / 2); // axis along X (wheel axle)
    cylCache.set(key, g);
  }
  return g;
}

function rod(b, a, c, th, hex) {
  const dx = c[0] - a[0];
  const dy = c[1] - a[1];
  const dz = c[2] - a[2];
  const len = Math.hypot(dx, dy, dz);
  const yaw = Math.atan2(dx, dz);
  const pitch = -Math.asin(Math.max(-1, Math.min(1, dy / len)));
  b.addBox((a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2, th, th, len, hex, yaw, pitch);
}

function addWheelDetails(b, r, width, accent) {
  // Aero cover ring, rim, spokes and hub cap (all in wheel-local space).
  b.addGeometry(cylinderGeo(r * 0.71, width + 0.014, 20), composeMatrix(0, 0, 0), accent);
  b.addGeometry(cylinderGeo(r * 0.55, width + 0.03, 20), composeMatrix(0, 0, 0), STEEL);
  for (let k = 0; k < 5; k++) {
    b.addBox(0, 0, 0, width + 0.042, r * 0.94, r * 0.11, DARK, 0, (k * Math.PI) / 5, 0);
  }
  b.addGeometry(cylinderGeo(r * 0.2, width + 0.055, 12), composeMatrix(0, 0, 0), accent);
}

function buildBody(spec, withDetails = true) {
  const c = spec.colors;
  const primary = c.primary;
  const secondary = c.secondary;
  const accent = c.accent;
  const halo = c.halo || DARK;
  const b = new MeshBuilder();

  // ---- floor, plank and diffuser -------------------------------------------
  b.addBox(0, 0.085, 0.0, 1.48, 0.055, 5.05, CARBON);
  b.addBox(0, 0.058, 0.0, 0.34, 0.02, 4.8, CARBON_LT);
  b.addTaperedBox(0, 0.2, 2.42, 0.78, 1.12, 0.1, 1.2, 0.38, CARBON);
  // floor edge fences
  for (const sx of [-1, 1]) {
    b.addBox(sx * 0.77, 0.14, 0.1, 0.05, 0.1, 3.0, CARBON_LT);
    b.addBox(sx * 0.86, 0.09, -0.2, 0.28, 0.025, 1.3, CARBON);
    b.addBox(sx * 0.9, 0.17, -0.2, 0.025, 0.12, 1.25, CARBON_LT);
  }

  // ---- nose cone (4 tapered sections, nose tip at z = -2.86) ----------------
  b.addTaperedBox(0, 0.225, -2.68, 0.36, 0.19, 0.1, 0.3, 0.15, primary, { topFront: 0.03, topRear: 0.02 });
  b.addTaperedBox(0, 0.28, -2.2, 0.62, 0.3, 0.15, 0.46, 0.23, primary, { topFront: 0.04, topRear: 0.03 });
  b.addTaperedBox(0, 0.35, -1.48, 0.8, 0.46, 0.24, 0.66, 0.36, primary, { topFront: 0.06, topRear: 0.05 });
  b.addTaperedBox(0, 0.42, -0.62, 0.92, 0.66, 0.38, 0.82, 0.48, primary, { topFront: 0.07, topRear: 0.06 });
  // nose accent flashes and vanity panel
  b.addBox(0, 0.302, -2.66, 0.07, 0.02, 0.3, accent, 0, -0.04);
  b.addBox(0, 0.392, -2.2, 0.1, 0.02, 0.56, accent, 0, -0.05);
  b.addBox(0, 0.492, -1.46, 0.12, 0.02, 0.76, accent, 0, -0.06);
  b.addBox(0, 0.25, -2.86, 0.16, 0.07, 0.04, secondary);

  // ---- cockpit, driver, halo ------------------------------------------------
  b.addBox(0, 0.655, -0.34, 0.5, 0.055, 0.58, DARK);
  b.addGeometry(new THREE.SphereGeometry(0.158, 14, 10), composeMatrix(0, 0.7, -0.3), c.helmet);
  b.addBox(0, 0.715, -0.452, 0.2, 0.058, 0.045, '#07090d'); // visor
  b.addBox(0, 0.852, -0.3, 0.06, 0.03, 0.26, c.helmetStripe);
  b.addBox(0, 0.7, -0.33, 0.325, 0.04, 0.06, c.helmetStripe);
  // halo
  b.addBox(0, 0.74, -0.6, 0.075, 0.24, 0.08, halo);
  b.addBox(0, 0.862, -0.52, 0.64, 0.06, 0.08, halo);
  for (const sx of [-1, 1]) {
    b.addBox(sx * 0.33, 0.845, -0.15, 0.07, 0.06, 0.76, halo, 0, 0, sx * 0.12);
    b.addBox(sx * 0.4, 0.64, -0.02, 0.05, 0.34, 0.09, halo);
  }
  b.addBox(0, 0.842, 0.215, 0.68, 0.065, 0.085, halo);
  // cockpit padded headrest
  for (const sx of [-1, 1]) {
    b.addBox(sx * 0.3, 0.69, -0.28, 0.1, 0.14, 0.42, secondary);
  }

  // ---- sidepods -------------------------------------------------------------
  for (const sx of [-1, 1]) {
    b.addTaperedBox(sx * 0.56, 0.38, 0.3, 1.32, 0.34, 0.34, 0.46, 0.46, primary, { topFront: 0.02, topRear: 0.03 });
    b.addBox(sx * 0.56, 0.4, -0.365, 0.27, 0.25, 0.05, DARK); // radiator inlet
    b.addBox(sx * 0.56, 0.405, -0.375, 0.2, 0.035, 0.05, accent);
    b.addBox(sx * 0.6, 0.632, 0.2, 0.24, 0.025, 0.86, accent);
    b.addBox(sx * 0.78, 0.22, 0.2, 0.08, 0.2, 1.3, secondary); // sidepod undercut
    b.addTaperedBox(sx * 0.44, 0.33, 1.42, 0.86, 0.46, 0.44, 0.2, 0.22, primary);
    // bargeboard
    b.addTaperedBox(sx * 0.76, 0.27, -0.58, 0.5, 0.03, 0.24, 0.03, 0.1, CARBON_LT);
    // mirror on stalk
    if (withDetails) {
      b.addBox(sx * 0.66, 0.71, -0.43, 0.17, 0.075, 0.1, accent);
      b.addBox(sx * 0.56, 0.66, -0.42, 0.12, 0.035, 0.035, DARK);
    }
  }

  // ---- engine cover, airbox, shark fin --------------------------------------
  b.addTaperedBox(0, 0.53, 1.02, 1.56, 0.56, 0.46, 0.26, 0.3, primary, { topFront: 0.04, topRear: 0.02 });
  b.addTaperedBox(0, 0.86, 0.18, 0.62, 0.34, 0.24, 0.26, 0.16, primary);
  b.addBox(0, 0.885, -0.135, 0.22, 0.13, 0.05, DARK); // airbox intake
  b.addBox(0, 0.62, 0.9, 0.06, 0.24, 0.9, accent);
  b.addTaperedBox(0, 0.86, 1.34, 1.12, 0.035, 0.36, 0.035, 0.12, secondary);
  b.addBox(0, 1.045, 1.34, 0.04, 0.035, 1.08, accent);
  // exhaust and rear crash structure
  b.addGeometry(cylinderGeo(0.075, 0.34, 12), composeMatrix(0, 0.5, 1.98, 0, Math.PI / 2.2, 0), '#b9bec6');
  b.addGeometry(cylinderGeo(0.05, 0.36, 10), composeMatrix(0, 0.5, 1.98, 0, Math.PI / 2.2, 0), '#1a1c20');
  b.addTaperedBox(0, 0.36, 2.3, 0.86, 0.3, 0.2, 0.16, 0.12, CARBON);

  // ---- front wing -----------------------------------------------------------
  b.addBox(0, 0.075, -2.86, 1.94, 0.032, 0.34, CARBON);
  b.addBox(0, 0.115, -2.7, 1.9, 0.03, 0.3, primary, 0, -0.25);
  b.addBox(0, 0.178, -2.58, 1.62, 0.028, 0.2, accent, 0, -0.35);
  for (const sx of [-1, 1]) {
    b.addTaperedBox(sx * 0.97, 0.2, -2.75, 0.52, 0.035, 0.26, 0.035, 0.18, primary);
    b.addBox(sx * 0.992, 0.2, -2.78, 0.012, 0.13, 0.3, accent);
    b.addBox(sx * 0.14, 0.17, -2.7, 0.05, 0.17, 0.34, CARBON, 0.18 * sx);
    b.addBox(sx * 0.55, 0.075, -2.86, 0.03, 0.03, 0.34, accent);
  }

  // ---- rear wing (main plane, beam wing, pylons, endplates) ------------------
  for (const sx of [-1, 1]) {
    b.addTaperedBox(sx * 0.52, 0.86, 2.66, 0.44, 0.045, 0.44, 0.045, 0.36, primary);
    b.addBox(sx * 0.547, 0.86, 2.66, 0.014, 0.14, 0.36, accent);
    b.addBox(sx * 0.547, 0.7, 2.66, 0.014, 0.05, 0.2, secondary);
  }
  b.addBox(0, 0.77, 2.64, 1.0, 0.045, 0.4, CARBON, 0, -0.22);
  b.addBox(0, 0.57, 2.7, 0.98, 0.035, 0.24, CARBON, 0, -0.18);
  b.addBox(0, 0.62, 2.58, 0.09, 0.36, 0.18, CARBON);

  // ---- suspension wishbones ------------------------------------------------
  if (withDetails) {
    for (const sx of [-1, 1]) {
      const hubF = [sx * 0.74, 0.25, CAR_DIMS.frontZ];
      rod(b, [sx * 0.3, 0.24, -1.68], hubF, 0.032, CARBON_LT);
      rod(b, [sx * 0.3, 0.24, -2.06], hubF, 0.032, CARBON_LT);
      rod(b, [sx * 0.34, 0.43, -1.76], [sx * 0.74, 0.44, CAR_DIMS.frontZ], 0.03, CARBON_LT);
      rod(b, [sx * 0.34, 0.38, -2.06], [sx * 0.76, 0.4, CAR_DIMS.frontZ], 0.028, CARBON_LT);
      rod(b, [sx * 0.34, 0.48, -1.8], [sx * 0.66, 0.27, CAR_DIMS.frontZ], 0.028, CARBON_LT);
      const hubR = [sx * 0.69, 0.27, CAR_DIMS.rearZ];
      rod(b, [sx * 0.3, 0.26, 1.32], hubR, 0.034, CARBON_LT);
      rod(b, [sx * 0.3, 0.26, 1.92], hubR, 0.034, CARBON_LT);
      rod(b, [sx * 0.32, 0.46, 1.42], [sx * 0.69, 0.46, CAR_DIMS.rearZ], 0.03, CARBON_LT);
      rod(b, [sx * 0.32, 0.4, 1.92], [sx * 0.71, 0.42, CAR_DIMS.rearZ], 0.028, CARBON_LT);
    }
    // rear driveshafts
    for (const sx of [-1, 1]) rod(b, [sx * 0.2, 0.36, CAR_DIMS.rearZ], [sx * 0.64, 0.36, CAR_DIMS.rearZ], 0.045, '#3a3e46');
  }
  return b;
}

function buildDRSFlap(spec) {
  const b = new MeshBuilder();
  const c = spec.colors;
  // Pivot at the leading edge; the flap extends toward +Z (rear of car).
  b.addBox(0, 0, 0.16, 0.95, 0.042, 0.3, c.primary, 0, -0.05);
  b.addBox(0, 0.005, 0.31, 0.95, 0.03, 0.035, c.accent);
  for (const sx of [-1, 1]) b.addBox(sx * 0.46, 0, 0.16, 0.03, 0.05, 0.3, c.secondary);
  return b;
}

function makeWheel(r, width, accent, mats) {
  const group = new THREE.Group();
  const tyre = new THREE.Mesh(cylinderGeo(r, width, 26), mats.tyre);
  tyre.castShadow = true;
  group.add(tyre);
  const b = new MeshBuilder();
  addWheelDetails(b, r, width, accent);
  const detail = new THREE.Mesh(b.build(), mats.detail);
  detail.castShadow = true;
  group.add(detail);
  return group;
}

/**
 * Build an original F1-style car for a car spec from config/cars.json.
 * Returns a controller object with the THREE.Group plus animation helpers.
 */
export function createF1Car(spec, { shadows = true, details = true } = {}) {
  const c = spec.colors;
  const group = new THREE.Group();
  group.name = `car-${spec.id}`;

  const mats = {
    body: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.38, metalness: 0.32, flatShading: true }),
    detail: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.34, metalness: 0.55, flatShading: true }),
    tyre: new THREE.MeshStandardMaterial({ color: TYRE, roughness: 0.94, metalness: 0.02 }),
    light: new THREE.MeshBasicMaterial({ color: LIGHT_RED }),
  };

  const bodyGeo = buildBody(spec, details).build();
  const body = new THREE.Mesh(bodyGeo, mats.body);
  body.castShadow = shadows;
  group.add(body);

  // Rear rain light (always bright, blinks when harvesting ERS in real life).
  const light = new THREE.Mesh(new THREE.BoxGeometry(0.085, 0.11, 0.035), mats.light);
  light.position.set(0, 0.36, 2.745);
  group.add(light);

  // DRS flap on its own pivot.
  const drsFlap = new THREE.Mesh(buildDRSFlap(spec).build(), mats.body);
  drsFlap.position.set(0, 0.93, 2.53);
  drsFlap.rotation.x = -0.1;
  drsFlap.castShadow = shadows;
  group.add(drsFlap);

  // Wheels: front pair inside steering pivots, rear pair straight on the axle.
  const makeSet = (r, width, x, z) => {
    const left = makeWheel(r, width, c.accent, mats);
    const right = makeWheel(r, width, c.accent, mats);
    left.position.set(x, r, z);
    right.position.set(-x, r, z);
    return [left, right];
  };
  const [frW, flW] = makeSet(CAR_DIMS.wheelRadius, CAR_DIMS.frontWidth, CAR_DIMS.frontX, CAR_DIMS.frontZ);
  const [rrW, rlW] = makeSet(CAR_DIMS.wheelRadius + 0.008, CAR_DIMS.rearWidth, CAR_DIMS.rearX, CAR_DIMS.rearZ);

  const flSteer = new THREE.Group();
  const frSteer = new THREE.Group();
  flSteer.position.copy(flW.position);
  frSteer.position.copy(frW.position);
  flW.position.set(0, 0, 0);
  frW.position.set(0, 0, 0);
  flSteer.add(flW);
  frSteer.add(frW);
  group.add(flSteer, frSteer, rlW, rrW);

  const state = { drs: 0, drsOpen: false, spin: 0, steer: 0, brake: 0 };
  const api = {
    group,
    spec,
    body,
    drsFlap,
    state,
    wheels: { fl: flW, fr: frW, rl: rlW, rr: rrW },
    steerGroups: { fl: flSteer, fr: frSteer },
    /** Instantly set DRS flap (0 closed .. 1 open). */
    setDRS(open) {
      state.drsOpen = !!open;
      state.drs = open ? 1 : 0;
      drsFlap.rotation.x = -0.1 - 0.82 * state.drs;
    },
    setSteer(angle) {
      state.steer = angle;
      flSteer.rotation.y = -angle;
      frSteer.rotation.y = -angle;
    },
    /** Per-frame animation: wheel spin, steering, DRS flap easing, rain light. */
    update(dt, { speed = 0, steerAngle = 0, drs = false, brake = 0, reversing = false } = {}) {
      state.spin += (reversing ? -1 : 1) * (speed * dt) / CAR_DIMS.wheelRadius;
      const spin = -state.spin;
      flW.rotation.x = spin;
      frW.rotation.x = spin;
      rlW.rotation.x = spin;
      rrW.rotation.x = spin;
      api.setSteer(steerAngle);
      const target = drs ? 1 : 0;
      const prev = state.drs;
      state.drs += (target - state.drs) * Math.min(1, dt * 12);
      if (Math.abs(state.drs - target) < 0.01) state.drs = target;
      if (state.drs !== prev) drsFlap.rotation.x = -0.1 - 0.82 * state.drs;
      state.drsOpen = state.drs > 0.5;
      state.brake = brake;
      // Rain light: bright under braking / harvesting, dim otherwise.
      mats.light.color.setHex(brake > 0.1 ? 0xff3348 : state.drs > 0.5 ? 0xffb020 : 0x8c0f1a);
    },
    dispose() {
      const shared = new Set(cylCache.values());
      group.traverse((o) => {
        if (o.isMesh && o.geometry && !shared.has(o.geometry)) o.geometry.dispose();
      });
      for (const key of Object.keys(mats)) mats[key].dispose();
      if (group.parent) group.parent.remove(group);
    },
  };
  return api;
}

/** Static bounding info (used by tests and the garage UI). */
export function carBounds(model) {
  model.group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model.group);
  return {
    min: box.min.toArray(),
    max: box.max.toArray(),
    length: box.max.z - box.min.z,
    width: box.max.x - box.min.x,
    height: box.max.y - box.min.y,
  };
}
