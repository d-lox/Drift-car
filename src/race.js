// Race session logic for Apex GP: Cruise, Time Attack and Grand Prix.
//
// Pure game logic (no DOM / Three.js) so it can be unit-tested headlessly.
// The player and nineteen AI rivals all run the same VehiclePhysics model; the
// AI uses the same envelope-based corner speed profile and line-following driver
// that tools/build_circuits.py uses to estimate the reference lap times.
// Weather and tyre compounds scale grip, AI pace and braking; the player's
// team-mate's pace follows the player's own form during a Grand Prix.

import { VehiclePhysics, clamp, moveToward } from './physics.js';
import { Track, ENVELOPE, circuitById, wrapAngle } from './track.js';
import { carPhysicsConfig, rivalCars, teammateOf } from './cars.js';
import { LapTimer, medalFor } from './timing.js';
import { resolveWalls, resolveField } from './collision.js';
import { resolveWeather, resolveTyre, bestTyre, tyreGrip, compoundPace, TYRES } from './weather.js';

export const COUNTDOWN_LIGHTS = 5;
export const LIGHT_INTERVAL = 0.8;
export const COUNTDOWN_TIME = COUNTDOWN_LIGHTS * LIGHT_INTERVAL;
export const MODE_LAPS = { cruise: Infinity, timeattack: 3, gp: 3 };
export const GRID_SIZE = 20;
/** How much the player's form can lift or hold back their team-mate's pace. */
export const TEAMMATE_FORM_SWING = 0.06;

export const MODE_META = {
  cruise: { id: 'cruise', label: 'Cruise', tagline: 'Endless laps. No pressure.', laps: Infinity, icon: 'road' },
  timeattack: { id: 'timeattack', label: 'Time Attack', tagline: 'Three laps. Beat the clock.', laps: 3, icon: 'stopwatch' },
  gp: { id: 'gp', label: 'Grand Prix', tagline: 'Three laps. Twenty cars. One winner.', laps: 3, icon: 'trophy' },
};

const trackCache = new Map();
/** Shared Track instance for a circuit entry or id. */
export function getTrack(entryOrId) {
  const entry = typeof entryOrId === 'string' ? circuitById(entryOrId) : entryOrId;
  if (!entry) return null;
  let t = trackCache.get(entry.id);
  if (!t) {
    t = new Track(entry);
    trackCache.set(entry.id, t);
  }
  return t;
}

/** Speed (m/s) at which the car can hold curvature k, from the physics envelope. */
export function envelopeSpeedAt(envelope, k, topSpeed = 94) {
  // Envelope rows are [maxCurvature, speed] ordered from slow/high-curvature
  // to fast/low-curvature. Pick the fastest row that still allows curvature k.
  if (!envelope || !envelope.length) return topSpeed * 0.5;
  let best = -1;
  for (let i = 0; i < envelope.length; i++) {
    if (envelope[i][0] >= k) best = envelope[i][1];
    else break;
  }
  return best < 0 ? topSpeed : Math.min(topSpeed, best);
}

/** Maximum curvature the car can hold at speed v (inverse of the envelope). */
export function envelopeKmaxAt(envelope, v) {
  if (!envelope || !envelope.length) return 0.02;
  const last = envelope.length - 1;
  if (v <= envelope[0][1]) return envelope[0][0];
  if (v >= envelope[last][1]) return envelope[last][0];
  let lo = 0;
  let hi = last;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (envelope[mid][1] <= v) lo = mid;
    else hi = mid;
  }
  const [k0, v0] = envelope[lo];
  const [k1, v1] = envelope[hi];
  const f = v1 > v0 ? (v - v0) / (v1 - v0) : 0;
  return k0 + (k1 - k0) * f;
}

const profileCache = new Map();
/**
 * Cornering + braking speed profile (m/s per sample): the speed an AI driver
 * targets at each centreline point. `safety` < 1 leaves room for line errors.
 */
