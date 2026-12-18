// Physics regression tests for the Apex GP runtime model (src/physics.js).
// Mirrors tools/physics_lab.py and checks that the Python reference model
// (tools/physics_model.py) and the JavaScript runtime stay step-for-step
// identical, including the steering-direction regression guard.

import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { VehiclePhysics, applyCarSetup } from '../src/physics.js';
import { CARS, carPhysicsConfig, carStats, carRating, rivalCars } from '../src/cars.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DT = 1 / 120;
const cfg = JSON.parse(readFileSync(path.join(ROOT, 'config', 'physics.json'), 'utf8'));

function drive(physics, seconds, input) {
  for (let i = 0; i < Math.round(seconds / DT); i++) physics.step(input, DT);
}
function accelerateTo(physics, kmh, throttle = 1, boost = 0) {
  for (let i = 0; i < Math.round(40 / DT); i++) {
    physics.step({ throttle, steer: 0, brake: 0, boost }, DT);
    if (physics.speed * 3.6 >= kmh) break;
  }
}

test('config is internally consistent', () => {
  assert.ok(Math.abs(cfg.wheelbase - (cfg.cgToFront + cfg.cgToRear)) < 1e-9, 'wheelbase = a + b');
  assert.ok(cfg.mass > 600 && cfg.mass < 1200, 'F1-ish mass');
  assert.equal(cfg.gearbox.ratios.length, 8);
  assert.ok(cfg.steering.maxAngle > cfg.steering.baseAngle);
  assert.ok(cfg.ers.powerW > 50000 && cfg.ers.capacityJ > 1e6);
  const defaults = new VehiclePhysics();
  assert.equal(defaults.L, cfg.wheelbase);
  assert.equal(defaults.gear, 1);
  assert.ok(Math.abs(defaults.ers - cfg.ers.startCharge) < 1e-9);
});

test('steering direction: right goes right, left goes left (v1 bug regression)', () => {
  // At yaw = 0 the nose points along -Z and world +X is the car's right.
  const right = new VehiclePhysics();
  accelerateTo(right, 60);
  const x0 = right.x;
  const yaw0 = right.yaw;
  drive(right, 1, { throttle: 0.5, steer: 1, brake: 0 });
  assert.ok(right.x - x0 > 0.5, `steer right moves toward +X (dx=${(right.x - x0).toFixed(2)})`);
  assert.ok(right.yaw - yaw0 < -0.05, `steer right turns clockwise (dyaw=${(right.yaw - yaw0).toFixed(3)})`);
  assert.ok(right.omega > 0, 'positive yaw rate = right turn');

  const left = new VehiclePhysics();
  accelerateTo(left, 60);
  const x1 = left.x;
  const yaw1 = left.yaw;
  drive(left, 1, { throttle: 0.5, steer: -1, brake: 0 });
  assert.ok(left.x - x1 < -0.5, 'steer left moves toward -X');
  assert.ok(left.yaw - yaw1 > 0.05, 'steer left turns anticlockwise');
});

test('straight-line acceleration, 8 gears and top speed', () => {
  const physics = new VehiclePhysics();
  let t100 = null;
  let t200 = null;
  let top = 0;
  const gears = new Set();
  for (let i = 0; i < Math.round(45 / DT); i++) {
    physics.step({ throttle: 1, steer: 0, brake: 0 }, DT);
    const kmh = physics.speed * 3.6;
    assert.ok(Number.isFinite(kmh) && Number.isFinite(physics.x) && Number.isFinite(physics.yaw));
    gears.add(physics.gear);
    if (t100 === null && kmh >= 100) t100 = i * DT;
    if (t200 === null && kmh >= 200) t200 = i * DT;
    top = Math.max(top, kmh);
  }
  assert.ok(t100 !== null && t100 >= 2.0 && t100 <= 3.5, `0-100 in 2.0-3.5 s (got ${t100})`);
  assert.ok(t200 !== null && t200 < 6.5, `0-200 under 6.5 s (got ${t200})`);
  assert.ok(top >= 300 && top <= 340, `top speed 300-340 km/h (got ${top.toFixed(1)})`);
  assert.deepEqual([...gears].sort((a, b) => a - b), [1, 2, 3, 4, 5, 6, 7, 8]);
  assert.ok(Math.abs(physics.x) < 1e-6, 'car tracks straight');
});

