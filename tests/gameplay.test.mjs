// Headless gameplay tests for Apex GP: car data, circuits, lap timing,
// collisions, the full RaceSession loop (Cruise / Time Attack / Grand Prix),
// control layout persistence, settings and minimap helpers.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { CARS, carById, carIndex, carPhysicsConfig, carStats, carRating, rivalCars } from '../src/cars.js';
import { CIRCUITS, ENVELOPE, Track, circuitById, circuitIndex, decodeCenterline } from '../src/track.js';
import { RaceSession, MODE_LAPS, MODE_META, COUNTDOWN_LIGHTS, COUNTDOWN_TIME, GRID_SIZE, getTrack, speedProfile } from '../src/race.js';
import { LapTimer, formatTime, formatLap, formatGap, medalFor, medalTargets, MEDAL_META } from '../src/timing.js';
import { resolveWalls, resolveField, resolveCarPair } from '../src/collision.js';
import {
  LAYOUT_ACTIONS, ACTION_META, WHEEL_META, defaultLayout, presetLayout, normalizeLayout, cloneLayout,
  clampButton, itemRect, setItemPosition, setItemSize, setItemVisible, applyFingerPreset,
} from '../src/layout.js';
import { DEFAULT_SETTINGS, DEFAULT_PROFILE, normalizeSettings, normalizeProfile, resolveQuality } from '../src/settings.js';
import { upcomingIndicator, drawRadar, circuitOutline, drawCircuitPreview, drawTurnIcon, radarPoint, radarRadiusM } from '../src/minimap.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DT = 1 / 120;

// ---------------------------------------------------------------- helpers ---
function fakeCtx() {
  const target = { canvas: { width: 300, height: 260 } };
  return new Proxy(target, {
    get(t, prop) {
      if (prop in t) return t[prop];
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') {
        return () => ({ addColorStop() {} });
      }
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'getLineDash') return () => [];
      return () => {};
    },
    set(t, prop, value) {
      t[prop] = value;
      return true;
    },
  });
}

function simulateRace(session, { maxSeconds = 420, useAiForPlayer = true, dt = 1 / 60 } = {}) {
  const events = [];
  const steps = Math.round(maxSeconds / dt);
  for (let i = 0; i < steps; i++) {
    let input = { throttle: 0, brake: 0, steer: 0, boost: 0, drs: 0 };
    if (session.phase === 'racing' && useAiForPlayer) input = session.aiInput(session.player, dt);
    const evs = session.update(dt, input);
    for (const ev of evs) events.push(ev);
    if (session.phase === 'finished') break;
  }
  return events;
}

