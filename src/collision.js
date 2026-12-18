// Collision helpers for Apex GP.
//
// There is no game over: barriers push and bounce the car back onto the
// circuit (losing some speed), and cars nudge each other apart.

export const WALL_CLEARANCE = 0.95; // distance from centreline where the body touches the barrier
export const CAR_HALF_WIDTH = 1.0;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

/**
 * Keep a car inside the circuit barriers.
 * Works on any object with x, z, vx, vz, omega (and optionally yaw).
 * Returns { hit, impact, lateral, limit, index, s } or null when no wall exists.
 */
export function resolveWalls(state, track, hint = -1) {
  if (!track || !track.barrier) return null;
  let loc = track.locate(state.x, state.z, hint);
  const limit = Math.max(track.halfWidth + 0.8, track.barrier - WALL_CLEARANCE);
  const lat = loc.lateral;
  if (Math.abs(lat) <= limit) return { hit: false, impact: 0, lateral: lat, limit, index: loc.index, s: loc.s, y: loc.y };

  const side = Math.sign(lat); // +1 right wall, -1 left wall
  const rx = track.rx[loc.index];
  const rz = track.rz[loc.index];
  const over = Math.abs(lat) - limit;

  // Push back inside the barrier.
  state.x -= rx * side * over;
  state.z -= rz * side * over;

  // Outward normal = side * right vector.
  const nx = rx * side;
  const nz = rz * side;
  const vn = state.vx * nx + state.vz * nz;
  let impact = 0;
  if (vn > 0) {
    impact = vn;
    // Remove most of the outward velocity (soft bounce) and scrub a little speed.
    const restitution = 0.22;
    state.vx -= nx * vn * (1 + restitution);
    state.vz -= nz * vn * (1 + restitution);
    const scrub = clamp(0.06 + vn * 0.012, 0.06, 0.3);
    state.vx *= 1 - scrub;
    state.vz *= 1 - scrub;
    state.omega *= 0.6;
  }

  loc = track.locate(state.x, state.z, loc.index);
  return {
    hit: impact > 0.4,
    impact,
    lateral: loc.lateral,
    limit,
    index: loc.index,
    s: loc.s,
    y: loc.y,
    side,
  };
}

/** Push two overlapping cars apart, transferring a bit of momentum. */
export function resolveCarPair(a, b, minDist = 2.6) {
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  const d2 = dx * dx + dz * dz;
  if (d2 >= minDist * minDist || d2 < 1e-8) return 0;
  const d = Math.sqrt(d2);
  const nx = dx / d;
  const nz = dz / d;
  const overlap = minDist - d;
  // Positional correction: split by inverse "mass" (we treat both as equal).
  const push = overlap * 0.5 + 0.005;
  a.x -= nx * push;
  a.z -= nz * push;
  b.x += nx * push;
  b.z += nz * push;

  const rvx = b.vx - a.vx;
  const rvz = b.vz - a.vz;
  const vn = rvx * nx + rvz * nz;
  if (vn >= 0) return 0; // separating
  const impulse = -(1 + 0.25) * vn * 0.5;
  a.vx -= nx * impulse;
  a.vz -= nz * impulse;
  b.vx += nx * impulse;
  b.vz += nz * impulse;
  a.omega *= 0.9;
  b.omega *= 0.9;
  return -vn;
}

/** Resolve the player and all rivals pairwise. Returns the biggest impact. */
export function resolveField(entries, playerIndex = 0) {
  let maxImpact = 0;
  let playerImpact = 0;
  for (let i = 0; i < entries.length; i++) {
    for (let j = i + 1; j < entries.length; j++) {
      const imp = resolveCarPair(entries[i].physics, entries[j].physics);
      if (imp > maxImpact) maxImpact = imp;
      if (imp > 0 && (i === playerIndex || j === playerIndex)) playerImpact = Math.max(playerImpact, imp);
    }
  }
  return { maxImpact, playerImpact };
}