export function speedProfile(track, envelope = ENVELOPE, { aBrake = 15.0, safety = 0.94, topSpeed = 94 } = {}) {
  const key = `${track.id}|${safety}|${aBrake}|${topSpeed}|${envelope.length}|${envelope[0]?.[0]}|${envelope[envelope.length - 1]?.[0]}`;
  const hit = profileCache.get(key);
  if (hit && hit.n === track.n) return hit;
  const n = track.n;
  const ds = track.ds;
  const vLim = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    vLim[i] = Math.min(topSpeed, envelopeSpeedAt(envelope, Math.abs(track.curv[i]), topSpeed) * safety);
  }
  for (let pass = 0; pass < 4; pass++) {
    for (let i = n - 1; i >= 0; i--) {
      const nxt = vLim[(i + 1) % n];
      const allowed = Math.sqrt(nxt * nxt + 2 * aBrake * ds);
      if (allowed < vLim[i]) vLim[i] = allowed;
    }
  }
  const profile = { n, vLim };
  profileCache.set(key, profile);
  return profile;
}

function laneForGrid(i) {
  const lanes = [-0.9, 0.9, -0.3, 0.3];
  return lanes[i % lanes.length];
}

function createEntry({ id, isPlayer, car, physics, track, gridPos, pace = 1, laneBase = 0, compound = 'medium', isTeammate = false }) {
  const slot = track.gridSlot(gridPos);
  physics.reset(slot.x, slot.z, slot.yaw, 0);
  const loc = track.locate(slot.x, slot.z, -1, 0, 0);
  return {
    id,
    isPlayer: !!isPlayer,
    car,
    driver: car.driver,
    team: car.team,
    physics,
    pace,
    basePace: pace,
    isTeammate: !!isTeammate,
    compound,
    distKm: 0,
    laneBase,
    laneTarget: laneBase,
    gridPos,
    startSlot: slot,
    index: loc.index,
    prevIndex: loc.index,
    s: loc.s,
    lateral: loc.lateral,
    progress: loc.s,
    place: gridPos + 1,
    crossings: 0,
    lapsDone: 0,
    lapStartTime: 0,
    lastLap: null,
    bestLap: null,
    laps: [],
    lastCrossTime: -100,
    finished: false,
    finishTime: null,
    wrongWay: false,
    wrongTimer: 0,
    offTrack: false,
    onKerb: false,
    surface: 'track',
    topSpeed: 0,
    throttle: 0,
    brake: 0,
    drsAvailable: false,
    drsActive: false,
    boostActive: false,
  };
}

export class RaceSession {
  /**
   * @param {object} opts
   * @param {'cruise'|'timeattack'|'gp'} opts.mode
   * @param {object} opts.circuit  circuit entry from circuits.json
   * @param {object} opts.playerCar car from config/cars.json
   * @param {object} [opts.settings] full settings object (uses gameplay.autoDrs and assists.*)
   * @param {number} [opts.seed]
   */
  constructor({ mode = 'gp', circuit, playerCar, settings = {}, seed = 1 } = {}) {
    this.mode = MODE_META[mode] ? mode : 'gp';
    this.totalLaps = MODE_LAPS[this.mode];
    this.circuit = typeof circuit === 'string' ? circuitById(circuit) : circuit || circuitById('it-1922');
    this.track = getTrack(this.circuit);
    this.settings = settings;
    this.seed = seed;
    this.envelope = ENVELOPE;
    this.profile = speedProfile(this.track, ENVELOPE);
    this.phase = 'countdown';
    this.countdown = COUNTDOWN_TIME;
    this.lights = 0;
    this.time = 0;
    this.events = [];
    this.placeTimer = 0;

    const track = this.track;
    const gameplay = settings?.gameplay || {};
    // Weather + tyres: the player may pick a condition/compound explicitly or
    // leave them on auto; the AI always fits the sensible tyre for the weather.
    this.weatherSetting = gameplay.weather || 'auto';
    this.tyreSetting = gameplay.tyre || 'auto';
    this.weather = resolveWeather(this.circuit, this.weatherSetting, this.seed);
    this.playerTyre = resolveTyre(this.tyreSetting, this.weather);
    this.aiCompound = bestTyre(this.weather);

    // Grand Prix: nineteen rivals line up in grid slots 0..18 and the player
    // starts P20. Cruise and Time Attack are solo sessions (no traffic).
    const mateSpec = teammateOf(playerCar.id);
    const rivals =
      this.mode === 'gp'
        ? rivalCars(playerCar.id).sort((a, b) => b.pace - a.pace || a.car.id.localeCompare(b.car.id))
        : [];
    const entries = [];
    rivals.forEach((r, i) => {
      const physics = new VehiclePhysics(carPhysicsConfig(r.car));
      entries.push(
        createEntry({
          id: `rival-${i}`,
          isPlayer: false,
          car: r.car,
          physics,
          track,
          gridPos: i,
          pace: r.pace,
          laneBase: laneForGrid(i),
          compound: this.aiCompound,
          isTeammate: !!(mateSpec && r.car.id === mateSpec.id),
        }),
      );
    });
    const playerPhysics = new VehiclePhysics(carPhysicsConfig(playerCar));
    const player = createEntry({
      id: 'player',
      isPlayer: true,
      car: playerCar,
      physics: playerPhysics,
      track,
      gridPos: rivals.length,
      pace: 1,
      laneBase: 0,
      compound: this.playerTyre.id,
    });
    entries.push(player);
    this.entries = entries;
    this.player = player;
    this.playerTeammate = entries.find((e) => e.isTeammate) || null;
    this.teammateForm = 0;
    this._formRatio = 1;
    this.rivals = entries.filter((e) => !e.isPlayer);
    this.timer = new LapTimer({ totalLaps: this.totalLaps, mode: this.mode });
    this.timer.resync(player.index);
    this.playerIndex = entries.indexOf(player);
    this.lastPlace = player.place;
    // Stable initial order on the grid.
    for (const e of entries) e.progress = e.s;
    this.results = null;
  }