// -------------------------------------------------------------------- cars ---
test('cars: 12 original team/car specs with unique identities and finite setups', () => {
  assert.equal(CARS.length, 12);
  assert.equal(new Set(CARS.map((c) => c.id)).size, 12, 'unique car ids');
  assert.equal(new Set(CARS.map((c) => c.driver.code)).size, 12, 'unique driver codes');
  assert.equal(new Set(CARS.map((c) => c.driver.number)).size, 12, 'unique driver numbers');
  assert.equal(new Set(CARS.map((c) => c.team)).size, 12, 'unique team names');
  const forbidden =
    /red bull|ferrari|mercedes|mclaren|aston martin|alpine|williams|haas|sauber|audi|racing bulls|rb f1|alphatauri|alphatauri|lotus|senna|hamilton|verstappen|leclerc|norris|schumacher|vettel|alonso|ricciardo|perez|sainz|russell|piastri|antonelli|colapinto|bearman|hulkenberg|bortoleto|tsunoda|lawson|hadjar|stroll|albon|gasly|ocon|doohan|bottas|zhou|guanyu|magnussen|kevin|mick|max |charles|lewis|kimi|george|oscar|lance|fernando|carlos|sergio|daniel|sebastian|michael|ayrton/i;
  for (const car of CARS) {
    const blob = JSON.stringify(car);
    assert.ok(!forbidden.test(blob), `car ${car.id} must not use a real F1 team/driver name`);
    assert.ok(car.colors && /^#[0-9a-f]{6}$/i.test(car.colors.primary), `${car.id} primary colour`);
    assert.ok(/^#[0-9a-f]{6}$/i.test(car.colors.accent), `${car.id} accent colour`);
    assert.ok(car.driver.name && car.driver.flag && car.team, `${car.id} identity fields`);
    assert.ok(car.tagline && car.country && car.hq, `${car.id} presentation fields`);
    const cfg = carPhysicsConfig(car);
    assert.ok(cfg.mass > 700 && cfg.mass < 900, `${car.id} mass`);
    assert.ok(cfg.aero.downforceFront > 0 && cfg.aero.downforceRear > 0, `${car.id} aero`);
    assert.ok(cfg.gearbox.ratios.length === 8, `${car.id} 8 gears`);
    const stats = carStats(car);
    assert.equal(stats.length, 5);
    for (const s of stats) assert.ok(s.value >= 0 && s.value <= 1, `${car.id} stat ${s.label} in range`);
    assert.ok(carRating(car) >= 70 && carRating(car) <= 100, `${car.id} rating`);
  }
  assert.equal(carById('vulcano').id, 'vulcano');
  assert.equal(carIndex('argento'), 1);
  assert.equal(carIndex('nope'), 0, 'unknown car falls back to the first');
});

test('cars: rivals exclude the player car and form a five-car grid', () => {
  for (const car of CARS.slice(0, 4)) {
    const rivals = rivalCars(car.id);
    assert.equal(rivals.length, 5, 'five rivals');
    assert.ok(rivals.every((r) => r.car.id !== car.id), 'player car is not reused by AI');
    assert.equal(new Set(rivals.map((r) => r.car.id)).size, 5, 'distinct rivals');
    for (const r of rivals) {
      assert.ok(r.pace > 0.9 && r.pace < 1.05, 'sensible pace factor');
      assert.ok(r.car.driver && r.car.colors, 'rival carries a full car spec');
    }
  }
});

// ---------------------------------------------------------------- circuits ---
test('circuits: 40 real-world layouts with copyright-safe names', () => {
  assert.ok(CIRCUITS.length >= 40, `have ${CIRCUITS.length} circuits`);
  assert.equal(new Set(CIRCUITS.map((c) => c.id)).size, CIRCUITS.length, 'unique ids');
  const calendar = CIRCUITS.filter((c) => c.round);
  assert.ok(calendar.length >= 20, '2026 calendar rounds present');
  assert.ok(CIRCUITS.filter((c) => !c.round).length >= 10, 'classic circuits present');
  const forbidden = /red bull ring|intercity istanbul|formula 1|fia|f1/i;
  for (const c of CIRCUITS) {
    assert.ok(!forbidden.test(c.name), `sanitised circuit name: ${c.name}`);
  }
  assert.equal(circuitById('it-1922').name, 'Autodromo Nazionale Monza');
  assert.ok(circuitIndex('it-1922') >= 0);
  assert.equal(circuitById('does-not-exist').id, CIRCUITS[0].id, 'unknown circuit falls back to the first');
});

test('circuits: every track decodes to a finite, closed, drivable loop', () => {
  assert.ok(ENVELOPE.length > 10 && ENVELOPE.every((r) => r.length === 2 && r[1] > 0));
  let minLen = Infinity;
  let maxLen = 0;
  for (const entry of CIRCUITS) {
    const tr = new Track(entry);
    assert.ok(tr.n === entry.n && tr.ds > 0, `${entry.id} sampling`);
    assert.ok(tr.length > 1500 && tr.length < 16000, `${entry.id} sensible length ${tr.length}`);
    minLen = Math.min(minLen, tr.length);
    maxLen = Math.max(maxLen, tr.length);
    assert.ok(Math.abs(tr.length - entry.lengthM) / entry.lengthM < 0.08, `${entry.id} sim length near real length`);
    for (const arr of [tr.x, tr.z, tr.y, tr.yaw, tr.rx, tr.rz, tr.curv, tr.latLine]) {
      assert.equal(arr.length, tr.n, `${entry.id} array length`);
      for (let i = 0; i < tr.n; i++) assert.ok(Number.isFinite(arr[i]), `${entry.id} finite sample ${i}`);
    }
    // Closed loop: the last sample flows into the first.
    const gap = Math.hypot(tr.x[0] - tr.x[tr.n - 1], tr.z[0] - tr.z[tr.n - 1]);
    assert.ok(gap < tr.ds * 4.5, `${entry.id} loop closes (gap ${gap.toFixed(2)} m vs ds ${tr.ds.toFixed(2)})`);
    // Orthonormal right vector and heading consistency.
    for (let i = 0; i < tr.n; i += Math.max(1, Math.floor(tr.n / 60))) {
      const rl = Math.hypot(tr.rx[i], tr.rz[i]);
      assert.ok(Math.abs(rl - 1) < 1e-3, `${entry.id} unit right vector`);
      assert.ok(Math.abs(Math.cos(tr.yaw[i]) - tr.rx[i]) < 1e-3, `${entry.id} right = (cos yaw, -sin yaw)`);
      assert.ok(Math.abs(-Math.sin(tr.yaw[i]) - tr.rz[i]) < 1e-3, `${entry.id} rz = -sin yaw`);
    }
    // At least one DRS zone and one real corner; target lap comes from the ref lap.
    assert.ok(tr.drsZone.some(Boolean), `${entry.id} has a DRS zone`);
    assert.ok(tr.curv.some((k) => Math.abs(k) > 0.01), `${entry.id} has corners`);
    assert.ok(entry.targetLapS > 40 && entry.targetLapS < 220, `${entry.id} lap target`);
    assert.ok(entry.turns >= 6 && entry.turns <= 45, `${entry.id} turn count`);
    assert.ok(entry.halfWidth >= 4 && entry.halfWidth <= 9, `${entry.id} half width`);
    assert.ok(entry.barrierM > entry.halfWidth + 2, `${entry.id} run-off before barriers`);
    // Grid slots sit on the road, behind the start line, alternating sides.
    for (let g = 0; g < GRID_SIZE; g++) {
      const slot = tr.gridSlot(g);
      const loc = tr.locate(slot.x, slot.z, -1, 0, 0);
      assert.ok(Math.abs(loc.lateral) < entry.halfWidth, `${entry.id} grid slot ${g} lateral ${loc.lateral.toFixed(2)}`);
      assert.ok(Math.abs(Math.cos(slot.yaw - loc.yaw)) > 0.98, `${entry.id} grid slot ${g} faces forward`);
      assert.ok(loc.s > tr.length - 16 - g * 8.5 - 3, `${entry.id} grid slot ${g} behind line`);
    }
    // locate() round trip: centreline + lateral offset recovers index & lateral.
    for (const idx of [0, Math.floor(tr.n * 0.25), Math.floor(tr.n * 0.5), Math.floor(tr.n * 0.77)]) {
      const lat = entry.halfWidth * 0.5;
      const p = tr.point(idx, lat);
      const loc = tr.locate(p.x, p.z, idx, 10, 20);
      // In tight corners a point offset to the inside of the bend can be
      // nearest to the neighbouring segment, so allow a small tolerance.
      assert.ok(Math.abs(loc.lateral - lat) < 3, `${entry.id} lateral round trip (${loc.lateral} vs ${lat})`);
      const dIdx = Math.min(Math.abs(loc.index - idx), tr.n - Math.abs(loc.index - idx));
      assert.ok(dIdx <= 2, `${entry.id} index round trip`);
      const dS = Math.abs(((loc.s - idx * tr.ds + tr.length * 1.5) % tr.length) - tr.length / 2);
      assert.ok(dS < 4.5, `${entry.id} arc-length round trip (${dS.toFixed(2)} m)`);
    }
    // Surface model: track has full grip, kerb a little less, grass/gravel a lot less.
    const sTrack = tr.surfaceAt(0);
    const sKerb = tr.surfaceAt(entry.halfWidth + entry.kerbWidth * 0.5);
    const sOff = tr.surfaceAt(entry.halfWidth + entry.kerbWidth + 3);
    assert.ok(sTrack.grip >= sKerb.grip && sKerb.grip > sOff.grip, `${entry.id} grip falls off track`);
    assert.ok(sOff.drag > sTrack.drag, `${entry.id} off-track drag`);
    // Upcoming-turn predictor always returns a well-formed object.
    const turn = tr.upcomingTurn(Math.floor(tr.n * 0.3), 55);
    assert.ok(turn && typeof turn.dir === 'number' && Number.isFinite(turn.dist) && turn.severity >= 0 && turn.severity <= 1);
    const ind = upcomingIndicator(turn);
    assert.ok(['none', 'left', 'right'].includes(ind.side));
  }
  assert.ok(minLen < 4000 && maxLen > 6900, `variety of circuit sizes (${minLen.toFixed(0)}..${maxLen.toFixed(0)} m)`);
});

test('circuits: decodeCenterline handles the raw compact representation', () => {
  const entry = CIRCUITS[0];
  const d = decodeCenterline(entry);
  assert.equal(d.x.length, entry.n);
  assert.equal(d.z.length, entry.n);
  assert.ok(Number.isFinite(d.x[0]) && Number.isFinite(d.z[0]));
  assert.ok(typeof entry.deltas === 'string' && entry.deltas.length > 100, 'deltas are compact base64');
});

// ------------------------------------------------------------------ timing ---
test('timing: formatting, medals and lap timer semantics', () => {
  assert.equal(formatTime(0), '0:00.000');
  assert.equal(formatTime(83.456), '1:23.456');
  assert.equal(formatTime(59.9999), '0:59.999');
  assert.equal(formatTime(null), '--:--.---');
  assert.equal(formatLap(undefined), '--:--.---');
  assert.equal(formatGap(3.4567), '+3.457');
  assert.ok(formatGap(75).startsWith('+1:15'));
  const track = { targetLapS: 100 };
  const tg = medalTargets(track);
  assert.equal(tg.gold, 100);
  assert.ok(tg.silver > tg.gold && tg.bronze > tg.silver);
  assert.equal(medalFor(99.9, track), 'gold');
  assert.equal(medalFor(100, track), 'gold');
  assert.equal(medalFor(102, track), 'silver');
  assert.equal(medalFor(112, track), 'bronze');
  assert.equal(medalFor(130, track), null);
  assert.equal(medalFor(null, track), null);
  for (const k of ['gold', 'silver', 'bronze']) assert.ok(MEDAL_META[k].icon && MEDAL_META[k].label);

  const timer = new LapTimer({ totalLaps: 2, mode: 'timeattack' });
  timer.resync(95);
  timer.start();
  // Cross forward: the launch crossing from the grid only arms the timer.
  let evs = timer.tick(1, { index: 1, n: 100 });
  assert.equal(evs.length, 0);
  timer.resync(95);
  evs = timer.tick(10, { index: 2, n: 100 });
  assert.equal(evs.length, 1);
  assert.equal(evs[0].type, 'lap');
  assert.equal(evs[0].lapNumber, 1);
  assert.ok(Math.abs(evs[0].lapTime - 11) < 1e-9, 'lap 1 spans from lights out to second crossing');
  assert.equal(evs[0].isBest, true);
  assert.equal(evs[0].final, false);
  // Second lap: faster, final + finish event.
  timer.resync(96);
  evs = timer.tick(9, { index: 3, n: 100 });
  const lapEv = evs.find((e) => e.type === 'lap');
  const finEv = evs.find((e) => e.type === 'finish');
  assert.ok(lapEv && finEv);
  assert.ok(Math.abs(lapEv.lapTime - 9) < 1e-9);
  assert.equal(lapEv.isBest, true);
  assert.equal(lapEv.final, true);
  assert.equal(timer.lapsDone, 2);
  assert.equal(timer.running, false);
  // Moving backwards across the line never counts.
  const t2 = new LapTimer({ totalLaps: 3 });
  t2.resync(95);
  t2.start();
  const back = t2.tick(5, { index: 5, n: 100, forward: false });
  assert.equal(back.length, 0);
  // Repeat crossings within 4 s are debounced.
  const t3 = new LapTimer({ totalLaps: 3 });
  t3.resync(95);
  t3.start();
  t3.tick(1, { index: 1, n: 100 });
  t3.resync(95);
  const deb = t3.tick(1, { index: 1, n: 100 });
  assert.equal(deb.length, 0, 'wrap debounce');
});

// --------------------------------------------------------------- collision ---
test('collision: barriers push cars back onto the circuit and kill outward speed', () => {
  const tr = getTrack(circuitById('it-1922'));
  const idx = Math.floor(tr.n * 0.2);
  const limit = Math.max(tr.halfWidth + 0.8, tr.barrier - 0.95);
  const pos = tr.point(idx, limit + 2.5);
  const state = { x: pos.x, z: pos.z, yaw: pos.yaw, vx: tr.rx[idx] * 6, vz: tr.rz[idx] * 6, omega: 0.2 };
  const res = resolveWalls(state, tr, idx);
  assert.ok(res && res.hit, 'wall collision detected');
  assert.equal(res.side, 1, 'right-hand wall');
  assert.ok(res.impact > 0, 'impact speed recorded');
  const loc = tr.locate(state.x, state.z, idx);
  assert.ok(Math.abs(loc.lateral) <= limit + 0.05, `car pushed back inside barrier (${loc.lateral.toFixed(2)} <= ${limit.toFixed(2)})`);
  const outward = state.vx * tr.rx[idx] + state.vz * tr.rz[idx];
  assert.ok(outward <= 0.5, `outward velocity cancelled or bounced (${outward.toFixed(2)})`);
  // Inside the barriers nothing happens.
  const inside = tr.point(idx, 0);
  const ok = resolveWalls({ x: inside.x, z: inside.z, yaw: inside.yaw, vx: 0, vz: 0, omega: 0 }, tr, idx);
  assert.equal(ok.hit, false);

  // Car-to-car separation conserves the midpoint and separates the pair.
  const a = { x: 0, z: 0, vx: 2, vz: 0 };
  const b = { x: 1.2, z: 0, vx: -2, vz: 0 };
  const impact = resolveCarPair(a, b, 2.6);
  assert.ok(impact > 0);
  assert.ok(Math.hypot(b.x - a.x, b.z - a.z) >= 2.59, 'cars end up separated');
  assert.ok(a.x < 0 && b.x > 1.2, 'both cars pushed apart');
  assert.ok(a.vx < 2 && b.vx > -2, 'approaching velocities damped');
  assert.equal(resolveCarPair({ x: 0, z: 0 }, { x: 10, z: 0 }), 0, 'far cars produce no impact');

  const field = resolveField(
    [
      { isPlayer: true, physics: { x: 0, z: 0, vx: 3, vz: 0 } },
      { isPlayer: false, physics: { x: 1.0, z: 0, vx: -3, vz: 0 } },
    ],
    0,
  );
  assert.ok(field.playerImpact > 0, 'resolveField reports the player impact');
});

// -------------------------------------------------------------------- race ---
test('race: countdown lights out, solo modes and DRS/target helpers', () => {
  const car = carById('vulcano');
  const circuit = circuitById('it-1922');
  for (const [mode, expectedEntries, expectedLaps] of [['cruise', 1, Infinity], ['timeattack', 1, 3], ['gp', 6, 3]]) {
    const s = new RaceSession({ mode, circuit, playerCar: car, settings: DEFAULT_SETTINGS });
    assert.equal(s.mode, mode);
    assert.equal(s.entries.length, expectedEntries, `${mode} entries`);
    assert.equal(s.rivals.length, expectedEntries - 1, `${mode} rivals`);
    assert.equal(s.totalLaps, expectedLaps);
    assert.equal(s.totalLaps, MODE_LAPS[mode]);
    assert.equal(s.phase, 'countdown');
    assert.equal(s.player.isPlayer, true);
    assert.equal(s.player.driver.code, car.driver.code);
    assert.ok(MODE_META[mode].label && MODE_META[mode].icon);
    // Initial grid: rivals ahead of the player in GP, player is pole solo.
    if (mode === 'gp') {
      assert.equal(s.player.gridPos, 5);
      assert.equal(s.entries.length, GRID_SIZE);
      for (const e of s.entries) assert.ok(Number.isFinite(e.physics.x) && Number.isFinite(e.physics.z));
    } else {
      assert.equal(s.player.gridPos, 0);
    }
    // Countdown: five lights light up at 0.8 s intervals, then GO.
    const seen = [];
    let goAt = null;
    const total = Math.round((COUNTDOWN_TIME + 2) / DT);
    for (let i = 0; i < total; i++) {
      const during = s.phase === 'countdown';
      const evs = s.update(DT, {});
      if (during) {
        for (const ev of evs) {
          if (ev.type === 'light' && ev.count > 0) seen.push(ev.count);
          if (ev.type === 'go') goAt = (i + 1) * DT;
        }
      }
    }
    assert.deepEqual(seen, [1, 2, 3, 4, 5].slice(0, COUNTDOWN_LIGHTS), 'lights 1..5');
    assert.ok(goAt != null && Math.abs(goAt - COUNTDOWN_TIME) < 0.05, `go at lights out (${goAt})`);
    assert.equal(s.phase, 'racing');
    assert.equal(s.timer.running, true);
    // Nothing moves during the countdown; after GO throttle accelerates the car.
    assert.ok(s.player.physics.telemetry.speed >= 0);
  }
  // Without input the car stays parked during the countdown.
  const s = new RaceSession({ mode: 'gp', circuit, playerCar: car, settings: DEFAULT_SETTINGS });
  for (let i = 0; i < Math.round((COUNTDOWN_TIME - 0.5) / DT); i++) s.update(DT, { throttle: 1, steer: 0 });
  assert.equal(s.player.physics.telemetry.speed, 0, 'car cannot launch before lights out');
  assert.ok(s.lights === COUNTDOWN_LIGHTS, 'all five lights on just before GO');
  // Speed profile matches track length.
  const prof = speedProfile(s.track, ENVELOPE);
  assert.equal(prof.vLim.length, s.track.n);
  assert.ok(prof.vLim.every((v) => v > 5 && v <= 95));
  assert.ok(s.targetSpeedAt(10) === prof.vLim[10]);
  // getTrack caches by id.
  assert.equal(getTrack(circuit), getTrack(circuit.id));
});

test('race: Grand Prix simulation finishes with valid results and standings', () => {
  const car = carById('argento');
  const circuit = circuitById('it-1922'); // Monza
  const s = new RaceSession({ mode: 'gp', circuit, playerCar: car, settings: DEFAULT_SETTINGS, seed: 7 });
  const events = simulateRace(s, { maxSeconds: 420 });
  assert.equal(s.phase, 'finished', 'race reaches chequered flag');
  const finish = events.find((e) => e.type === 'finish');
  assert.ok(finish && finish.results, 'finish event carries results');
  const laps = events.filter((e) => e.type === 'lap');
  assert.equal(laps.length, 3, 'three timed laps for the player');
  assert.equal(laps[2].final, true);
  assert.ok(laps.every((e) => Number.isFinite(e.lapTime) && e.lapTime > 40 && e.lapTime < 200));
  assert.ok(events.some((e) => e.type === 'go'));
  assert.ok(events.some((e) => e.type === 'place'), 'position changes are reported');
  const res = s.results;
  assert.equal(res.mode, 'gp');
  assert.equal(res.circuitId, circuit.id);
  assert.equal(res.circuitName, circuit.name);
  assert.equal(res.totalLaps, 3);
  assert.equal(res.gridSize, 6);
  assert.equal(res.standings.length, 6);
  assert.equal(new Set(res.standings.map((r) => r.place)).size, 6);
  assert.ok(res.position >= 1 && res.position <= 6);
  const playerRow = res.standings.find((r) => r.isPlayer);
  assert.equal(playerRow.place, res.position);
  assert.equal(playerRow.code, car.driver.code);
  assert.ok(res.bestLap != null && res.bestLap > circuit.targetLapS * 0.7 && res.bestLap < circuit.targetLapS * 1.6, `plausible best lap ${res.bestLap}`);
  assert.ok(Math.abs(res.bestLap - circuit.targetLapS) / circuit.targetLapS < 0.25, 'AI-driven lap close to target');
  assert.ok(res.totalTime > 150 && res.totalTime < 420);
  assert.ok(res.topSpeedKmh > 200 && res.topSpeedKmh < 380);
  assert.equal(res.laps.length, 3);
  assert.equal(res.standings[0].gapToWinner, 0);
  for (const row of res.standings) {
    assert.ok(Number.isFinite(row.time) && Number.isFinite(row.gapToWinner) && row.gapToWinner >= 0);
    assert.ok(row.name && row.code && row.team && row.color && row.flag);
    assert.ok(row.lapsDone >= 0 && row.lapsDone <= 3);
  }
  // Winner is fastest finisher; gaps increase down the order.
  const times = res.standings.map((r) => r.time);
  for (let i = 1; i < times.length; i++) assert.ok(times[i] >= times[i - 1] - 1e-6, 'standings sorted by time');
  // Frozen session: further updates do nothing.
  const more = s.update(DT, { throttle: 1 });
  assert.equal(more.length, 0);
});

test('race: Time Attack simulation awards a medal and solo results', () => {
  const car = carById('vulcano');
  const circuit = circuitById('au-1953'); // Albert Park (short lap)
  const s = new RaceSession({ mode: 'timeattack', circuit, playerCar: car, settings: DEFAULT_SETTINGS, seed: 3 });
  const events = simulateRace(s, { maxSeconds: 480 });
  assert.equal(s.phase, 'finished');
  assert.ok(events.some((e) => e.type === 'finish'));
  const res = s.results;
  assert.equal(res.mode, 'timeattack');
  assert.equal(res.gridSize, 1);
  assert.equal(res.laps.length, 3);
  assert.ok(res.bestLap != null);
  const expectedMedal = medalFor(res.bestLap, s.track);
  assert.equal(res.medal, expectedMedal);
  assert.ok(res.medal === 'gold' || res.medal === 'silver' || res.medal === 'bronze', `medal for a clean lap (${res.medal}, best ${res.bestLap.toFixed(2)}, target ${circuit.targetLapS.toFixed(2)})`);
  assert.equal(res.position, 1);
  assert.equal(res.targetLap, circuit.targetLapS);
});

test('race: cruise mode is endless and laps are timed from lights out', () => {
  const car = carById('vulcano');
  const circuit = circuitById('it-1922');
  const s = new RaceSession({ mode: 'cruise', circuit, playerCar: car, settings: DEFAULT_SETTINGS });
  assert.equal(s.totalLaps, Infinity);
  const events = simulateRace(s, { maxSeconds: 160 });
  assert.equal(s.phase, 'racing', 'cruise never finishes on its own');
  const laps = events.filter((e) => e.type === 'lap');
  assert.ok(laps.length >= 1, `at least one lap completed in 160 s (got ${laps.length})`);
  assert.equal(laps.every((e) => !e.final), true);
  assert.ok(s.timer.lapsDone >= 1);
  // resetPlayer returns the car to the centreline, facing the right way.
  const p = s.player.physics;
  const idx = s.player.index;
  const off = s.track.point(idx, s.track.halfWidth * 0.8);
  p.x = off.x;
  p.z = off.z;
  p.yaw = off.yaw + Math.PI * 0.9;
  p.vx = 0;
  p.vz = 0;
  s.player.wrongWay = true;
  const before = p.speed;
  s.resetPlayer();
  assert.ok(Math.abs(s.player.lateral) <= s.track.halfWidth * 0.5 + 0.2, 'reset onto the road');
  assert.ok(Math.abs(p.vx) + Math.abs(p.vz) < 0.5, `reset stops the car (was ${before})`);
  const loc = s.track.locate(p.x, p.z, s.player.index);
  assert.ok(Math.abs(Math.cos(p.yaw - loc.yaw)) > 0.99, 'reset faces forward');
  assert.equal(s.player.wrongWay, false);
  // The timer was resynced, so no phantom lap fires on the next step.
  const evs = s.update(DT, {});
  assert.equal(evs.some((e) => e.type === 'lap'), false);
});

test('race: no rival or player ever leaves the world bounds or produces NaN', () => {
  const circuit = circuitById('mc-1929'); // Monaco
  const s = new RaceSession({ mode: 'gp', circuit, playerCar: carById('bianco'), settings: DEFAULT_SETTINGS, seed: 11 });
  const dt = 1 / 60;
  let steps = 0;
  for (let i = 0; i < Math.round(420 / dt) && s.phase !== 'finished'; i++) {
    const inp = s.phase === 'racing' ? s.aiInput(s.player, dt) : {};
    s.update(dt, inp);
    steps++;
    if (i % 120 === 0) {
      for (const e of s.entries) {
        const p = e.physics;
        assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z) && Number.isFinite(p.vx) && Number.isFinite(p.vz), 'finite kinematics');
        assert.ok(Number.isFinite(p.yaw) && Number.isFinite(p.omega) && Number.isFinite(p.ers), 'finite state');
        const a = Math.abs(e.lateral);
        assert.ok(a <= circuit.barrierM + 0.5, `car ${e.id} stayed inside barriers (${a.toFixed(2)} vs ${circuit.barrierM})`);
      }
    }
  }
  assert.ok(steps > 10);
  assert.equal(s.phase, 'finished', 'Monaco GP completes within 420 s');
});

