// Geometry and streaming checks for the endless procedural road.
// These run headless in Node: World only needs scene.add/remove, so no WebGL
// context is required.

import test from 'node:test';
import assert from 'node:assert/strict';
import { World, ROAD, SAMPLE_STEP } from '../src/world.js';

function makeScene() {
  const added = [];
  const removed = [];
  return {
    add(obj) {
      added.push(obj);
    },
    remove(obj) {
      removed.push(obj);
    },
    added,
    removed,
  };
}

test('road dimensions are coherent', () => {
  assert.ok(ROAD.corridorHalf < ROAD.halfWidth, 'corridor sits inside the asphalt');
  assert.ok(ROAD.halfWidth - ROAD.corridorHalf >= 0.8, 'body half-width fits before the kerb');
  assert.ok(ROAD.corridorHalf >= ROAD.halfWidth * 0.7, 'almost the full road width is usable');
  assert.ok(ROAD.chunkLength / ROAD.sampleStep > 20, 'smooth 2 m path sampling');
});

test('initial chunks cover more than the visible distance', () => {
  const scene = makeScene();
  const world = new World(scene, { seed: 424242 });
  assert.ok(world.chunks.length >= 9, `expected 9+ chunks, got ${world.chunks.length}`);
  assert.ok(world.endS >= 440, `road generated ahead to ${world.endS} m`);
  assert.equal(scene.added.length, world.chunks.length);
  for (const chunk of world.chunks) {
    assert.ok(chunk.mesh.geometry.attributes.position.count > 300, 'chunk has scenery geometry');
    assert.ok(chunk.mesh.geometry.attributes.color.count === chunk.mesh.geometry.attributes.position.count);
    assert.ok(chunk.endS - chunk.startS > 0);
  }
  assert.equal(world.chunks[0].startS, 0);
});

test('centreline samples are 2 m apart, finite and smoothly curved', () => {
  const world = new World(makeScene(), { seed: 7 });
  const samples = world.samples;
  assert.equal(samples.length, world.nextChunk * ROAD.stepsPerChunk + 1);
  let maxCurvature = 0;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    assert.ok(Number.isFinite(s.x) && Number.isFinite(s.z) && Number.isFinite(s.yaw));
    assert.ok(Math.abs(s.s - i * SAMPLE_STEP) < 1e-9, 'arc length advances by 2 m');
    if (i > 0) {
      const p = samples[i - 1];
      const d = Math.hypot(s.x - p.x, s.z - p.z);
      assert.ok(Math.abs(d - SAMPLE_STEP) < 1e-3, `sample spacing ${d}`);
      maxCurvature = Math.max(maxCurvature, Math.abs(s.yaw - p.yaw) / SAMPLE_STEP);
    }
  }
  // Tightest bend in the generator is 0.0165 rad/m (radius ~60 m).
  assert.ok(maxCurvature <= 0.0175, `curvature bounded (${maxCurvature.toFixed(4)})`);
});

test('nearest() recovers arc length and lateral offset', () => {
  const world = new World(makeScene(), { seed: 991 });
  const maxS = world.endS - 10;
  for (let k = 0; k < 60; k++) {
    const s = 20 + ((k * 37.13) % (maxS - 20));
    const lat = ((k * 13) % 15) - 7; // -7 .. +7 m
    const pose = world.poseAtS(s, lat);
    const near = world.nearest(pose.x, pose.z, Math.round(s / SAMPLE_STEP));
    assert.ok(Math.abs(near.s - s) < 0.25, `s recovered: expected ${s.toFixed(2)}, got ${near.s.toFixed(2)}`);
    assert.ok(Math.abs(near.lateral - lat) < 0.08, `lateral recovered: expected ${lat}, got ${near.lateral.toFixed(3)}`);
    assert.ok(Math.abs(near.yaw - pose.yaw) < 0.05, 'road heading recovered');
    // Heading vectors are orthonormal.
    assert.ok(Math.abs(near.fx * near.rx + near.fz * near.rz) < 1e-9);
    assert.ok(Math.abs(Math.hypot(near.fx, near.fz) - 1) < 1e-9);
  }
});

test('streaming extends the road forever and frees old chunks', () => {
  const scene = makeScene();
  const world = new World(scene, { seed: 1234567 });
  const firstChunk = world.chunks[0];
  const farS = 5000;
  world.update(farS);
  assert.ok(world.endS - farS >= 440, 'always generates well ahead of the player');
  for (const chunk of world.chunks) {
    assert.ok(chunk.endS >= farS - 96, 'chunks far behind the player are released');
  }
  assert.ok(!world.chunks.includes(firstChunk), 'oldest chunk was streamed out');
  assert.ok(scene.removed.includes(firstChunk.mesh), 'old mesh removed from the scene');
  assert.ok(world.chunks.length < 26, `only nearby chunks stay alive (${world.chunks.length})`);

  // Driving on for tens of kilometres must keep working without NaNs.
  for (const s of [10000, 20000, 35000, 50000]) {
    world.update(s);
    const pose = world.poseAtS(s, 0);
    assert.ok(Number.isFinite(pose.x) && Number.isFinite(pose.z) && Number.isFinite(pose.yaw));
    const near = world.nearest(pose.x, pose.z, Math.round(s / SAMPLE_STEP));
    assert.ok(Math.abs(near.s - s) < 0.3, 'nearest still accurate far down the road');
  }
  assert.ok(world.endS > 50400);
});

test('different seeds give different roads; same seed is deterministic', () => {
  const a = new World(makeScene(), { seed: 5 });
  const b = new World(makeScene(), { seed: 5 });
  const c = new World(makeScene(), { seed: 6 });
  const last = (w) => w.chunks[w.chunks.length - 1];
  assert.equal(last(a).pattern, last(b).pattern);
  assert.ok(Math.abs(last(a).mesh.geometry.boundingSphere.center.x - last(b).mesh.geometry.boundingSphere.center.x) < 1e-6);
  const differs =
    last(a).pattern !== last(c).pattern ||
    Math.abs(last(a).mesh.geometry.boundingSphere.center.x - last(c).mesh.geometry.boundingSphere.center.x) > 1e-3;
  assert.ok(differs, 'a new seed changes the generated city');
});

test('road patterns are varied and corners do not repeat tight bends back to back', () => {
  const world = new World(makeScene(), { seed: 2024 });
  world.update(6000);
  const patterns = new Set(world.chunks.map((c) => c.pattern));
  assert.ok(patterns.size >= 5, `expected varied patterns, got ${[...patterns].join(', ')}`);
  for (let i = 1; i < world.chunks.length; i++) {
    const prev = world.chunks[i - 1];
    const cur = world.chunks[i];
    assert.ok(!(prev.pattern === 'tight' && cur.pattern === 'tight'), 'no consecutive tight corners');
    assert.ok(!(prev.pattern === 'straight' && cur.pattern === 'straight' && i > 3), 'no long boring straights');
  }
});
