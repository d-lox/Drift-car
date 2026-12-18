// Headless construction + animation checks for the 3D assets: the original
// F1 car models, procedural TrackWorld circuits and the VFX particle pools.
// Geometry, materials and updates do not need a WebGL context.

import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';

import { createF1Car, CAR_DIMS, carBounds } from '../src/car.js';
import { CARS } from '../src/cars.js';
import { TrackWorld } from '../src/trackWorld.js';
import { VFX } from '../src/vfx.js';
import { circuitById, CIRCUITS } from '../src/track.js';
import { getTrack } from '../src/race.js';
import { WEATHERS } from '../src/weather.js';

function collect(root) {
  const meshes = [];
  let tris = 0;
  root.traverse((o) => {
    if (o.isMesh || o.isPoints || o.isLine) {
      meshes.push(o);
      if (o.isMesh) {
        const g = o.geometry;
        tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
      }
    }
  });
  return { meshes, tris };
}

function assertFiniteGeometry(geometry, label) {
  const pos = geometry.attributes.position;
  assert.ok(pos && pos.count > 0, `${label} has vertices`);
  for (let i = 0; i < pos.count; i++) {
    assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)), `${label} vertex ${i} finite`);
  }
  if (geometry.index) {
    const idx = geometry.index.array;
    for (let i = 0; i < idx.length; i++) assert.ok(idx[i] >= 0 && idx[i] < pos.count, `${label} index in range`);
  }
  const col = geometry.attributes.color;
  if (col) {
    for (let i = 0; i < col.count; i++) {
      assert.ok(Number.isFinite(col.getX(i)) && Number.isFinite(col.getY(i)) && Number.isFinite(col.getZ(i)), `${label} colour ${i} finite`);
    }
  }
}

test('car: every team car builds a finite, original F1-style model', () => {
  for (const spec of CARS) {
    const car = createF1Car(spec, { shadows: true, details: true });
    const { meshes, tris } = collect(car.group);
    assert.ok(meshes.length >= 5, `${spec.id} has enough parts (${meshes.length})`);
    assert.ok(tris > 500 && tris < 60000, `${spec.id} sensible triangle budget (${Math.round(tris)})`);
    for (const m of meshes) assertFiniteGeometry(m.geometry, `${spec.id} mesh`);
    const b = carBounds(car);
    assert.ok(b.length > CAR_DIMS.length * 0.85 && b.length < CAR_DIMS.length * 1.25, `${spec.id} length ${b.length.toFixed(2)}`);
    assert.ok(b.width > CAR_DIMS.width * 0.85 && b.width < CAR_DIMS.width * 1.3, `${spec.id} width ${b.width.toFixed(2)}`);
    assert.ok(b.height > 0.75 && b.height < 1.5, `${spec.id} height ${b.height.toFixed(2)}`);
    assert.ok(b.min[1] > -0.12 && b.min[1] < 0.12, `${spec.id} sits on the ground (${b.min[1].toFixed(3)})`);
    // Animation helpers are safe and move the model parts.
    car.setDRS(true);
    car.setDRS(false);
    car.setSteer(0.3);
    for (let i = 0; i < 30; i++) car.update(1 / 60, { speed: 80, steerAngle: 0.2, drs: i > 15, brake: 0, reversing: false });
    car.update(1 / 60, { speed: 0, steerAngle: 0, drs: false, brake: 1, reversing: true });
    car.group.updateMatrixWorld(true);
    for (const m of meshes) {
      const p = m.matrixWorld.elements;
      assert.ok(p.every((v) => Number.isFinite(v)), `${spec.id} world matrix finite`);
    }
    car.dispose();
    assert.equal(car.group.parent, null, 'dispose detaches from parent');
  }
});

test('car: low-detail mode is lighter and still valid', () => {
  const full = createF1Car(CARS[0], { shadows: false, details: true });
  const low = createF1Car(CARS[0], { shadows: false, details: false });
  const a = collect(full.group);
  const b = collect(low.group);
  assert.ok(b.tris < a.tris, `low detail has fewer triangles (${Math.round(b.tris)} < ${Math.round(a.tris)})`);
  assert.ok(b.meshes.length > 2);
  full.dispose();
  low.dispose();
});