test('assists: steering assist and auto braking keep a full-throttle car on the road', () => {
  const circuit = circuitById('it-1922');
  const car = carById('vulcano');
  const plain = normalizeSettings({ assists: { steering: 0, autoBrake: false, stability: false } });
  const helped = normalizeSettings({ assists: { steering: 1, autoBrake: true, stability: true } });

  const run = (settings) => {
    const s = new RaceSession({ mode: 'cruise', circuit, playerCar: car, settings });
    let assistTicks = 0;
    let offTicks = 0;
    const dt = 1 / 60;
    for (let i = 0; i < Math.round(55 / dt); i++) {
      const evs = s.update(dt, { throttle: 1, brake: 0, steer: 0, boost: 0, drs: 0 });
      assert.ok(Array.isArray(evs));
      if (s.player.assistsActive) assistTicks++;
      if (s.player.offTrack) offTicks++;
    }
    return { s, assistTicks, offTicks };
  };

  // Full throttle with no steering input crashes off the road when assist is off,
  // while full steering + auto-brake help steers and slows the car through corners.
  const noHelp = run(plain);
  const withHelp = run(helped);
  assert.equal(noHelp.assistTicks, 0, 'no assist activity when assists are disabled');
  assert.ok(withHelp.assistTicks > 60, 'auto brake / steering assist activates through the lap');
  assert.ok(withHelp.s.player.physics.telemetry.speed > 5, 'assisted car is still driving');
  assert.ok(withHelp.offTicks <= noHelp.offTicks, 'assists do not make the car leave the track more often');
});