test('ERS boost and regeneration', () => {
  const physics = new VehiclePhysics();
  let top = 0;
  let t200 = null;
  for (let i = 0; i < Math.round(20 / DT); i++) {
    physics.step({ throttle: 1, steer: 0, brake: 0, boost: 1 }, DT);
    const kmh = physics.speed * 3.6;
    if (t200 === null && kmh >= 200) t200 = i * DT;
    top = Math.max(top, kmh);
  }
  assert.ok(t200 !== null && t200 < 5.6, `boosted 0-200 under 5.6 s (got ${t200})`);
  assert.ok(top > 340, `boosted top speed above 340 km/h (got ${top.toFixed(1)})`);
  assert.ok(physics.ers < 0.05, 'ERS charge drains under boost');
  const before = physics.ers;
  drive(physics, 2, { throttle: 0, steer: 0, brake: 1 });
  assert.ok(physics.ers > before + 0.02, 'ERS regenerates under braking');
});

test('DRS opens only when legal and adds top speed', () => {
  const tops = {};
  for (const drs of [0, 1]) {
    const physics = new VehiclePhysics();
    let top = 0;
    let active = false;
    for (let i = 0; i < Math.round(50 / DT); i++) {
      physics.step({ throttle: 1, steer: 0, brake: 0, drs }, DT);
      top = Math.max(top, physics.speed * 3.6);
      active = active || physics.drs;
    }
    tops[drs] = { top, active };
  }
  assert.ok(tops[1].active, 'DRS opens at speed on throttle');
  assert.ok(tops[1].top > tops[0].top + 8, `DRS adds speed (${tops[0].top.toFixed(1)} -> ${tops[1].top.toFixed(1)})`);

  const low = new VehiclePhysics();
  drive(low, 0.5, { throttle: 1, drs: 1 });
  assert.equal(low.drs, false, 'DRS shut at low speed');
  accelerateTo(low, 120);
  low.step({ throttle: 0, brake: 1, drs: 1, steer: 0 }, DT);
  assert.equal(low.drs, false, 'DRS shut under braking');
});

test('braking, reverse and coasting to rest', () => {
  for (const [startKmh, limit] of [[100, 25], [200, 75]]) {
    const physics = new VehiclePhysics();
    accelerateTo(physics, startKmh);
    const x0 = physics.x;
    const z0 = physics.z;
    for (let i = 0; i < Math.round(12 / DT); i++) {
      physics.step({ brake: 1, steer: 0, throttle: 0 }, DT);
      if (physics.speed < 0.2) break;
    }
    const dist = Math.hypot(physics.x - x0, physics.z - z0);
    assert.ok(dist < limit, `${startKmh}-0 stops within ${limit} m (got ${dist.toFixed(1)})`);
  }

  const rev = new VehiclePhysics();
  drive(rev, 4, { brake: 1, steer: 0, throttle: 0 });
  const revKmh = -rev.telemetry.vLong * 3.6;
  assert.ok(rev.telemetry.reversing && revKmh >= 10 && revKmh <= 36, `reverse works (${revKmh.toFixed(1)} km/h)`);
  rev.step({ throttle: 1, brake: 0, steer: 0 }, DT);
  assert.equal(rev.telemetry.reversing, false, 'throttle cancels reverse');

  const coast = new VehiclePhysics();
  accelerateTo(coast, 25);
  drive(coast, 8, { throttle: 0, brake: 0, steer: 0 });
  assert.ok(coast.speed < 0.2, `coasts to a stop (${coast.speed.toFixed(3)})`);
});

