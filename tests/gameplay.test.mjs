// Gameplay rule tests: drift banking and kerb/wall collisions.
// Both modules are pure JS so they run headless in Node.

import test from 'node:test';
import assert from 'node:assert/strict';
import { DriftScorer, BANK_STEP, GRACE_TIME } from '../src/scoring.js';
import { resolveCorridor } from '../src/collision.js';
import { ROAD } from '../src/world.js';

const DT = 1 / 60;
const DEG = Math.PI / 180;

const driftInput = (slipDeg = 30, speed = 25, vLong = speed) => ({
  speed,
  slipDeg,
  slipRad: slipDeg * DEG,
  vLong,
});

test('straight driving earns nothing', () => {
  const scorer = new DriftScorer(0);
  for (let i = 0; i < 300; i++) {
    const ev = scorer.update(DT, driftInput(2, 30));
    assert.equal(ev.length, 0);
  }
  assert.equal(scorer.score, 0);
  assert.equal(scorer.pending, 0);
  assert.equal(scorer.drifting, false);
});

test('low speed or low slip does not count as a drift', () => {
  const slow = new DriftScorer(0);
  for (let i = 0; i < 120; i++) slow.update(DT, driftInput(40, 5, 5));
  assert.equal(slow.score, 0);
  assert.equal(slow.pending, 0);
  assert.equal(slow.drifting, false);

  const shallow = new DriftScorer(0);
  for (let i = 0; i < 120; i++) shallow.update(DT, driftInput(8, 30));
  assert.equal(shallow.pending, 0);
  assert.equal(shallow.drifting, false);
});

test('drifting builds a pending pot, multiplier and auto-banks every 500', () => {
  const scorer = new DriftScorer(0);
  let banked = [];
  let firstBankStep = null;
  for (let i = 0; i < 600; i++) {
    const ev = scorer.update(DT, driftInput(32, 26));
    if (ev.length && firstBankStep === null) firstBankStep = i;
    banked = banked.concat(ev);
  }
  assert.equal(scorer.drifting, true);
  assert.ok(banked.length >= 2, `expected at least 2 bank events, got ${banked.length}`);
  for (const ev of banked) {
    assert.equal(ev.type, 'bank');
    assert.equal(ev.amount, BANK_STEP);
    assert.equal(ev.partial, true);
    assert.equal(ev.finished, false);
  }
  assert.equal(scorer.score, banked.length * BANK_STEP);
  assert.ok(scorer.pending >= 0 && scorer.pending < BANK_STEP);
  assert.ok(firstBankStep !== null && firstBankStep > 30 && firstBankStep < 600);
  // Score is banked immediately, so a later crash cannot remove it.
  assert.ok(scorer.total > scorer.score);
  assert.ok(scorer.mult > 1, 'multiplier grows during a long drift');
  assert.ok(scorer.mult <= 5, 'multiplier is capped at x5');
});

test('multiplier grows with drift time and caps at x5', () => {
  const scorer = new DriftScorer(0);
  for (let i = 0; i < 60; i++) scorer.update(DT, driftInput(20, 20)); // 1 s
  assert.ok(Math.abs(scorer.mult - 1.5) < 0.03, `mult after 1 s should be ~1.5, got ${scorer.mult}`);
  for (let i = 0; i < 60 * 10; i++) scorer.update(DT, driftInput(20, 20));
  assert.equal(scorer.mult, 5);
});

test('drift ends after the grace period and banks the remainder', () => {
  const scorer = new DriftScorer(0);
  // Build a modest pot without crossing the 500 auto-bank threshold.
  for (let i = 0; i < 45; i++) scorer.update(DT, driftInput(18, 15));
  const pendingBefore = scorer.pending;
  assert.ok(scorer.pending > 20 && scorer.pending < BANK_STEP, `pending=${scorer.pending}`);

  let events = [];
  // Straightening briefly does not end the drift yet.
  for (let i = 0; i < Math.floor((GRACE_TIME - 0.1) / DT); i++) {
    events = events.concat(scorer.update(DT, driftInput(0, 15)));
  }
  assert.equal(events.length, 0);
  assert.equal(scorer.drifting, true);
  assert.ok(Math.abs(scorer.pending - pendingBefore) < 1e-6);

  // Stay straight past the grace period: remainder is banked once.
  for (let i = 0; i < Math.ceil(0.3 / DT); i++) {
    events = events.concat(scorer.update(DT, driftInput(0, 15)));
  }
  assert.equal(events.length, 1);
  assert.equal(events[0].finished, true);
  assert.equal(events[0].amount, Math.round(pendingBefore));
  assert.equal(scorer.score, Math.round(pendingBefore));
  assert.equal(scorer.pending, 0);
  assert.equal(scorer.drifting, false);
  assert.equal(scorer.mult, 1);
});