test('trackWorld: procedural circuit worlds build, animate and dispose cleanly', () => {
  const ids = ['it-1922', 'mc-1929'];
  for (const id of ids) {
    const entry = circuitById(id);
    const track = getTrack(entry);
    const world = new TrackWorld(track, { quality: 'medium' });
    assert.ok(world.group && world.group.name.includes(track.id));
    assert.ok(world.look && world.look.theme, 'theme look resolved');
    assert.ok(world.look.fogFar > world.look.fogNear, 'fog range');
    assert.ok(Number.isFinite(world.look.exposure) && world.look.exposure > 0.5);
    assert.ok(world.lightPods.length === 5, 'five start light pods');
    world.setStartLights(3);
    assert.equal(world.lightsOn, 3);
    world.setStartLights(0);
    // Racing-line ribbon can be toggled on/off without leaking meshes.
    world.setRacingLine(true);
    assert.ok(world.racingLine && world.racingLine.name === 'racing-line');
    const rlPos = world.racingLine.geometry.attributes.position;
    assert.ok(rlPos.count === track.n * 6, 'ribbon has 2 triangles per centreline sample');
    for (let i = 0; i < rlPos.count; i += 37) {
      assert.ok(Number.isFinite(rlPos.getX(i)) && Number.isFinite(rlPos.getY(i)) && Number.isFinite(rlPos.getZ(i)));
    }
    world.setRacingLine(false);
    assert.equal(world.racingLine, null, 'racing line removed when disabled');
    const { meshes, tris } = collect(world.group);
    assert.ok(meshes.length > 20, `world has geometry (${meshes.length} meshes)`);
    assert.ok(tris > 2000, `world has triangles (${Math.round(tris)})`);
    // A couple of position buffers are finite (full scan of huge worlds is slow).
    let checked = 0;
    for (const m of meshes) {
      const pos = m.geometry.attributes.position;
      if (!pos) continue;
      const step = Math.max(1, Math.floor(pos.count / 40));
      for (let i = 0; i < pos.count; i += step) {
        assert.ok(Number.isFinite(pos.getX(i)) && Number.isFinite(pos.getY(i)) && Number.isFinite(pos.getZ(i)), `${id} world vertex finite`);
      }
      checked++;
      if (checked > 60) break;
    }
    assert.ok(checked > 10);
    const camPos = new THREE.Vector3(track.x[0], 20, track.z[0]);
    for (let i = 0; i < 10; i++) world.update(1 / 60, camPos);
    assert.ok(world.time > 0);
    // Sky follows the camera so it is always around the player.
    const sky = world.group.children.find((c) => c.isMesh && c.material && c.material.uniforms && c.material.uniforms.uTime);
    if (sky) {
      assert.ok(Math.abs(sky.position.x - camPos.x) < 1e-6 && Math.abs(sky.position.z - camPos.z) < 1e-6, 'sky centred on camera');
      assert.ok(Number.isFinite(sky.material.uniforms.uTime.value));
    }
    world.dispose();
    assert.equal(world.group.parent, null);
  }
});

test('trackWorld: all 40 circuits have a theme/look preset that builds', () => {
  // Building full worlds for 40 tracks is slow; check look config indirectly
  // by constructing each Track and verifying metadata used by the world builder.
  const themes = new Set();
  for (const entry of CIRCUITS) {
    themes.add(entry.theme);
    const tr = getTrack(entry);
    assert.ok(tr.y && tr.y.length === tr.n, `${entry.id} elevation`);
    assert.ok(Number.isFinite(tr.minY ?? Math.min(...Array.from(tr.y))), `${entry.id} minY`);
    assert.ok(entry.theme && entry.time && entry.ground !== undefined, `${entry.id} environment metadata`);
  }
  assert.ok(themes.size >= 5, `varied themes (${[...themes].join(', ')})`);
});

