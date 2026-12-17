// Kerb / wall collision for the endless corridor.
//
// The player can roam the full asphalt width (ROAD.corridorHalf each side of
// the centreline). Touching the edge never ends the run: the wall pushes the
// car back, bounces it away, scrubs speed, kicks the nose toward the road and
// reports an impact so the caller can add sparks, shake, sound and spin.

import { ROAD } from './world.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const BOUNCE = 0.26;
const IMPACT_SCRUB = 0.028;
const YAW_KICK = 0.05;
const SCRAPE_LONG_DRAG = 1.35;
const SCRAPE_LAT_DRAG = 6.0;
const SCRAPE_ALIGN = 3.0;
const YAW_DAMP_ON_WALL = 4.0;
const CRASH_THRESHOLD = 2.0;

/**
 * Mutates `physics` if it is outside the drivable corridor, using the road
 * frame from `world.nearest()`.
 * @returns {{scraping:boolean, side:number, impact:number, crash:object|null, lateral:number}}
 */
export function resolveCorridor(physics, near, dt) {
  const side = near.lateral >= 0 ? 1 : -1;
  const lat = near.lateral;
  const limit = ROAD.corridorHalf;

  if (Math.abs(lat) <= limit) {
    return { scraping: false, side, impact: 0, crash: null, lateral: lat };
  }

  // Move the car centre back onto the wall line.
  const pen = Math.abs(lat) - limit;
  physics.x -= near.rx * side * pen;
  physics.z -= near.rz * side * pen;

  const { fx, fz, rx, rz } = near;
  let vL = physics.vx * fx + physics.vz * fz;
  let vR = physics.vx * rx + physics.vz * rz;
  const outward = vR * side;

  let impact = 0;
  let crash = null;
  if (outward > 0) {
    impact = outward;
    vR = -vR * BOUNCE;
    if (impact > 1.4) {
      vL *= Math.max(0.58, 1 - impact * IMPACT_SCRUB);
      // The wall shoves the nose back toward the road.
      physics.omega -= side * impact * YAW_KICK;
      const hitX = near.x + rx * side * (limit + 0.08);
      const hitZ = near.z + rz * side * (limit + 0.08);
      if (impact > CRASH_THRESHOLD) {
        crash = { impact, x: hitX, z: hitZ, vL, vR, side };
      }
    }
  }

  // Continuous scraping: scrub speed, bleed lateral velocity and straighten up.
  vL *= Math.max(0, 1 - SCRAPE_LONG_DRAG * dt);
  vR *= Math.max(0, 1 - SCRAPE_LAT_DRAG * dt);
  physics.vx = fx * vL + rx * vR;
  physics.vz = fz * vL + rz * vR;

  const dyaw = wrapAngle(near.yaw - physics.yaw);
  physics.yaw += clamp(dyaw, -1.2, 1.2) * SCRAPE_ALIGN * dt;
  physics.omega *= Math.max(0, 1 - YAW_DAMP_ON_WALL * dt);

  // Keep telemetry coherent for this frame's HUD/VFX/audio.
  physics.speed = Math.hypot(physics.vx, physics.vz);
  physics.vLong = vL;
  physics.vLat = vR;
  physics.slipAngle = Math.atan2(vR, Math.max(Math.abs(vL), 1e-3));
  physics.slipDeg = (physics.slipAngle * 180) / Math.PI;

  return { scraping: true, side, impact, crash, lateral: side * limit };
}