test('tiny leftovers under 10 points are discarded quietly', () => {
  const scorer = new DriftScorer(0);
  scorer.update(DT, driftInput(14, 9)); // just over thresholds, tiny gain
  assert.ok(scorer.pending > 0 && scorer.pending < 10);
  let events = [];
  for (let i = 0; i < Math.ceil((GRACE_TIME + 0.1) / DT); i++) {
    events = events.concat(scorer.update(DT, driftInput(0, 9)));
  }
  assert.equal(events.length, 0);
  assert.equal(scorer.score, 0);
  assert.equal(scorer.pending, 0);
  assert.equal(scorer.drifting, false);
});

test('crash loses only the pending pot, never banked score or the best', () => {
  const scorer = new DriftScorer(1500);
  for (let i = 0; i < 400; i++) scorer.update(DT, driftInput(32, 26));
  assert.ok(scorer.score >= 1500);
  assert.ok(scorer.pending > 0);
  const bankedBefore = scorer.score;
  const bestBefore = scorer.best;

  assert.equal(scorer.crash(), true);
  assert.equal(scorer.pending, 0);
  assert.equal(scorer.score, bankedBefore);
  assert.equal(scorer.best, bestBefore);
  assert.equal(scorer.drifting, false);
  assert.equal(scorer.mult, 1);
  // Crashing again with nothing pending reports nothing lost.
  assert.equal(scorer.crash(), false);
  // Drifting can start again cleanly.
  for (let i = 0; i < 60; i++) scorer.update(DT, driftInput(25, 22));
  assert.equal(scorer.drifting, true);
  assert.ok(scorer.pending > 0);
  assert.equal(scorer.mult < 2, true);
});

test('best score improves and survives reset()', () => {
  const scorer = new DriftScorer(300);
  for (let i = 0; i < 60 * 8; i++) scorer.update(DT, driftInput(34, 28));
  assert.ok(scorer.best > 300);
  assert.equal(scorer.best, scorer.score);
  const best = scorer.best;
  scorer.reset();
  assert.equal(scorer.score, 0);
  assert.equal(scorer.pending, 0);
  assert.equal(scorer.best, best);
});

// ------------------------------------------------------------- collisions ---
function makeCar(overrides = {}) {
  return {
    x: 0,
    z: 0,
    yaw: 0,
    vx: 0,
    vz: 0,
    omega: 0,
    speed: 0,
    vLong: 0,
    vLat: 0,
    slipAngle: 0,
    slipDeg: 0,
    ...overrides,
  };
}

// Straight road heading +Z at the origin: forward (0,0,1), right (1,0,0).
const NEAR = { x: 0, z: 0, yaw: 0, fx: 0, fz: 1, rx: 1, rz: 0, lateral: 0 };
const nearAt = (lateral) => ({ ...NEAR, lateral });

test('driving inside the corridor is untouched', () => {
  const car = makeCar({ x: 7.0, vz: 20, vx: 0.5, omega: 0.1 });
  const res = resolveCorridor(car, nearAt(7.0), 1 / 120);
  assert.equal(res.scraping, false);
  assert.equal(res.impact, 0);
  assert.equal(res.crash, null);
  assert.equal(car.x, 7.0);
  assert.equal(car.vz, 20);
  assert.equal(car.omega, 0.1);
});