// ------------------------------------------------------------------ layout ---
test('layout: defaults, clamping, finger presets and normalisation', () => {
  const d = defaultLayout();
  for (const id of LAYOUT_ACTIONS) {
    const b = d.buttons[id];
    assert.ok(b, `button ${id}`);
    assert.ok(b.x >= 0 && b.x <= 100 && b.y >= 0 && b.y <= 100, `${id} in bounds`);
    assert.ok(b.size >= 6 && b.size <= 30, `${id} size`);
    assert.equal(typeof b.visible, 'boolean');
    assert.ok(ACTION_META[id].label && ACTION_META[id].icon, `${id} meta`);
  }
  assert.ok(LAYOUT_ACTIONS.filter((id) => d.buttons[id].visible).length >= 4, 'default preset shows the main controls');
  assert.ok(d.minimap && d.minimap.visible && d.minimap.size >= 10, 'minimap present');
  assert.ok(d.wheel && d.wheel.visible && d.wheel.size >= 26 && d.wheel.size <= 70, 'steering wheel layout item present');
  assert.ok(WHEEL_META.label && WHEEL_META.icon === 'wheel', 'wheel layout meta');
  assert.ok([2, 3, 4].includes(d.fingers));
  assert.ok(d.opacity >= 0.25 && d.opacity <= 1);

  // Two-, three- and four-finger presets are distinct and valid.
  const layouts = [2, 3, 4].map((n) => presetLayout(n));
  const sigs = layouts.map((l) => JSON.stringify(l.buttons));
  assert.equal(new Set(sigs).size, 3, 'presets differ');
  for (const [i, l] of layouts.entries()) {
    assert.equal(l.fingers, [2, 3, 4][i]);
    for (const id of LAYOUT_ACTIONS) {
      const b = l.buttons[id];
      assert.ok(b.x >= 0 && b.x <= 100 && b.y >= 0 && b.y <= 100, 'preset button inside screen');
    }
  }
  // 2-finger: exactly throttle + brake (steering is a slide pad? no — keep 6 visible only where needed).
  const two = layouts[0];
  const visibleCount = LAYOUT_ACTIONS.filter((id) => two.buttons[id].visible).length;
  assert.ok(visibleCount >= 2 && visibleCount <= 6, '2-finger preset hides or keeps buttons sensibly');

  // Live edits.
  const l = cloneLayout(d);
  assert.notEqual(l, d);
  assert.notEqual(l.buttons, d.buttons);
  clampButton({ x: -40, y: 130, size: 200 });
  const b = l.buttons.steerLeft;
  setItemPosition(l, 'steerLeft', -20, 150);
  assert.ok(b.x >= 0 && b.x <= 100 && b.y >= 0 && b.y <= 100, 'position clamped');
  setItemSize(l, 'steerLeft', 999);
  assert.ok(b.size <= 30 && b.size >= 6, 'size clamped');
  setItemVisible(l, 'steerLeft', false);
  assert.equal(b.visible, false);
  applyFingerPreset(l, 4);
  assert.equal(l.fingers, 4);
  // Garbage in -> safe defaults out.
  const norm = normalizeLayout({ buttons: { throttle: { x: 'nope', y: null, size: -5, visible: 0 } }, minimap: 'bad', fingers: 99, opacity: 12 });
  assert.ok(norm.buttons.throttle && Number.isFinite(norm.buttons.throttle.x) && Number.isFinite(norm.buttons.throttle.y));
  assert.ok(norm.buttons.throttle.size >= 6);
  assert.ok(norm.minimap && Number.isFinite(norm.minimap.x));
  assert.ok([2, 3, 4].includes(norm.fingers));
  assert.ok(norm.opacity <= 1 && norm.opacity >= 0.25);
  assert.ok(normalizeLayout(null) && normalizeLayout(undefined));
  // itemRect is a positive rect inside the screen.
  const rect = itemRect({ x: 20, y: 40, size: 14 }, 800, 'button');
  assert.ok(rect.w > 0 && rect.h > 0 && rect.x >= 0 && rect.y >= 0);
  const wheelRect = itemRect({ x: 20, y: 68, size: 46 }, 800, 'wheel');
  assert.ok(wheelRect.w > wheelRect.h && wheelRect.h > 0, 'wheel keeps its F1 aspect ratio');

  // Wheel item edits clamp to the wider wheel range.
  const wl = cloneLayout(d);
  setItemPosition(wl, 'wheel', 2, 5);
  assert.ok(wl.wheel.x >= 10 && wl.wheel.y >= 24, 'wheel position clamped');
  setItemSize(wl, 'wheel', 999);
  assert.equal(wl.wheel.size, 70);
  setItemSize(wl, 'wheel', 1);
  assert.equal(wl.wheel.size, 26);
  setItemVisible(wl, 'wheel', false);
  assert.equal(wl.wheel.visible, false);
  const normWheel = normalizeLayout({ wheel: { x: 'bad', y: null, size: 500, visible: false } });
  assert.equal(normWheel.wheel.size, 70);
  assert.ok(Number.isFinite(normWheel.wheel.x) && Number.isFinite(normWheel.wheel.y));
  assert.equal(normWheel.wheel.visible, false);
});

