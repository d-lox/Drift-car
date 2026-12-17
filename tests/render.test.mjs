// Headless construction checks for the 3D car model and visual effects.
// Geometry/material setup does not need a WebGL context, so these tests catch
// broken meshes, non-finite vertices and VFX pool bugs without a browser.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { CarModel, WHEEL_RADIUS } from '../src/car.js';
import { VFX } from '../src/vfx.js';

function makeScene() {
  const scene = new THREE.Scene();
  return scene;
}

function collectMeshes(root) {
  const out = [];
  root.traverse((obj) => {
    if (obj.isMesh || obj.isPoints) out.push(obj);
  });
  return out;
}

function assertFiniteGeometry(geometry, label) {
  const pos = geometry.attributes.position;
  assert.ok(pos && pos.count > 0, `${label} has vertices`);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    assert.ok(Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z), `${label} vertex ${i} is finite`);
  }
  if (geometry.index) {
    const idx = geometry.index.array;
    for (let i = 0; i < idx.length; i++) {
      assert.ok(idx[i] >= 0 && idx[i] < pos.count, `${label} index in range`);
    }
  }
}

function makeTelemetry(overrides = {}) {
  return {
    x: 0,
    z: 0,
    yaw: 0,
    vx: 0,
    vz: 12,
    speed: 12,
    vLong: 12,
    vLat: 0,
    slipDeg: 0,
    handbrake: 0,
    lockedRear: false,
    m: 1320,
    fyTotal: 0,
    ax: 0,
    steer: 0,
    ...overrides,
  };
}

test('car model builds a complete, finite low-poly coupe', () => {
  const scene = makeScene();
  const car = new CarModel(scene);
  const meshes = collectMeshes(car.group);
  assert.equal(meshes.length, 7, 'body + headlights + taillights + 4 wheels');
  let triangles = 0;
  for (const mesh of meshes) {
    assertFiniteGeometry(mesh.geometry, 'car mesh');
    const pos = mesh.geometry.attributes.position;
    triangles += (mesh.geometry.index ? mesh.geometry.index.count : pos.count) / 3;
  }
  assert.ok(triangles > 400 && triangles < 6000, `sensible triangle budget (${triangles})`);
  assert.equal(car.frontPivots.length, 2);
  assert.equal(car.frontWheels.length, 2);
  assert.equal(car.rearWheels.length, 2);
  // Shadows on the big parts, wheels sit on the road surface.
  for (const w of [...car.frontWheels, ...car.rearWheels]) assert.equal(w.castShadow, true);
  for (const p of car.frontPivots) assert.ok(Math.abs(p.position.y - WHEEL_RADIUS) < 1e-9);
  // Body is vertex-coloured and double sided so cabin glass never disappears.
  assert.equal(car.bodyMaterial.vertexColors, true);
  assert.equal(car.bodyMaterial.side, THREE.DoubleSide);
  assert.ok(car.body.geometry.attributes.color, 'body has vertex colours');
});

test('car visual update follows physics, steers, spins and rolls without NaN', () => {
  const car = new CarModel(makeScene());
  const telemetry = makeTelemetry({ x: 12.5, z: -4, yaw: 0.6, vLong: 20, steer: 0.25, fyTotal: 9000, ax: 6, handbrake: 0 });
  let dt = 1 / 60;
  for (let i = 0; i < 30; i++) car.update(dt, telemetry, false);
  assert.ok(Math.abs(car.group.position.x - 12.5) < 1e-9);
  assert.ok(Math.abs(car.group.position.z + 4) < 1e-9);
  assert.ok(Math.abs(car.group.rotation.y - 0.6) < 1e-9);
  assert.ok(Math.abs(car.frontPivots[0].rotation.y - 0.25) < 1e-9);
  assert.ok(car.frontRoll > 0, 'front wheels spin forward');
  assert.ok(Math.abs(car.rearRoll - car.frontRoll) < 1e-9, 'free-rolling rears match fronts');
  assert.ok(Number.isFinite(car.roll) && Number.isFinite(car.pitch));
  assert.ok(car.roll > 0 && car.roll < 0.09, 'leans out of a right-hand corner');
  assert.ok(car.pitch > -0.05 && car.pitch < 0, 'nose lifts under acceleration');
  // Braking lights the tail lamps; handbrake locks the rear wheels.
  const rearBefore = car.rearRoll;
  const frontBefore = car.frontRoll;
  car.update(dt, { ...telemetry, handbrake: 1, vLong: 20 }, true);
  assert.notEqual(car.tailMaterial.color.getHex(), 0xe02626);
  const frontDelta = car.frontRoll - frontBefore;
  const rearDelta = car.rearRoll - rearBefore;
  assert.ok(frontDelta > 0.5, 'fronts keep rolling');
  assert.ok(rearDelta >= 0 && rearDelta < frontDelta * 0.1, 'locked rears barely rotate');
  // Snap teleports cleanly.
  car.snap(0, makeTelemetry({ x: 100, z: 200, yaw: -1 }));
  assert.equal(car.roll, 0);
  assert.equal(car.group.position.x, 100);
  assert.equal(car.group.position.z, 200);
});

