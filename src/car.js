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
  // Sculpted cockpit rim + padded surround.
  b.addTaperedBox(0, 0.645, -0.34, 0.66, 0.48, 0.1, 0.6, 0.12, secondary);
  b.addBox(0, 0.655, -0.34, 0.44, 0.05, 0.54, DARK);
  b.addBox(0, 0.672, -0.36, 0.34, 0.035, 0.46, '#0a0c11');
  // Steering wheel glimpsed inside the cockpit.
  b.addBox(0, 0.71, -0.5, 0.2, 0.02, 0.1, CARBON_LT, 0, -0.45);
  b.addBox(0, 0.712, -0.5, 0.08, 0.024, 0.04, accent, 0, -0.45);
  // Driver helmet with smooth shell, aero stripe and dark visor band.
  const helmetGeo = new THREE.SphereGeometry(0.16, 18, 12);
  b.addGeometry(helmetGeo, composeMatrix(0, 0.715, -0.3, 0, 0, 0, 1, 1.02, 1.06), c.helmet);
  b.addGeometry(new THREE.SphereGeometry(0.165, 18, 8, 0, Math.PI * 2, 0, Math.PI * 0.34), composeMatrix(0, 0.716, -0.3, 0, 0, 0, 1, 1.03, 1.06), c.helmetStripe);
  b.addBox(0, 0.727, -0.463, 0.235, 0.062, 0.03, '#06080c');
  b.addBox(0, 0.727, -0.459, 0.215, 0.034, 0.028, '#27364f');
  b.addBox(0, 0.79, -0.2, 0.14, 0.035, 0.22, c.helmetStripe); // rear helmet fin
  b.addBox(0, 0.645, -0.34, 0.32, 0.05, 0.36, '#101218'); // HANS / collar
  // Halo: sculpted titanium hoop with rounded top bar, swept side arms and
  // the central front strut.
  b.addGeometry(cylinderGeo(0.045, 0.68, 10), composeMatrix(0, 0.868, -0.52, 0, 0, 0), halo);
  b.addBox(0, 0.765, -0.585, 0.085, 0.32, 0.09, halo, 0, -0.32);
  b.addBox(0, 0.875, -0.585, 0.15, 0.075, 0.12, halo);
  for (const sx of [-1, 1]) {
    rod(b, [sx * 0.33, 0.868, -0.52], [sx * 0.39, 0.845, -0.12], 0.062, halo);
    b.addBox(sx * 0.395, 0.835, -0.1, 0.075, 0.062, 0.72, halo, 0, 0, sx * 0.08);
    rod(b, [sx * 0.4, 0.82, -0.05], [sx * 0.43, 0.66, 0.02], 0.055, halo);
    b.addBox(sx * 0.43, 0.63, 0.03, 0.085, 0.16, 0.13, halo, 0, 0, sx * 0.1);
  }
  b.addBox(0, 0.84, 0.27, 0.78, 0.07, 0.09, halo);
  // cockpit padded headrest
  for (const sx of [-1, 1]) {
    b.addBox(sx * 0.3, 0.69, -0.28, 0.11, 0.15, 0.44, secondary);
    b.addBox(sx * 0.3, 0.7, -0.08, 0.12, 0.12, 0.08, '#111419');
  }

  // ---- sidepods -------------------------------------------------------------
  for (const sx of [-1, 1]) {
    // Multi-section sculpted sidepod: inlet lip, undercut, coke-bottle waist.
    b.addTaperedBox(sx * 0.56, 0.39, 0.3, 1.34, 0.36, 0.36, 0.5, 0.46, primary, { topFront: 0.02, topRear: 0.05 });
    b.addTaperedBox(sx * 0.6, 0.48, 0.14, 0.94, 0.4, 0.3, 0.44, 0.26, primary, { topFront: 0.045, topRear: 0.03 });
    b.addBox(sx * 0.56, 0.41, -0.37, 0.3, 0.27, 0.055, DARK); // radiator inlet
    b.addBox(sx * 0.56, 0.545, -0.375, 0.33, 0.03, 0.06, primary);
    b.addBox(sx * 0.56, 0.41, -0.382, 0.22, 0.04, 0.055, accent);
    b.addBox(sx * 0.56, 0.275, -0.375, 0.24, 0.035, 0.055, CARBON_LT);
    // top accent blade running along the sidepod shoulder
    b.addBox(sx * 0.63, 0.648, 0.2, 0.2, 0.022, 0.92, accent, 0, 0, sx * -0.08);
    // cooling louvres near the rear of the sidepod
    for (let l = 0; l < 5; l++) {
      b.addBox(sx * 0.59, 0.66, 0.42 + l * 0.09, 0.26, 0.02, 0.045, DARK, 0, 0.06);
    }
    b.addBox(sx * 0.8, 0.235, 0.22, 0.08, 0.22, 1.3, secondary); // sidepod undercut
    b.addBox(sx * 0.845, 0.13, 0.1, 0.05, 0.06, 1.0, CARBON_LT); // floor edge wing
    b.addTaperedBox(sx * 0.44, 0.33, 1.42, 0.88, 0.46, 0.45, 0.2, 0.22, primary, { topFront: 0.02, topRear: 0.02 });
    // bargeboard stack
    b.addTaperedBox(sx * 0.76, 0.27, -0.58, 0.5, 0.03, 0.24, 0.03, 0.1, CARBON_LT);
    b.addTaperedBox(sx * 0.79, 0.3, -0.48, 0.28, 0.03, 0.16, 0.03, 0.08, accent);
    // mirror on stalk
    if (withDetails) {
      b.addTaperedBox(sx * 0.66, 0.715, -0.43, 0.2, 0.19, 0.085, 0.16, 0.075, accent, { topRear: 0.01 });
      b.addBox(sx * 0.63, 0.712, -0.532, 0.15, 0.05, 0.015, '#22314a'); // mirror glass
      b.addBox(sx * 0.56, 0.66, -0.42, 0.12, 0.035, 0.035, DARK);
      // brake duct intakes beside the front wheels
      b.addTaperedBox(sx * 0.78, 0.34, -1.86, 0.3, 0.1, 0.16, 0.16, 0.2, CARBON_LT);
      b.addBox(sx * 0.84, 0.34, -1.72, 0.04, 0.12, 0.18, accent);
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
    b.addTaperedBox(sx * 0.52, 0.86, 2.66, 0.5, 0.05, 0.46, 0.045, 0.34, primary, { topFront: 0.06, topRear: 0.02 });
    b.addBox(sx * 0.553, 0.88, 2.66, 0.014, 0.13, 0.34, accent);
    b.addBox(sx * 0.553, 0.7, 2.66, 0.014, 0.05, 0.2, secondary);
    for (let l = 0; l < 3; l++) b.addBox(sx * 0.548, 0.79 - l * 0.06, 2.46, 0.012, 0.035, 0.16, CARBON_LT);
  }
  b.addBox(0, 0.77, 2.64, 1.0, 0.045, 0.4, CARBON, 0, -0.22);
  b.addBox(0, 0.57, 2.7, 0.98, 0.035, 0.24, CARBON, 0, -0.18);
  b.addBox(0, 0.62, 2.58, 0.09, 0.36, 0.18, CARBON);
  b.addBox(0, 0.7, 2.6, 0.12, 0.16, 0.12, accent); // DRS actuator pod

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

function buildWheelGeometry(r, width, accent) {
  const b = new MeshBuilder();
  // Slick tyre body (smooth-shaded cylinder) + subtle shoulder bevel.
  b.addGeometry(cylinderGeo(r, width, 28), composeMatrix(0, 0, 0), TYRE);
  b.addGeometry(cylinderGeo(r * 0.965, width + 0.012, 28), composeMatrix(0, 0, 0), '#121216');
  // Coloured sidewall band, rim, spokes, hub and brake disc glow.
  b.addGeometry(cylinderGeo(r * 0.74, width + 0.02, 24), composeMatrix(0, 0, 0), '#181a1f');
  b.addGeometry(cylinderGeo(r * 0.69, width + 0.026, 24), composeMatrix(0, 0, 0), accent);
  b.addGeometry(cylinderGeo(r * 0.58, width + 0.034, 24), composeMatrix(0, 0, 0), CARBON_LT);
  b.addGeometry(cylinderGeo(r * 0.5, width + 0.04, 20), composeMatrix(0, 0, 0), STEEL);
  for (let k = 0; k < 10; k++) {
    b.addBox(0, 0, 0, width + 0.052, r * 0.9, r * 0.075, k % 2 ? CARBON : DARK, 0, (k * Math.PI) / 10, 0);
  }
  b.addGeometry(cylinderGeo(r * 0.22, width + 0.06, 14), composeMatrix(0, 0, 0), accent);
  b.addGeometry(cylinderGeo(r * 0.1, width + 0.07, 10), composeMatrix(0, 0, 0), '#0b0c10');
  return b.build();
}

/**
 * Build an original F1-style car for a car spec from config/cars.json.
 * Returns a controller object with the THREE.Group plus animation helpers.
 */
export function createF1Car(spec, { shadows = true, details = true } = {}) {
  const c = spec.colors;
  const group = new THREE.Group();
  group.name = `car-${spec.id}`;

  // Clear-coated paint over carbon: physical material gives the bodywork a
  // wet, reflective showroom finish without any extra passes.
  const mats = {
    body: new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.3,
      metalness: 0.42,
      clearcoat: 1.0,
      clearcoatRoughness: 0.08,
      reflectivity: 0.85,
      flatShading: false,
    }),
    detail: new THREE.MeshPhysicalMaterial({
      vertexColors: true,
      roughness: 0.46,
      metalness: 0.45,
      clearcoat: 0.35,
      clearcoatRoughness: 0.25,
      flatShading: false,
    }),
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

  // Wheels: one shared smooth geometry per axle (front/rear), four meshes.
  // Keeping each wheel as a single mesh with vertex colours saves ~80 draw
  // calls across a 20-car grid while still showing detailed rims and tyres.
  const wheelGeos = [];
  const makeSet = (r, width, x, z) => {
    const geo = buildWheelGeometry(r, width, c.accent);
    wheelGeos.push(geo);
    const left = new THREE.Mesh(geo, mats.detail);
    const right = new THREE.Mesh(geo, mats.detail);
    left.castShadow = shadows;
    right.castShadow = shadows;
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
      for (const g of wheelGeos) shared.add(g);
      group.traverse((o) => {
        if (o.isMesh && o.geometry && !shared.has(o.geometry)) o.geometry.dispose();
      });
      for (const g of wheelGeos) g.dispose();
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