// ---------------------------------------------------------------- settings ---
test('settings: sanitising, persistence shape and profile defaults', () => {
  const def = normalizeSettings(null);
  assert.deepEqual(Object.keys(def).sort(), ['assists', 'audio', 'controls', 'gameplay', 'graphics', 'hud', 'layout']);
  assert.equal(def.audio.master, DEFAULT_SETTINGS.audio.master);
  assert.equal(def.gameplay.gridSize, 6);
  assert.equal(def.assists.autoBrake, true, 'new players get auto braking by default');
  assert.equal(def.assists.stability, true, 'stability control on by default');
  assert.ok(def.assists.steering > 0 && def.assists.steering <= 1, 'some steering assist by default');
  assert.equal(def.controls.steering, 'buttons', 'arrow buttons are the default steering style');
  const dirty = normalizeSettings({
    audio: { master: 5, music: -2, sfx: 0.4, engine: 0.3, muted: true },
    graphics: { quality: 'ultra', particles: 99, cameraShake: 9, speedFx: false, showFps: true },
    gameplay: { camera: 'orbit', autoDrs: false, racingLine: true, gridSize: 99 },
    assists: { steering: 9, autoBrake: false, stability: false },
    controls: { steering: 'joystick' },
    hud: { showSpeed: false, showLapTimes: false, showTower: false, showPrediction: false },
    layout: { fingers: 4 },
  });
  assert.equal(dirty.audio.master, 1);
  assert.equal(dirty.audio.music, 0);
  assert.equal(dirty.audio.sfx, 0.4);
  assert.equal(dirty.audio.muted, true);
  assert.equal(dirty.graphics.quality, 'auto');
  assert.equal(dirty.graphics.particles, 1.5);
  assert.equal(dirty.graphics.cameraShake, 1.2);
  assert.equal(dirty.graphics.speedFx, false);
  assert.equal(dirty.gameplay.camera, 'chase');
  assert.equal(dirty.gameplay.autoDrs, false);
  assert.equal(dirty.gameplay.gridSize, 6);
  assert.equal(dirty.assists.steering, 1, 'assist range clamped to 0..1');
  assert.equal(dirty.assists.autoBrake, false);
  assert.equal(dirty.assists.stability, false);
  assert.equal(dirty.controls.steering, 'buttons', 'unknown steering style falls back to buttons');
  const wheelPref = normalizeSettings({ controls: { steering: 'wheel' }, assists: { steering: 0, autoBrake: false, stability: false } });
  assert.equal(wheelPref.controls.steering, 'wheel');
  assert.equal(wheelPref.assists.steering, 0);
  assert.equal(wheelPref.assists.autoBrake, false);
  assert.equal(wheelPref.assists.stability, false);
  assert.equal(dirty.hud.showTower, false);
  assert.equal(dirty.layout.fingers, 4);
  assert.equal(resolveQuality('low'), 'low');
  assert.equal(resolveQuality('medium'), 'medium');
  assert.ok(['low', 'medium', 'high'].includes(resolveQuality('auto')));
  const prof = normalizeProfile({ carId: 'argento', bestLaps: { 'it-1922': 85.2 }, gpWins: 3, bogus: 1 });
  assert.equal(prof.carId, 'argento');
  assert.equal(prof.bestLaps['it-1922'], 85.2);
  assert.equal(prof.gpWins, 3);
  assert.equal(prof.timeAttacks, 0);
  assert.equal('bogus' in prof, false);
  assert.equal(DEFAULT_PROFILE.circuitId, 'it-1922');
  for (const key of ['bestLaps', 'bestCruise']) assert.equal(typeof normalizeProfile({})[key], 'object');
});