test('VFX lays skid marks and smoke while drifting, then clears', () => {
  const scene = makeScene();
  const vfx = new VFX(scene);
  const fx = { skidding: true, intensity: 1.2, scraping: false, scrapeSide: 1 };

  // Drive forward while sliding for ~1 second at 60 fps.
  let telemetry = makeTelemetry({ x: 0, z: 0, vx: 2, vz: 18, speed: 18.1, vLong: 17, vLat: 4, slipDeg: 24 });
  for (let i = 0; i < 60; i++) {
    telemetry = { ...telemetry, x: telemetry.x + telemetry.vx / 60, z: telemetry.z + telemetry.vz / 60 };
    vfx.update(1 / 60, telemetry, fx);
  }
  assert.ok(vfx.skidFilled > 20, `skid quads laid down (${vfx.skidFilled})`);
  const p = vfx.skidPositions;
  for (let i = 0; i < vfx.skidFilled * 18; i++) {
    assert.ok(Number.isFinite(p[i]), 'skid vertex finite');
    if (i % 3 === 1) assert.ok(p[i] > 0 && p[i] < 0.1, 'skid sits just above the road');
  }
  const liveSmoke = Array.from(vfx.smoke.life).filter((v) => v > 0).length;
  assert.ok(liveSmoke > 10, `smoke particles alive (${liveSmoke})`);
  assert.ok(liveSmoke <= vfx.smoke.count, 'smoke pool never overflows');

  // Stopping the slide stops new marks and smoke emission.
  const filledBefore = vfx.skidFilled;
  for (let i = 0; i < 30; i++) vfx.update(1 / 60, telemetry, { skidding: false, intensity: 0 });
  assert.equal(vfx.skidFilled, filledBefore, 'no marks while gripping');
  const aliveAfter = Array.from(vfx.smoke.life).filter((v) => v > 0).length;
  assert.ok(aliveAfter < liveSmoke, 'existing smoke fades out');

  // Skid ring buffer wraps safely and never exceeds its bounds.
  for (let i = 0; i < 4000; i++) {
    telemetry = { ...telemetry, x: telemetry.x + 0.3, z: telemetry.z + 2.4 };
    vfx.update(1 / 60, telemetry, fx);
  }
  assert.equal(vfx.skidFilled, 1500, 'ring buffer capped');
  for (let i = 0; i < vfx.skidPositions.length; i++) assert.ok(Number.isFinite(vfx.skidPositions[i]));

  vfx.clear();
  assert.equal(vfx.skidFilled, 0);
  assert.equal(Array.from(vfx.smoke.life).filter((v) => v > 0).length, 0);
  assert.equal(Array.from(vfx.sparks.life).filter((v) => v > 0).length, 0);
  assert.equal(vfx.skidPrev[0], null);
});

test('VFX sparks, camera shake and kerb scraping are bounded', () => {
  const vfx = new VFX(makeScene());
  vfx.emitSparks(1, 0.4, 2, 10, 0, 24, 1.2);
  const alive = Array.from(vfx.sparks.life).filter((v) => v > 0).length;
  assert.equal(alive, 24);
  for (let i = 0; i < 120; i++) vfx.update(1 / 60, makeTelemetry(), { skidding: false, intensity: 0, scraping: true, scrapeSide: 1 });
  assert.equal(Array.from(vfx.sparks.life).filter((v) => v > 0).length, 0, 'sparks expire');

  vfx.addShake(0.8);
  vfx.update(1 / 60, makeTelemetry(), { skidding: false, intensity: 0 });
  assert.ok(vfx.shakeOffset.length() > 0, 'shake offsets the camera');
  assert.ok(vfx.shakeOffset.length() < 1, 'shake stays small');
  for (let i = 0; i < 120; i++) vfx.update(1 / 60, makeTelemetry(), { skidding: false, intensity: 0 });
  assert.equal(vfx.shake, 0, 'shake decays to zero');

  // Scrape smoke keeps emitting while grinding the wall at speed.
  for (let i = 0; i < 30; i++) {
    vfx.update(1 / 60, makeTelemetry({ x: 7.7, vx: 8 }), { skidding: false, intensity: 0, scraping: true, scrapeSide: 1 });
  }
  assert.ok(Array.from(vfx.smoke.life).filter((v) => v > 0).length > 0, 'kerb scrape dust');
});