  /** Current speed profile target at the player's position (m/s), handy for HUD/AI hints. */
  targetSpeedAt(index) {
    return this.profile.vLim[this.track.wrapIndex(index)];
  }

  /**
   * Advance the session by dt seconds.
   * @param {number} dt
   * @param {{steer?:number, throttle?:number, brake?:number, boost?:number, drs?:number}} input
   * @returns {Array<object>} events emitted during this step
   */
  update(dt, input = {}) {
    const events = [];
    if (this.phase === 'finished') return events;

    if (this.phase === 'countdown') {
      const prev = this.lights;
      this.countdown = Math.max(0, this.countdown - dt);
      this.lights =
        this.countdown > 0
          ? Math.min(COUNTDOWN_LIGHTS, Math.floor((COUNTDOWN_TIME - this.countdown) / LIGHT_INTERVAL) + 1)
          : 0;
      if (this.lights !== prev) events.push({ type: 'light', count: this.lights });
      if (this.countdown > 0) return events;
      this.phase = 'racing';
      this.timer.start();
      for (const e of this.entries) {
        e.lapStartTime = 0;
        e.lastCrossTime = -100;
      }
      events.push({ type: 'go' });
    }

    this.time += dt;

    const pe = this.player;
    const px = pe.physics.x;
    const pz = pe.physics.z;
    this._stepPlayer(dt, input, events);
    const moved = Math.hypot(pe.physics.x - px, pe.physics.z - pz);
    if (Number.isFinite(moved) && moved < 100 * dt + 1) pe.distKm = (pe.distKm || 0) + moved / 1000;
    this._updateTeamForm(pe, moved, dt);
    for (const e of this.rivals) this._stepAI(e, dt, events);
    if (this.phase === 'finished') return events;

    // Car-to-car contact, then make sure nobody was shoved through a barrier.
    const { playerImpact } = resolveField(this.entries, this.playerIndex);
    if (playerImpact > 1.2) events.push({ type: 'bump', impact: playerImpact });
    for (const e of this.entries) {
      const w = resolveWalls(e.physics, this.track, e.index);
      if (w) {
        if (w.hit && e.isPlayer) events.push({ type: 'wall', entry: e, impact: w.impact, side: w.side });
        e.index = w.index;
        e.s = w.s;
        e.lateral = w.lateral;
      }
    }

    this._updateStandings(events);
    return events;
  }

  /**
   * Team-mate coordination: a smooth measure of how well the player is driving
   * (pace vs. the reference lap) lifts or holds back the sister car's target
   * pace, so a strong drive from you brings your team-mate forward with you.
   */
  _updateTeamForm(playerEntry, moved, dt) {
    const mate = this.playerTeammate;
    if (!mate) return;
    const t = playerEntry.physics.telemetry;
    const refSpeed = this.track.length / Math.max(30, this.circuit.targetLapS * 1.04);
    const ratio = t.speed > 4 && !t.reversing ? clamp(moved / Math.max(1e-4, refSpeed * dt), 0.55, 1.3) : 0.6;
    this._formRatio += (ratio - this._formRatio) * Math.min(1, dt / 5);
    this.teammateForm = clamp((this._formRatio - 1) * 4, -1, 1);
    mate.pace = mate.basePace * (1 + TEAMMATE_FORM_SWING * this.teammateForm);
  }