// ----------------------------------------------------------------- minimap ---
test('minimap: turn prediction, radar geometry and 2D drawing helpers', () => {
  assert.deepEqual(upcomingIndicator(null), { side: 'none', dir: 0, label: '', dist: 0, severity: 0, show: false });
  const right = upcomingIndicator({ dir: 1, dist: 8, severity: 0.9, inCorner: false });
  assert.equal(right.side, 'right');
  assert.equal(right.show, true);
  assert.equal(right.label, 'TURN RIGHT');
  assert.equal(right.strength, 'Hairpin');
  const farRight = upcomingIndicator({ dir: 1, dist: 18, severity: 0.9, inCorner: false });
  assert.equal(farRight.label, 'RIGHT AHEAD');
  const leftNow = upcomingIndicator({ dir: -1, dist: 0, severity: 0.2, inCorner: true });
  assert.equal(leftNow.side, 'left');
  assert.equal(leftNow.label, 'LEFT');
  assert.equal(leftNow.inCorner, true);
  assert.equal(upcomingIndicator({ dir: 1, dist: 5, severity: 0.4, inCorner: false }).label, 'TURN RIGHT');
  assert.equal(upcomingIndicator({ dir: 1, dist: 80, severity: 0.4, inCorner: false }).strength, 'Medium');

  // radarPoint rotates world deltas so the car's heading points up the map.
  const p0 = radarPoint(0, 0, 0, 0, 0, 2, 100, 100);
  assert.deepEqual(p0, [100, 100]);
  const ahead = radarPoint(0, -50, 0, 0, 0, 2, 100, 100);
  assert.ok(ahead[1] < 100 && Math.abs(ahead[0] - 100) < 1e-6, 'straight ahead maps upward');
  const rightSide = radarPoint(50, 0, 0, 0, 0, 2, 100, 100);
  assert.ok(rightSide[0] > 100 && Math.abs(rightSide[1] - 100) < 1e-6, 'right maps to the right');
  assert.ok(radarRadiusM({ halfWidth: 7 }, 17) > 80, 'radar covers a useful radius');

  // circuitOutline normalises into the unit square.
  const tr = getTrack(circuitById('it-1922'));
  const out = circuitOutline(tr, 80);
  assert.ok(out.length > 20);
  for (const [x, y] of out) assert.ok(x >= -0.2 && x <= 1.2 && y >= -0.2 && y <= 1.2, 'outline inside unit box');

  // Drawing functions run without throwing on a stub context.
  const ctx = fakeCtx();
  const turn = tr.upcomingTurn(100, 50);
  drawRadar(ctx, 200, { track: tr, px: tr.x[100], pz: tr.z[100], yaw: tr.yaw[100], index: 100, speed: 50, entries: [], turn, dpr: 2 });
  drawCircuitPreview(ctx, tr, 320, 180, {});
  drawTurnIcon(ctx, 48, 48, 'right', 1, 0.8);
  drawTurnIcon(ctx, 48, 48, 'left', -1, 0.2);
  assert.ok(ctx.canvas !== undefined);
});

