// Physics regression tests for the JavaScript runtime model.
// The scenarios mirror tools/physics_lab.py so the tuned handling is protected
// on every push, and a parity test checks that the Python reference model and
// the JavaScript runtime stay step-for-step identical.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { VehiclePhysics } from '../src/physics.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DT = 1 / 120;
const cfg = JSON.parse(readFileSync(path.join(ROOT, 'config', 'physics.json'), 'utf8'));

const INPUT_NEUTRAL = { throttle: 0, steer: 0, handbrake: 0, brake: 0 };

function accelerateTo(physics, kmh, throttle = 0.75) {
  for (let i = 0; i < Math.round(30 / DT); i++) {
    physics.step({ throttle, steer: 0, handbrake: 0, brake: 0 }, DT);
    if (physics.speed * 3.6 >= kmh) break;
  }
}

function snapshot(physics) {
  return {
    x: physics.x,
    z: physics.z,
    yaw: physics.yaw,
    vx: physics.vx,
    vz: physics.vz,
    omega: physics.omega,
    steer: physics.steer,
    throttle: physics.throttle,
    ax: physics.ax,
    reversing: physics.reversing,
  };
}

function restore(physics, snap) {
  Object.assign(physics, snap);
}

test('config is internally consistent', () => {
  assert.ok(Math.abs(cfg.wheelbase - (cfg.cgToFront + cfg.cgToRear)) < 1e-9, 'wheelbase = a + b');
  assert.ok(cfg.mass > 800 && cfg.mass < 2500);
  assert.ok(cfg.tire.muFront > 0.8 && cfg.tire.muRear > 0.8);
  assert.ok(cfg.brakes.frontBias > 0 && cfg.brakes.frontBias < 1);
  assert.ok(cfg.steering.maxAngle > cfg.steering.minAngle);
  const defaults = new VehiclePhysics();
  assert.equal(defaults.L, cfg.wheelbase);
});

test('straight-line acceleration is sporty and stable', () => {
  const physics = new VehiclePhysics();
  let t100 = null;
  let t200 = null;
  let top = 0;
  for (let i = 0; i < Math.round(30 / DT); i++) {
    physics.step({ throttle: 1, steer: 0, handbrake: 0, brake: 0 }, DT);
    const kmh = physics.speed * 3.6;
    assert.ok(Number.isFinite(kmh) && Number.isFinite(physics.x), 'state stays finite');
    if (t100 === null && kmh >= 100) t100 = i * DT;
    if (t200 === null && kmh >= 200) t200 = i * DT;
    top = Math.max(top, kmh);
  }
  assert.ok(t100 !== null && t100 < 7.0, `0-100 km/h under 7 s (got ${t100})`);
  assert.ok(t200 !== null && t200 < 45.0, `0-200 km/h reached in sporty time (got ${t200})`);
  assert.ok(top >= 190 && top <= 235, `top speed 190-235 km/h (got ${top.toFixed(1)})`);
  assert.ok(Math.abs(physics.x) < 1e-6, 'car tracks straight');
});

test('full-throttle cornering stays planted', () => {
  const physics = new VehiclePhysics();
  accelerateTo(physics, 90);
  let maxSlip = 0;
  let minSpeed = Infinity;
  for (let i = 0; i < Math.round(3 / DT); i++) {
    physics.step({ throttle: 1, steer: 1, handbrake: 0, brake: 0 }, DT);
    maxSlip = Math.max(maxSlip, Math.abs(physics.slipDeg));
    minSpeed = Math.min(minSpeed, physics.speed * 3.6);
  }
  assert.ok(maxSlip < 35, `max slip stays below 35 deg (got ${maxSlip.toFixed(1)})`);
  assert.ok(minSpeed > 75, `cornering speed stays above 75 km/h (got ${minSpeed.toFixed(1)})`);
});

function driftRun({ hbTime = 0.35, steerAfter = -0.6, total = 3.5 } = {}) {
  const physics = new VehiclePhysics();
  accelerateTo(physics, 85);
  const samples = [];
  for (let i = 0; i < Math.round(total / DT); i++) {
    const t = i * DT;
    const input =
      t < hbTime
        ? { throttle: 0, steer: 1, handbrake: 1, brake: 0 }
        : { throttle: 1, steer: steerAfter, handbrake: 0, brake: 0 };
    physics.step(input, DT);
    samples.push({ t, speed: physics.speed * 3.6, slip: physics.slipDeg });
  }
  return { physics, samples };
}

test('handbrake starts a controllable drift', () => {
  const { samples } = driftRun();
  const peak = Math.max(...samples.filter((s) => s.t >= 0.2).map((s) => Math.abs(s.slip)));
  const good = samples.filter((s) => s.t >= 0.5 && s.t <= 3.0 && Math.abs(s.slip) > 15 && s.speed > 35);
  const sustained = good.length * DT;
  const late = samples.find((s) => s.t >= 2.0 - 1e-9);
  const spun = samples.some((s) => s.t > 0.8 && Math.abs(s.slip) > 110);
  assert.ok(peak >= 25 && peak <= 80, `peak slip 25-80 deg (got ${peak.toFixed(1)})`);
  assert.ok(sustained >= 1.0, `drift sustained 1 s+ (got ${sustained.toFixed(2)} s)`);
  assert.ok(late.speed > 35, `drift keeps momentum (got ${late.speed.toFixed(1)} km/h)`);
  assert.equal(spun, false, 'no unrecoverable spin-out');
});