test('hitting the right kerb pushes the car back, bounces and kicks the nose left', () => {
  const car = makeCar({ x: 8.1, z: 5, vz: 24, vx: 7, yaw: 0 });
  const dt = 1 / 120;
  const res = resolveCorridor(car, { ...NEAR, z: 5, lateral: 8.1 }, dt);
  assert.equal(res.scraping, true);
  assert.equal(res.side, 1);
  assert.equal(res.crash !== null, true);
  assert.ok(Math.abs(res.impact - 7) < 1e-9);
  assert.ok(Math.abs(res.lateral - ROAD.corridorHalf) < 1e-9);
  assert.ok(car.x <= ROAD.corridorHalf + 1e-9, `car centre back inside corridor (x=${car.x})`);
  assert.ok(car.vx < 0, `lateral velocity reflected inward (vx=${car.vx})`);
  assert.ok(car.vz > 0 && car.vz < 24, 'forward speed scrubbed but not stopped');
  assert.ok(car.omega < 0, `nose kicked left / away from the right wall (omega=${car.omega})`);
  assert.ok(Number.isFinite(car.speed) && car.speed > 0);
  assert.ok(Math.abs(car.speed - Math.hypot(car.vx, car.vz)) < 1e-9);
  assert.equal(res.crash.side, 1);
  assert.ok(res.crash.x > 0 && Math.abs(res.crash.z - 5) < 3, 'crash point on the wall beside the car');
});

test('hitting the left kerb mirrors the response', () => {
  const car = makeCar({ x: -8.3, z: 12, vz: 22, vx: -6, yaw: 0 });
  const res = resolveCorridor(car, nearAt(-8.3), 1 / 120);
  assert.equal(res.scraping, true);
  assert.equal(res.side, -1);
  assert.ok(res.crash !== null);
  assert.ok(car.x >= -ROAD.corridorHalf - 1e-9);
  assert.ok(car.vx > 0, 'reflected toward the road');
  assert.ok(car.omega > 0, 'nose kicked right / away from the left wall');
  assert.ok(res.crash.x < 0);
});

test('moving inward while on the boundary scrapes without a crash', () => {
  const car = makeCar({ x: 8.2, z: 0, vz: 25, vx: -2.5, yaw: 0 });
  const res = resolveCorridor(car, nearAt(8.2), 1 / 120);
  assert.equal(res.scraping, true);
  assert.equal(res.impact, 0);
  assert.equal(res.crash, null);
  assert.ok(Math.abs(car.x - ROAD.corridorHalf) < 1e-9);
  assert.ok(car.vx < 0, 'inward velocity kept');
  assert.equal(car.omega, 0, 'no yaw kick for a harmless scrape');
  assert.ok(car.vz < 25, 'scrape friction slows the car');
});

test('gentle outward contact nudges without registering a crash', () => {
  const car = makeCar({ x: 7.7, z: 0, vz: 10, vx: 1.0, yaw: 0 });
  const res = resolveCorridor(car, nearAt(7.7), 1 / 120);
  assert.equal(res.scraping, true);
  assert.ok(res.impact > 0.9 && res.impact <= 2.0);
  assert.equal(res.crash, null, 'below the 2 m/s crash threshold');
  assert.ok(car.vx < 0);
});

test('a car pinned at an angle is gradually straightened along the road', () => {
  const car = makeCar({ x: 7.9, z: 30, vz: 18, vx: 0.2, yaw: 0.45 });
  const before = car.yaw;
  let near = null;
  for (let i = 0; i < 30; i++) {
    car.vx = Math.max(car.vx, 0.1); // keep pressing into the kerb
    near = nearAt(ROAD.corridorHalf + 0.3);
    near.x = car.x - near.lateral; // road centre to the left of the car
    near.z = car.z;
    resolveCorridor(car, near, 1 / 120);
  }
  assert.ok(car.yaw < before, 'yaw moved back toward the road heading');
  assert.ok(Math.abs(car.yaw) < 0.4);
  assert.ok(Math.abs(car.x - near.x - ROAD.corridorHalf) < 1e-6, 'held on the corridor edge');
});

test('repeated hard scrapes never produce NaN or leave the corridor', () => {
  const car = makeCar({ x: 8.2, z: 0, vz: 30, vx: 9, yaw: 0.2, omega: 0.6 });
  for (let i = 0; i < 240; i++) {
    let near = nearAt(ROAD.corridorHalf + (car.x - ROAD.corridorHalf));
    near.x = car.x - near.lateral;
    near.z = car.z;
    resolveCorridor(car, near, 1 / 120);
    assert.ok(Number.isFinite(car.x) && Number.isFinite(car.z) && Number.isFinite(car.yaw));
    assert.ok(Number.isFinite(car.vx) && Number.isFinite(car.vz) && Number.isFinite(car.omega));
    assert.ok(Math.abs(car.x - near.x) <= ROAD.corridorHalf + 1e-6, 'stays inside the corridor');
  }
});