test('cornering is planted at every speed without spinning', () => {
  let worst = 0;
  for (const [target, steer, throttle] of [[8, 1, 0.8], [14, 1, 0.8], [22, 1, 0.9], [30, 0.7, 1], [40, 0.5, 1], [55, 0.4, 1], [70, 0.35, 1]]) {
    const physics = new VehiclePhysics();
    accelerateTo(physics, target * 3.6);
    for (let i = 0; i < Math.round(1.6 / DT); i++) {
      physics.step({ throttle, steer, brake: 0 }, DT);
      worst = Math.max(worst, Math.abs(physics.telemetry.slipDeg));
    }
  }
  assert.ok(worst < 20, `worst slip ${worst.toFixed(1)} deg stays under 20`);

  const brakeTurn = new VehiclePhysics();
  accelerateTo(brakeTurn, 100);
  let slip = 0;
  for (let i = 0; i < Math.round(1.2 / DT); i++) {
    brakeTurn.step({ brake: 0.85, steer: 1, throttle: 0 }, DT);
    slip = Math.max(slip, Math.abs(brakeTurn.telemetry.slipDeg));
  }
  assert.ok(slip < 20, `brake+steer slip ${slip.toFixed(1)} deg`);
});

test('surfaces modify grip and drag', () => {
  const corner = (grip, drag) => {
    const physics = new VehiclePhysics();
    accelerateTo(physics, 120);
    drive(physics, 0.8, { throttle: 0.6, steer: 0.8, brake: 0, grip, drag });
    return physics.speed * 3.6;
  };
  const asphalt = corner(1, 1);
  const grass = corner(0.6, 2);
  assert.ok(grass < asphalt - 5, `off-track slows the car (${asphalt.toFixed(1)} -> ${grass.toFixed(1)})`);

  const coast = (drag) => {
    const physics = new VehiclePhysics();
    accelerateTo(physics, 150);
    drive(physics, 2, { throttle: 0, steer: 0, brake: 0, drag });
    return physics.speed * 3.6;
  };
  assert.ok(coast(2) < coast(1) - 5, 'off-track drag slows the car more');
});