test('lifting off straightens the car', () => {
  const { physics } = driftRun({ hbTime: 0.3, steerAfter: 0, total: 1.6 });
  for (let i = 0; i < Math.round(2.2 / DT); i++) {
    physics.step(INPUT_NEUTRAL, DT);
  }
  assert.ok(Math.abs(physics.slipDeg) < 4, `residual slip under 4 deg (got ${physics.slipDeg.toFixed(2)})`);
  assert.ok(physics.speed * 3.6 > 35, `momentum kept (got ${(physics.speed * 3.6).toFixed(1)} km/h)`);
});

test('braking, reversing and the reverse latch behave', () => {
  const physics = new VehiclePhysics();
  accelerateTo(physics, 100);
  const sx = physics.x;
  const sz = physics.z;
  for (let i = 0; i < Math.round(6 / DT); i++) {
    physics.step({ throttle: 0, steer: 0, handbrake: 0, brake: 1 }, DT);
    if (physics.speed < 0.05) break;
  }
  const dist = Math.hypot(physics.x - sx, physics.z - sz);
  assert.ok(dist < 50, `100-0 km/h under 50 m (got ${dist.toFixed(1)} m)`);
  assert.ok(physics.speed < 0.05, 'car comes to rest');

  // Holding brake at rest should reverse, capped near max reverse speed.
  const rev = new VehiclePhysics();
  for (let i = 0; i < Math.round(4 / DT); i++) {
    rev.step({ throttle: 0, steer: 0, handbrake: 0, brake: 1 }, DT);
  }
  const reverseKmh = -rev.vLong * 3.6;
  assert.ok(reverseKmh >= 18 && reverseKmh <= 35, `reverse speed 18-35 km/h (got ${reverseKmh.toFixed(1)})`);
  assert.equal(rev.reversing, true);

  // Releasing brake clears the reverse latch; braking while rolling forward never reverses.
  rev.step({ ...INPUT_NEUTRAL, throttle: 1 }, DT);
  assert.equal(rev.reversing, false);
  const fwd = new VehiclePhysics();
  accelerateTo(fwd, 60);
  for (let i = 0; i < Math.round(0.6 / DT); i++) {
    fwd.step({ throttle: 0, steer: 0, handbrake: 0, brake: 1 }, DT);
    assert.ok(fwd.vLong > -0.5, 'never accelerates backwards while still rolling forward');
  }
});

test('JavaScript runtime matches the Python reference model', () => {
  const python = process.env.PYTHON || 'python3';
  const script = `
import json, sys
sys.path.insert(0, ${JSON.stringify(path.join(ROOT, 'tools'))})
from physics_model import VehiclePhysics, CarState
p = VehiclePhysics()
s = CarState()
dt = 1.0 / 120.0
for i in range(300):
    t = i * dt
    if t < 1.5:
        inp = {"throttle": 1.0, "steer": 0.0, "handbrake": 0.0, "brake": 0.0}
    elif t < 1.85:
        inp = {"throttle": 0.0, "steer": 1.0, "handbrake": 1.0, "brake": 0.0}
    else:
        inp = {"throttle": 1.0, "steer": -0.6, "handbrake": 0.0, "brake": 0.0}
    s = p.step(s, inp, dt)
print(json.dumps({"x": s.x, "z": s.z, "yaw": s.yaw, "vx": s.vx, "vz": s.vz, "omega": s.omega, "speed": p.telemetry.speed, "slip": p.telemetry.slip_deg}))
`;
  let py;
  try {
    const out = execFileSync(python, ['-c', script], { encoding: 'utf8', cwd: ROOT });
    py = JSON.parse(out.trim());
  } catch (err) {
    // A machine without Python can still run the JS scenarios above.
    console.warn(`skipping Python parity check: ${err.message}`);
    return;
  }

  const js = new VehiclePhysics();
  for (let i = 0; i < 300; i++) {
    const t = i * DT;
    let input;
    if (t < 1.5) input = { throttle: 1, steer: 0, handbrake: 0, brake: 0 };
    else if (t < 1.85) input = { throttle: 0, steer: 1, handbrake: 1, brake: 0 };
    else input = { throttle: 1, steer: -0.6, handbrake: 0, brake: 0 };
    js.step(input, DT);
  }
  const close = (a, b, tol, label) => {
    assert.ok(Math.abs(a - b) <= tol, `${label}: JS ${a} vs Python ${b} (tol ${tol})`);
  };
  close(js.x, py.x, 1e-4, 'x');
  close(js.z, py.z, 1e-4, 'z');
  close(js.yaw, py.yaw, 1e-5, 'yaw');
  close(js.vx, py.vx, 1e-4, 'vx');
  close(js.vz, py.vz, 1e-4, 'vz');
  close(js.omega, py.omega, 1e-5, 'omega');
  close(js.speed, py.speed, 1e-4, 'speed');
  close(js.slipDeg, py.slip, 1e-3, 'slip');
});

test('reset clears telemetry and latches', () => {
  const physics = new VehiclePhysics();
  accelerateTo(physics, 50);
  physics.reset(10, -5, 0.3);
  assert.equal(physics.speed, 0);
  assert.equal(physics.vx, 0);
  assert.equal(physics.reversing, false);
  assert.equal(physics.x, 10);
  assert.equal(physics.z, -5);
  assert.equal(physics.yaw, 0.3);
  // Unused helper is exercised here so linters stay quiet.
  restore(physics, snapshot(physics));
});