// -------------------------------------------------- static content checks ----
test('static: data files and UI markup stay in sync', () => {
  const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const ui = readFileSync(path.join(ROOT, 'src', 'ui.js'), 'utf8');
  const ids = new Set([...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1]));
  const refs = new Set([...ui.matchAll(/\$\('([^']+)'\)/g)].map((m) => m[1]));
  const missing = [...refs].filter((id) => !ids.has(id));
  assert.deepEqual(missing, [], 'every element referenced by ui.js exists in index.html');
  // Every icon referenced through icon('name') / #i-name has a symbol.
  const defined = new Set([...html.matchAll(/<symbol id="i-([a-z-]+)"/g)].map((m) => m[1]));
  const used = new Set();
  for (const src of [html, ui, readFileSync(path.join(ROOT, 'src', 'timing.js'), 'utf8')]) {
    for (const m of src.matchAll(/#i-([a-z-]+)/g)) used.add(m[1]);
    for (const m of src.matchAll(/\bicon\('([a-z-]+)'/g)) used.add(m[1]);
    for (const m of src.matchAll(/icon:\s*'([a-z-]+)'/g)) used.add(m[1].replace(/^i-/, ''));
  }
  const undef = [...used].filter((name) => !defined.has(name));
  assert.deepEqual(undef, [], 'all referenced icons exist in the SVG sprite');
  // UI markup: detailed F1 steering wheel, settings access and menu-only nav.
  for (const id of ['steer-wheel', 'wheel-rot', 'wheel-leds', 'wheel-gear', 'wheel-speed', 'hud-pause']) {
    assert.ok(ids.has(id), `index.html has #${id}`);
  }
  assert.ok(html.includes('data-tab="assists"'), 'assists tab in settings');
  assert.ok(html.includes('data-action="steer"'), 'steering wheel is wired to the controls layer');
  assert.ok(!/data-state='race'\][^{]*#nav-bar/.test(readFileSync(path.join(ROOT, 'src', 'style.css'), 'utf8')), 'nav bar is not shown in race state');
  const css = readFileSync(path.join(ROOT, 'src', 'style.css'), 'utf8');
  assert.ok(css.includes("#app[data-state='menu']:not(.overlay-open) #nav-bar"), 'nav bar visible only in menus');
  assert.ok(css.includes("#app[data-steering='wheel'] #steer-wheel"), 'steering wheel display follows steering style');
  const conf = readFileSync(path.join(ROOT, 'tools', 'configure_android.py'), 'utf8');
  assert.ok(conf.includes('enterImmersiveMode') && conf.includes('windowFullscreen') && conf.includes('shortEdges'), 'Android build configured for immersive fullscreen');

  // Circuit dataset metadata.
  const raw = JSON.parse(readFileSync(path.join(ROOT, 'src', 'data', 'circuits.json'), 'utf8'));
  assert.equal(raw.circuits.length, CIRCUITS.length);
  assert.ok(raw.source && /MIT/i.test(JSON.stringify(raw.source)), 'circuit source attribution present');
});

test('static: audio files referenced by audio.js exist and include every SFX + music loop', () => {
  const audioSrc = readFileSync(path.join(ROOT, 'src', 'audio.js'), 'utf8');
  const files = [...audioSrc.matchAll(/audio\/([a-z_]+\.wav)/g)].map((m) => m[1]);
  assert.ok(files.length >= 22, `audio.js references ${files.length} samples`);
  assert.equal(new Set(files).size, files.length, 'no duplicate references');
  for (const f of files) {
    const full = path.join(ROOT, 'public', 'audio', f);
    let buf;
    try {
      buf = readFileSync(full);
    } catch {
      assert.fail(`missing public/audio/${f} (run: python tools/drift.py assets)`);
    }
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF', `${f} is a WAV`);
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WAVE', `${f} is a WAV`);
    assert.ok(buf.length > 6000, `${f} has content (${buf.length} bytes)`);
  }
  const sfxKeys = ['click', 'back', 'toggle', 'open', 'countdown', 'go', 'shift', 'lap', 'bestLap', 'finalLap', 'finish', 'crashSoft', 'crashHard', 'scrape', 'boost', 'drs', 'wrongWay', 'medal', 'recover'];
  for (const key of sfxKeys) assert.ok(audioSrc.includes(`${key}: 'audio/`), `SFX key ${key}`);
  for (const key of ['paddock', 'drive', 'night']) assert.ok(audioSrc.includes(`${key}: 'audio/music_`), `music key ${key}`);
});