  _stepPlayer(dt, input, events) {
    const e = this.player;
    const p = e.physics;
    const tr = this.track;
    const loc = tr.locate(p.x, p.z, e.index, 10, 45);
    e.index = loc.index;
    e.s = loc.s;
    e.lateral = loc.lateral;
    const surf = tr.surfaceInput(loc.lateral);
    const inZone = !!tr.drsZone[loc.index];
    const autoDrs = this.settings?.gameplay?.autoDrs !== false;
    let throttleIn = clamp(Number(input.throttle ?? 0), 0, 1);
    let brakeIn = clamp(Number(input.brake ?? 0), 0, 1);
    let steerIn = clamp(Number(input.steer ?? 0), -1, 1);
    const drsInput = inZone ? (autoDrs ? 1 : input.drs ? 1 : 0) : 0;

    // Optional driving assists (Settings -> Gameplay -> Driving assists).
    // They only nudge the driver's own inputs using the same clean lap driver
    // the rivals use; the underlying physics model is untouched.
    const assists = this.settings?.assists || {};
    const steerAssist = clamp(Number(assists.steering ?? 0), 0, 1);
    const autoBrake = assists.autoBrake === true;
    const stability = assists.stability === true;
    const prevT = p.telemetry;
    e.assistsActive = false;
    if ((steerAssist > 0.001 || autoBrake || stability) && !prevT.reversing && prevT.vLong > -1.0) {
      const ai = this.aiInput(e, dt);
      if (autoBrake && ai.brake > brakeIn) {
        // Only slow the car down when the corner needs more braking than the
        // driver is giving; lift the throttle while the assist brakes.
        brakeIn = clamp(ai.brake, 0, 1);
        if (ai.brake > 0.05) throttleIn = Math.min(throttleIn, ai.throttle);
        e.assistsActive = true;
      }
      if (steerAssist > 0.001) {
        steerIn = steerIn * (1 - steerAssist) + ai.steer * steerAssist;
        e.assistsActive = true;
      }
      if (stability) {
        const slip = Math.abs(prevT.slipDeg || 0);
        if (slip > 8 && prevT.speed > 5) {
          const k = clamp((slip - 8) / 16, 0, 0.7);
          throttleIn *= 1 - k;
          steerIn = steerIn * (1 - k) + ai.steer * k;
          e.assistsActive = true;
        }
        if (prevT.wheelspin) {
          throttleIn = Math.min(throttleIn, 0.6);
          e.assistsActive = true;
        }
        if (prevT.lockup) {
          brakeIn = Math.min(brakeIn, 0.65);
          e.assistsActive = true;
        }
      }
    }

    const gripMult = tyreGrip(this.weather, e.compound, e.distKm);
    p.step(
      {
        throttle: throttleIn,
        brake: brakeIn,
        steer: steerIn,
        boost: input.boost ? 1 : 0,
        drs: drsInput,
        grip: surf.grip * gripMult,
        drag: surf.drag * (1 + 0.05 * this.weather.wetness),
      },
      dt,
    );
    e.throttle = throttleIn;
    e.brake = brakeIn;
    e.steerInput = steerIn;
    e.drsAvailable = inZone && !p.telemetry.reversing;
    e.drsActive = p.telemetry.drsActive;
    e.boostActive = p.telemetry.boostActive;

    const w = resolveWalls(p, tr, loc.index);
    if (w) {
      if (w.hit) events.push({ type: 'wall', entry: e, impact: w.impact, side: w.side });
      e.index = w.index;
      e.s = w.s;
      e.lateral = w.lateral;
    }

    const a = Math.abs(e.lateral);
    e.offTrack = a > tr.halfWidth + tr.kerbWidth;
    e.onKerb = a > tr.halfWidth && !e.offTrack;
    e.surface = surf.surface.type;
    const t = p.telemetry;
    e.topSpeed = Math.max(e.topSpeed, t.speed);

    // Wrong-way detection (only when actually driving the wrong direction).
    const align = Math.cos(p.yaw - tr.yaw[e.index]);
    if (align < -0.15 && t.speed > 4 && t.vLong > 0) e.wrongTimer += dt;
    else e.wrongTimer = Math.max(0, e.wrongTimer - dt * 2.5);
    const wasWrong = e.wrongWay;
    e.wrongWay = e.wrongTimer > 1.2;
    if (e.wrongWay !== wasWrong) events.push({ type: 'wrongway', on: e.wrongWay });

    // Lap timing across the start/finish line.
    const tev = this.timer.tick(dt, { index: e.index, n: tr.n, forward: align > 0.2 && t.vLong > -0.5 });
    e.crossings = this.timer.crossings;
    for (const ev of tev) {
      if (ev.type === 'lap') {
        e.lapsDone = this.timer.lapsDone;
        e.lastLap = this.timer.lastLap;
        e.bestLap = this.timer.bestLap;
        e.laps = this.timer.laps;
        events.push({ ...ev, entry: e });
        if (ev.final && this.mode !== 'cruise') {
          const res = this._finishRace();
          events.push({ type: 'finish', results: res });
        }
      }
    }
  }