test('20 original cars with unique drivers and working setups', () => {
  assert.ok(CARS.length >= 20, 'at least 20 cars');
  assert.equal(new Set(CARS.map((c) => c.id)).size, CARS.length, 'unique ids');
  assert.equal(new Set(CARS.map((c) => c.driver.code)).size, CARS.length, 'unique driver codes');
  assert.equal(new Set(CARS.map((c) => c.driver.number)).size, CARS.length, 'unique numbers');
  const forbidden = /ferrari|mercedes|red bull|mclaren|aston|alpine|williams|haas|audi|sauber|cadillac|verstappen|hamilton|leclerc|norris|sainz|alonso|russell|antonelli|bearman|hadjar|lawson|ocon|hulkenberg|bortoleto|colapinto|gasly|albon|stroll|perez|bottas|zhou/i;
  for (const car of CARS) {
    assert.ok(!forbidden.test(car.team) && !forbidden.test(car.driver.name), `${car.id} uses original names`);
    assert.match(car.colors.primary, /^#[0-9a-f]{6}$/i);
    assert.ok(carRating(car) >= 70 && carRating(car) <= 95);
    const stats = carStats(car);
    assert.equal(stats.length, 5);
    const tuned = carPhysicsConfig(car);
    assert.ok(Math.abs(tuned.mass - cfg.mass * car.mods.weight) < 1e-9);
    const physics = new VehiclePhysics(tuned);
    let t100 = null;
    for (let i = 0; i < Math.round(10 / DT); i++) {
      physics.step({ throttle: 1, steer: 0, brake: 0 }, DT);
      if (physics.speed * 3.6 >= 100) { t100 = i * DT; break; }
    }
    assert.ok(t100 !== null && t100 >= 2.0 && t100 <= 3.8, `${car.id} 0-100 ${t100}`);
  }
  const rivals = rivalCars(CARS[0].id);
  assert.equal(rivals.length, 19);
  assert.ok(rivals.every((r) => r.car.id !== CARS[0].id));
  const applied = applyCarSetup(cfg, CARS[0]);
  assert.notEqual(applied, cfg, 'applyCarSetup returns a copy');
  assert.equal(cfg.mass, 800, 'base config untouched');
});

test('JavaScript runtime and Python reference model match step-for-step', () => {
  const script = `
import json, math, sys
sys.path.insert(0, 'tools')
from physics_model import VehiclePhysics, apply_car_setup, load_config
cfg = apply_car_setup(load_config(), {'mods': {'power': 1.02, 'grip': 0.99, 'aero': 1.01, 'brake': 1.01, 'weight': 0.995}})
physics = VehiclePhysics(cfg)
state = physics.initial_state()
DT = 1.0 / 120.0
out = []
for i in range(120 * 24):
    t = i * DT
    seg = (i // 120) % 12
    base = {
        0: {'throttle': 1.0}, 1: {'throttle': 1.0, 'steer': 0.3}, 2: {'throttle': 0.7, 'steer': 0.8, 'boost': 1.0},
        3: {'throttle': 0.5, 'steer': -0.6}, 4: {'brake': 0.8, 'steer': 0.2}, 5: {'brake': 1.0},
        6: {'throttle': 1.0, 'drs': 1.0, 'boost': 1.0}, 7: {'throttle': 1.0, 'drs': 1.0},
        8: {'throttle': 0.4, 'steer': -1.0, 'grip': 0.6, 'drag': 2.0}, 9: {'throttle': 1.0, 'steer': 1.0},
        10: {'throttle': 0.8, 'steer': -0.3}, 11: {'throttle': 0.2, 'steer': 0.5},
    }[seg]
    inp = dict(base)
    if 'steer' in inp:
        inp['steer'] = inp['steer'] * (0.6 + 0.4 * math.sin(t * 1.3))
    state = physics.step(state, inp, DT)
    if (i + 1) % 240 == 0:
        tel = physics.telemetry
        out.append([state.x, state.z, state.yaw, state.vx, state.vz, state.omega, state.steer, state.throttle,
                    state.gear, state.shift_timer, state.shift_cooldown, 1.0 if state.reversing else 0.0,
                    state.ers, state.rpm, state.ax, tel.speed, tel.slip_deg, tel.ers, tel.rpm, tel.gear,
                    1.0 if tel.drs_active else 0.0, 1.0 if tel.boost_active else 0.0, tel.fz_front, tel.fz_rear])
print(json.dumps(out))
`;
  const py = JSON.parse(execFileSync('python', ['-c', script], { cwd: ROOT, encoding: 'utf8' }));
  const physics = new VehiclePhysics(applyCarSetup(cfg, { mods: { power: 1.02, grip: 0.99, aero: 1.01, brake: 1.01, weight: 0.995 } }));
  const snaps = [];
  for (let i = 0; i < 120 * 24; i++) {
    const t = i * DT;
    const seg = Math.floor(i / 120) % 12;
    const bases = [
      { throttle: 1 }, { throttle: 1, steer: 0.3 }, { throttle: 0.7, steer: 0.8, boost: 1 },
      { throttle: 0.5, steer: -0.6 }, { brake: 0.8, steer: 0.2 }, { brake: 1 },
      { throttle: 1, drs: 1, boost: 1 }, { throttle: 1, drs: 1 },
      { throttle: 0.4, steer: -1, grip: 0.6, drag: 2 }, { throttle: 1, steer: 1 },
      { throttle: 0.8, steer: -0.3 }, { throttle: 0.2, steer: 0.5 },
    ];
    const inp = { ...bases[seg] };
    if (inp.steer !== undefined) inp.steer *= 0.6 + 0.4 * Math.sin(t * 1.3);
    physics.step(inp, DT);
    if ((i + 1) % 240 === 0) {
      const tel = physics.telemetry;
      snaps.push([physics.x, physics.z, physics.yaw, physics.vx, physics.vz, physics.omega, physics.steer, physics.throttle,
        physics.gear, physics.shiftTimer, physics.shiftCooldown, physics.reversing ? 1 : 0,
        physics.ers, physics.rpm, physics.ax, tel.speed, tel.slipDeg, tel.ers, tel.rpm, tel.gear,
        tel.drsActive ? 1 : 0, tel.boostActive ? 1 : 0, tel.fzFront, tel.fzRear]);
    }
  }
  assert.equal(py.length, snaps.length);
  for (let k = 0; k < py.length; k++) {
    for (let j = 0; j < py[k].length; j++) {
      const a = py[k][j];
      const b = snaps[k][j];
      const tol = 1e-7 * Math.max(1, Math.abs(a));
      assert.ok(Math.abs(a - b) <= tol, `step ${(k + 1) * 240} field ${j}: python=${a} js=${b}`);
    }
  }
});