test('trackWorld + vfx: rain weather darkens the scene and draws streaks and spray', () => {
  const track = getTrack(circuitById('mc-1929'));
  const dry = new TrackWorld(track, { quality: 'low', weather: WEATHERS.clear });
  const wet = new TrackWorld(track, { quality: 'low', weather: WEATHERS.storm });
  assert.equal(dry.look.wetness, 0);
  assert.ok(dry.look.rainAmount === 0 && dry.look.cloudAmount === 0);
  assert.ok(wet.look.wetness > 0.9 && wet.look.rainAmount > 0.9 && wet.look.fogAmount > 0.5);
  assert.ok(wet.look.fogFar < dry.look.fogFar, 'rain shortens visibility');
  assert.ok(wet.look.sunI < dry.look.sunI, 'rain dims the sun');
  assert.notEqual(wet.look.road, dry.look.road, 'wet tarmac is darker');
  assert.ok(wet.look.landmark === 'monaco' && wet.look.water, 'venue identity preserved in rain');
  dry.dispose();
  wet.dispose();

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 1000);
  scene.add(camera);
  const vfx = new VFX(scene, { particles: 1.0 });
  vfx.attachCamera(camera);
  vfx.setViewportHeight(1080);
  vfx.setWeather(WEATHERS.clear);
  const st = {
    x: 0, y: 0.1, z: 0, yaw: 0, vx: 0, vz: 30, speed: 30,
    slipDeg: 0, lockup: 0, wheelspin: 0, throttle: 1, boostActive: false,
    offTrack: false, onKerb: false, surface: 'track', braking: 0, wallScrape: 0,
    wallSide: 1, lateral: 0, cameraShake: 0, speedFx: false,
  };
  vfx.update(1 / 60, st, camera);
  assert.equal(vfx.rain.visible, false, 'no rain in the dry');
  vfx.setWeather(WEATHERS.heavy_rain);
  assert.equal(vfx.rain.visible, true);
  for (let i = 0; i < 30; i++) {
    vfx.update(1 / 60, { ...st, z: -i * 0.5 }, camera);
    for (const c of ['x', 'y', 'z']) assert.ok(Number.isFinite(vfx.shakeOffset[c]));
  }
  assert.ok(vfx.rainGeo.drawRange.count > 0, 'rain streaks drawn');
  assert.ok(vfx.rainPositions.every((v) => Number.isFinite(v)), 'rain positions finite');
  assert.ok(vfx.wetness > 0.8 && vfx.sprayAccum >= 0, 'wetness + spray active');
  vfx.setWeather(WEATHERS.clear);
  assert.equal(vfx.rain.visible, false);
  vfx.dispose();
});

test('vfx: particle pools, skid marks, shake and speed streaks update safely', () => {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 1000);
  const vfx = new VFX(scene, { particles: 1.0 });
  vfx.attachCamera(camera);
  vfx.setQuality(1.2);
  vfx.setViewportHeight(1080);

  const st = {
    x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 30, speed: 30,
    slipDeg: 14, lockup: 0.4, wheelspin: 0.6, throttle: 1,
    boostActive: true, boost: 0.8, offTrack: false, onKerb: false, surface: 'profile',
    braking: 0, wallScrape: 0.6, wallSide: 1, lateral: 8.2,
    cameraShake: 1, speedFx: true,
  };
  // Drive through a variety of states to exercise every emit path.
  for (let i = 0; i < 180; i++) {
    const s = { ...st, z: -i * 0.5, speed: 20 + i * 0.3, offTrack: i > 60 && i < 100, onKerb: i > 100 && i < 120, wallScrape: i > 130 && i < 150 ? 0.9 : 0 };
    vfx.update(1 / 60, s, camera);
    for (const key of ['x', 'y', 'z']) assert.ok(Number.isFinite(vfx.shakeOffset[key]), 'shake offset finite');
  }
  assert.ok(vfx.skidFilled > 0, 'skid marks were laid down');
  // Skid buffer is finite everywhere.
  for (let i = 0; i < vfx.skidPositions.length; i++) assert.ok(Number.isFinite(vfx.skidPositions[i]), 'skid position finite');
  // Pooled particles stay inside their capacity and are finite.
  for (const pool of [vfx.smoke, vfx.dust, vfx.sparks, vfx.boost]) {
    assert.ok(pool.positions.length > 0);
    for (const [i, v] of pool.positions.entries()) assert.ok(Number.isFinite(v), `particle position ${i} finite`);
    for (const [i, v] of pool.life.entries()) assert.ok(Number.isFinite(v) && v >= -0.2, `particle life ${i} finite`);
  }
  vfx.emitSmoke(0, 0, 0, 1, 1, 1);
  vfx.emitDust(0, 0, 0, 1, 1, '#887755');
  vfx.emitSparks(0, 0, 0, 1, 1, 10, 1);
  vfx.addShake(0.5);
  vfx.update(1 / 60, { ...st, speed: 0, slipDeg: 0, boostActive: false, wallScrape: 0, lockup: 0, wheelspin: 0, boost: 0 }, camera);
  assert.ok(vfx.shake >= 0 && vfx.shake <= 1, 'shake clamped');
  vfx.clear();
  assert.equal(vfx.skidFilled, 0, 'clear wipes skid marks');
  assert.ok(vfx.smoke.positions.every((v) => Number.isFinite(v)), 'clear resets particles to finite values');
  vfx.dispose();
  assert.equal(scene.children.length, 0, 'dispose removes VFX meshes from the scene');
});