  /**
   * Compute the AI driver's control inputs for any entry (rivals use it every
   * step; tests and the optional "demo lap" use it for the player too).
   * Returns { throttle, brake, steer, boost, drs }.
   */
  aiInput(e, dt) {
    const p = e.physics;
    const tr = this.track;
    const n = tr.n;
    const loc = tr.locate(p.x, p.z, e.index, 6, 14);
    const idx = loc.index;
    const v = p.telemetry.speed;
    const yt = tr.yaw[idx];
    const rx = tr.rx[idx];
    const rz = tr.rz[idx];
    const half = tr.halfWidth;
    const laneLimit = Math.max(0.5, half - 1.35);

    // Traffic awareness: pick a lane away from slower cars ahead and lift if close.
    let desiredLane = e.laneBase;
    const wx = this.weather;
    let targetV = this.profile.vLim[idx] * e.pace * wx.aiPace * compoundPace(e.compound, wx);
    if (!e.isPlayer) {
      for (const o of this.entries) {
        if (o === e) continue;
        let gap = o.s - loc.s;
        if (gap < -tr.length / 2) gap += tr.length;
        if (gap > tr.length / 2) gap -= tr.length;
        if (gap <= 0.5 || gap > 28) continue;
        const dLat = o.lateral - loc.lateral;
        const oSpeed = o.physics.telemetry.speed;
        if (Math.abs(dLat) < 2.5) {
          const side = dLat >= 0 ? -1 : 1;
          desiredLane = clamp(o.lateral + side * 2.7, -laneLimit, laneLimit);
          if (gap < 12) targetV = Math.min(targetV, Math.max(5, oSpeed + (gap - 6) * 0.55));
          if (gap < 7) targetV = Math.min(targetV, Math.max(4, oSpeed - 0.4));
        }
      }
    }
    e.laneTarget = moveToward(e.laneTarget, desiredLane, 2.2 * dt);
    const targetLat = clamp(tr.latLine[idx] + e.laneTarget, -laneLimit, laneLimit);
    const lx = tr.x[idx] + rx * targetLat;
    const lz = tr.z[idx] + rz * targetLat;
    const eLat = (p.x - lx) * rx + (p.z - lz) * rz;

    // Slow down if off line or off track.
    const aLat = Math.abs(loc.lateral);
    if (aLat > half + 0.4) targetV = Math.min(targetV, Math.max(9, targetV * 0.82));
    if (Math.abs(eLat) > 2.2) targetV = Math.min(targetV, Math.max(8, targetV * 0.86));

    let throttle;
    let brake;
    if (v > targetV + 1.0) {
      brake = Math.min(1, (v - targetV) * 0.35 + 0.3);
      throttle = 0;
    } else if (v > targetV - 0.5) {
      brake = 0;
      throttle = 0.35;
    } else {
      brake = 0;
      throttle = Math.min(1, 0.55 + (targetV - v) * 0.15);
    }

    // Stanley-style steering with curvature feed-forward limited by ability at speed.
    const eHead = wrapAngle(p.yaw - yt);
    const falloff = Math.min(Math.abs(v) / p.speedHalf, 4.0);
    const maxAngle = p.baseAngle + (p.maxAngle - p.baseAngle) / (1.0 + falloff ** p.speedExp);
    const kmaxV = envelopeKmaxAt(this.envelope, v);
    const ratioK = clamp(tr.curv[idx] / Math.max(kmaxV, 1e-4), -1.2, 1.2);
    const ff = maxAngle * 0.96 * ratioK;
    const delta = ff + 0.85 * eHead - Math.atan((1.3 * eLat) / Math.max(v, 5.0));
    const steer = clamp(delta / maxAngle, -1, 1);

    // ERS and DRS on detected straights.
    const straight = !!tr.drsZone[idx] && Math.abs(tr.curv[(idx + 30) % n]) < 0.0026;
    const boost = straight && throttle > 0.85 && p.ers > 0.08 && v > 18 ? 1 : 0;
    const drs = straight && v > 18 ? 1 : 0;
    return { throttle, brake, steer, boost, drs, index: idx, loc };
  }

  _stepAI(e, dt, events) {
    const p = e.physics;
    const tr = this.track;
    const n = tr.n;
    const { throttle, brake, steer, boost, drs, index: idx, loc } = this.aiInput(e, dt);
    const half = tr.halfWidth;
    const surf = tr.surfaceInput(loc.lateral);
    const wx = this.weather;
    const gripMult = tyreGrip(wx, e.compound, e.distKm);
    const ax = p.x;
    const az = p.z;
    p.step(
      { throttle, brake, steer, boost, drs, grip: surf.grip * gripMult, drag: surf.drag * (1 + 0.05 * wx.wetness) },
      dt,
    );
    const moved = Math.hypot(p.x - ax, p.z - az);
    if (Number.isFinite(moved) && moved < 100 * dt + 1) e.distKm = (e.distKm || 0) + moved / 1000;

    const w = resolveWalls(p, tr, idx);
    e.index = w ? w.index : idx;
    e.s = w ? w.s : loc.s;
    e.lateral = w ? w.lateral : loc.lateral;

    const a = Math.abs(e.lateral);
    e.offTrack = a > half + tr.kerbWidth;
    e.onKerb = a > half && !e.offTrack;
    e.surface = surf.surface.type;
    e.drsAvailable = !!tr.drsZone[e.index];
    e.drsActive = p.telemetry.drsActive;
    e.boostActive = p.telemetry.boostActive;
    e.topSpeed = Math.max(e.topSpeed, p.telemetry.speed);

    // Lap crossing for AI cars (same rule as the player's timer).
    const t = p.telemetry;
    const align = Math.cos(p.yaw - tr.yaw[e.index]);
    const forward = align > 0.2 && t.vLong > -0.5;
    if (
      forward &&
      !e.finished &&
      e.prevIndex >= n * 0.9 &&
      e.index <= n * 0.1 &&
      this.time - e.lastCrossTime > 4
    ) {
      e.crossings += 1;
      e.lastCrossTime = this.time;
      if (e.crossings >= 2) {
        e.lapsDone += 1;
        const lapTime = this.time - e.lapStartTime;
        e.lapStartTime = this.time;
        e.lastLap = lapTime;
        if (e.bestLap == null || lapTime < e.bestLap) e.bestLap = lapTime;
        e.laps.push(lapTime);
        if (this.totalLaps !== Infinity && e.lapsDone >= this.totalLaps) {
          e.finished = true;
          e.finishTime = this.time;
        }
      }
    }
    e.prevIndex = e.index;
  }

  _updateStandings(events) {
    const L = this.track.length;
    for (const e of this.entries) {
      e.progress = e.crossings * L + e.s;
    }
    const sorted = [...this.entries].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      return b.progress - a.progress;
    });
    for (let i = 0; i < sorted.length; i++) sorted[i].place = i + 1;
    const pl = this.player.place;
    if (pl !== this.lastPlace) {
      events.push({ type: 'place', place: pl, previous: this.lastPlace });
      this.lastPlace = pl;
    }
  }

  _finishRace() {
    const L = this.track.length;
    const timer = this.timer;
    this.player.lapsDone = timer.lapsDone;
    this.player.finished = true;
    this.player.finishTime = timer.time;
    this.player.bestLap = timer.bestLap;
    this.player.lastLap = timer.lastLap;
    this.player.laps = timer.laps;
    this.phase = 'finished';

    const finished = this.entries.filter((e) => e.finished).sort((a, b) => a.finishTime - b.finishTime);
    const running = this.entries.filter((e) => !e.finished).sort((a, b) => b.progress - a.progress);
    const order = [...finished, ...running];
    const avgSpeed = this.time > 8 ? clamp((this.totalLaps * L) / this.time, 12, 95) : 30;
    const standings = order.map((e, i) => {
      let estTime = e.finishTime;
      if (estTime == null) {
        const remaining = Math.max(0, (this.totalLaps - e.lapsDone) * L - e.s);
        estTime = this.time + remaining / Math.max(avgSpeed * e.pace, 12);
      }
      return {
        place: i + 1,
        entryId: e.id,
        isPlayer: e.isPlayer,
        name: e.driver.name,
        code: e.driver.code,
        number: e.driver.number,
        flag: e.driver.flag,
        team: e.team,
        carId: e.car.id,
        color: e.car.colors.primary,
        lapsDone: e.lapsDone,
        bestLap: e.bestLap,
        time: estTime,
        gapToWinner: 0,
        grid: e.gridPos + 1,
        finished: e.finished,
        isTeammate: e.isTeammate,
        compound: e.compound,
      };
    });
    // Guarantee a proper winner reference time for gaps.
    const winnerTime = standings[0].time;
    for (const s of standings) s.gapToWinner = s.place === 1 ? 0 : Math.max(0, s.time - winnerTime);

    const playerRow = standings.find((s) => s.isPlayer);
    const mateEntry = this.playerTeammate;
    const mateRow = mateEntry ? standings.find((s) => s.isTeammate) : null;
    const results = {
      mode: this.mode,
      circuitId: this.circuit.id,
      circuitName: this.circuit.name,
      circuitFlag: this.circuit.flag,
      carId: this.player.car.id,
      driver: this.player.driver.name,
      team: this.player.team,
      totalLaps: this.totalLaps,
      position: playerRow.place,
      gridSize: this.entries.length,
      totalTime: timer.time,
      bestLap: timer.bestLap,
      lastLap: timer.lastLap,
      laps: [...timer.laps],
      topSpeedKmh: Math.round(this.player.topSpeed * 3.6),
      medal: this.mode === 'timeattack' ? medalFor(timer.bestLap, this.track) : null,
      targetLap: this.track.targetLapS,
      weatherId: this.weather.id,
      weatherLabel: this.weather.label,
      weatherIcon: this.weather.icon,
      wetness: this.weather.wetness,
      tyreId: this.player.compound,
      tyreLabel: TYRES[this.player.compound]?.label || this.player.compound,
      tyreShort: TYRES[this.player.compound]?.short || '',
      tyreColor: TYRES[this.player.compound]?.color || '#ffd400',
      teammate: mateRow
        ? {
            code: mateRow.code,
            name: mateRow.name,
            place: mateRow.place,
            lapsDone: mateRow.lapsDone,
            bestLap: mateRow.bestLap,
            finished: mateRow.finished,
          }
        : null,
      teammateForm: this.teammateForm,
      standings,
    };
    this.results = results;
    return results;
  }

  /**
   * Put the player's car back on the centreline at the nearest point, facing
   * the right way. Never ends the race; used by the "recover car" button.
   */
  resetPlayer() {
    if (this.phase === 'finished') return;
    const tr = this.track;
    const e = this.player;
    const p = e.physics;
    let loc = tr.locate(p.x, p.z, e.index, 30, 30);
    if (Math.abs(loc.lateral) > tr.barrier + 6) loc = tr.locate(p.x, p.z, -1, 0, 0);
    const lat = clamp(loc.lateral, -tr.halfWidth * 0.5, tr.halfWidth * 0.5);
    const pos = tr.point(loc.index, lat);
    p.reset(pos.x, pos.z, pos.yaw, 0);
    e.index = loc.index;
    e.s = loc.s;
    e.lateral = lat;
    e.wrongTimer = 0;
    e.wrongWay = false;
    e.prevIndex = loc.index;
    this.timer.resync(loc.index);
    this.placeTimer = 0;
  }
}
