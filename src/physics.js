// Formula 1 vehicle dynamics for Apex GP (v2).
//
// This is the runtime twin of tools/physics_model.py. Keep both files in sync:
// the test suite runs both models from the same inputs and checks they match.
//
// Planar rigid body at a fixed timestep with an 8-speed automatic gearbox,
// torque-curve engine, ERS hybrid boost/regen, DRS, aero downforce + drag,
// Pacejka-style lateral tyres with load sensitivity, friction-circle combined
// slip per axle, traction control / ABS style assists, speed-sensitive steering
// and reverse.
//
// Coordinate convention (matches Three.js and the chase camera):
//   * yaw is the car's rotation.y; the nose points along local -Z at yaw = 0,
//   * forward F = (-sin yaw, -cos yaw), right R = (cos yaw, -sin yaw),
//   * steering right (steer > 0) DECREASES yaw; omega is the right-turn rate,
//     so yaw(t + dt) = yaw(t) - omega * dt.

import physicsConfig from '../config/physics.json' with { type: 'json' };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const moveToward = (cur, target, maxDelta) =>
  Math.abs(target - cur) <= maxDelta ? target : cur + Math.sign(target - cur) * maxDelta;

function lerpCurve(curve, x) {
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [x0, y0] = curve[i - 1];
    const [x1, y1] = curve[i];
    if (x <= x1) {
      const t = x1 > x0 ? (x - x0) / (x1 - x0) : 0;
      return y0 + (y1 - y0) * t;
    }
  }
  return curve[curve.length - 1][1];
}

export function cloneConfig(cfg) {
  return JSON.parse(JSON.stringify(cfg));
}

/** Return a copy of the physics config with a car's performance modifiers applied. */
export function applyCarSetup(config, car) {
  const c = cloneConfig(config);
  const mods = (car && car.mods) || {};
  const power = Number(mods.power ?? 1);
  const grip = Number(mods.grip ?? 1);
  const aero = Number(mods.aero ?? 1);
  const brake = Number(mods.brake ?? 1);
  const weight = Number(mods.weight ?? 1);
  c.mass = Number(c.mass) * weight;
  c.yawInertia = Number(c.yawInertia) * weight;
  c.engine.peakTorque = Number(c.engine.peakTorque) * power;
  c.ers.powerW = Number(c.ers.powerW) * power;
  c.tyres.muFront = Number(c.tyres.muFront) * grip;
  c.tyres.muRear = Number(c.tyres.muRear) * grip;
  c.aero.downforceFront = Number(c.aero.downforceFront) * aero;
  c.aero.downforceRear = Number(c.aero.downforceRear) * aero;
  c.brakes.maxForceFront = Number(c.brakes.maxForceFront) * brake;
  c.brakes.maxForceRear = Number(c.brakes.maxForceRear) * brake;
  return c;
}

export function defaultTelemetry(cfg) {
  const ers = cfg?.ers?.startCharge ?? 0.85;
  const rpm = cfg?.engine?.idleRpm ?? 3800;
  return {
    speed: 0, vLong: 0, vLat: 0, slipDeg: 0, yawRate: 0, rpm, gear: 1, ers,
    boostActive: false, drsActive: false, shifting: false, wheelspin: false,
    lockup: false, reversing: false, steerAngle: 0, throttle: 0, brake: 0,
    fzFront: 0, fzRear: 0, fxTotal: 0, fyTotal: 0,
  };
}

export class VehiclePhysics {
  constructor(config = physicsConfig) {
    const c = config;
    this.cfg = c;
    this.m = Number(c.mass);
    this.g = Number(c.gravity);
    this.a = Number(c.cgToFront);
    this.b = Number(c.cgToRear);
    this.L = this.a + this.b;
    this.h = Number(c.cgHeight);
    this.Iz = Number(c.yawInertia);
    this.wheelR = Number(c.wheelRadius);

    this.ratios = c.gearbox.ratios.map((r) => Number(r) * Number(c.finalDrive));
    this.shiftUp = Number(c.gearbox.shiftUp);
    this.shiftDown = Number(c.gearbox.shiftDown);
    this.shiftTime = Number(c.gearbox.shiftTime);
    this.downshiftDelay = Number(c.gearbox.downshiftDelay);

    const e = c.engine;
    this.idleRpm = Number(e.idleRpm);
    this.maxRpm = Number(e.maxRpm);
    this.peakTorque = Number(e.peakTorque);
    this.efficiency = Number(e.efficiency);
    this.engineBrakeTorque = Number(e.engineBrakeTorque);
    this.torqueCurve = e.torqueCurve;

    const ers = c.ers;
    this.ersPower = Number(ers.powerW);
    this.ersCapacity = Number(ers.capacityJ);
    this.ersRegen = Number(ers.regenPowerW);
    this.ersMinSpeed = Number(ers.minSpeed);
    this.ersStart = Number(ers.startCharge ?? 0.85);

    const t = c.tyres;
    this.muF = Number(t.muFront);
    this.muR = Number(t.muRear);
    this.pacejkaB = Number(t.B);
    this.pacejkaC = Number(t.C);
    this.pacejkaE = Number(t.E ?? 0);
    this.loadSens = Number(t.loadSensitivity);
    this.rolling = Number(t.rollingResistance);

    const ae = c.aero;
    this.dfFront = Number(ae.downforceFront);
    this.dfRear = Number(ae.downforceRear);
    this.drag = Number(ae.drag);
    this.drsDrag = Number(ae.drsDragFactor);
    this.drsDfRear = Number(ae.drsRearDownforceFactor);

    const br = c.brakes;
    this.brakeFrontMax = Number(br.maxForceFront);
    this.brakeRearMax = Number(br.maxForceRear);

    const s = c.steering;
    this.maxAngle = Number(s.maxAngle);
    this.baseAngle = Number(s.baseAngle);
    this.speedHalf = Number(s.speedHalf);
    this.speedExp = Number(s.speedExp);
    this.steerRate = Number(s.steerRate);
    this.returnRate = Number(s.returnRate);
    this.yawDamping = Number(c.stability.yawDamping);

    const rv = c.reverse;
    this.reverseForce = Number(rv.forceN);
    this.reverseMax = Number(rv.maxSpeed);

    const ls = c.lowSpeed;
    this.slipFloor = Number(ls.floor);
    this.lowFade = Number(ls.fadeSpeed);
    this.stopSpeed = Number(ls.stopSpeed);

    const assists = c.assists || {};
    this.tcLimit = clamp(Number(assists.tractionControl ?? 1), 0.1, 1);
    this.absLimit = clamp(Number(assists.absLimit ?? 1), 0.1, 1);
    this.couplingFront = clamp(Number(assists.gripCouplingFront ?? 1), 0, 1);
    this.couplingRear = clamp(Number(assists.gripCouplingRear ?? 1), 0, 1);

    this.reset();
  }

  reset(x = 0, z = 0, yaw = 0, speed = 0) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = -Math.sin(yaw) * speed;
    this.vz = -Math.cos(yaw) * speed;
    this.omega = 0;
    this.steer = 0;
    this.throttle = 0;
    this.gear = 1;
    this.shiftTimer = 0;
    this.shiftCooldown = 0;
    this.reversing = false;
    this.ers = this.ersStart;
    this.drs = false;
    this.rpm = this.idleRpm;
    this.ax = 0;
    this.telemetry = defaultTelemetry(this.cfg);
    this.telemetry.rpm = this.rpm;
    return this;
  }

  setState(s = {}) {
    for (const k of ['x', 'z', 'yaw', 'vx', 'vz', 'omega', 'steer', 'throttle', 'gear', 'shiftTimer', 'shiftCooldown', 'ers', 'rpm', 'ax']) {
      if (s[k] !== undefined) this[k] = s[k];
    }
    if (s.reversing !== undefined) this.reversing = !!s.reversing;
    return this;
  }

  get speed() {
    return Math.hypot(this.vx, this.vz);
  }

  tireLateral(mu, fz, alpha) {
    const bA = this.pacejkaB * alpha;
    const x = bA - this.pacejkaE * (bA - Math.atan(bA));
    return -mu * fz * Math.sin(this.pacejkaC * Math.atan(x));
  }

  step(inp = {}, dt) {
    const throttleIn = clamp(Number(inp.throttle ?? 0), 0, 1);
    const brakeIn = clamp(Number(inp.brake ?? 0), 0, 1);
    const steerIn = clamp(Number(inp.steer ?? 0), -1, 1);
    const boostIn = Number(inp.boost ?? 0) > 0.5 ? 1 : 0;
    const drsIn = Number(inp.drs ?? 0) > 0.5 ? 1 : 0;
    const gripMul = clamp(Number(inp.grip ?? 1), 0.2, 1.5);
    const dragMul = clamp(Number(inp.drag ?? 1), 0.1, 4.0);

    // Heading frame: forward = nose, right = driver's right.
    const fx = -Math.sin(this.yaw);
    const fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const vLong = this.vx * fx + this.vz * fz;
    const vLat = this.vx * rx + this.vz * rz;
    const speed = Math.hypot(this.vx, this.vz);

    // Speed-sensitive steering limit with smoothing.
    const falloff = Math.min(Math.abs(vLong) / this.speedHalf, 4.0);
    const maxAngle = this.baseAngle + (this.maxAngle - this.baseAngle) / (1.0 + falloff ** this.speedExp);
    const targetSteer = steerIn * maxAngle;
    let steer = this.steer;
    if (Math.abs(targetSteer) > Math.abs(steer) && (targetSteer * steer >= 0 || Math.abs(steer) < 0.01)) {
      steer = moveToward(steer, targetSteer, this.steerRate * dt);
    } else {
      steer = moveToward(steer, targetSteer, this.returnRate * dt);
    }
    const throttle = moveToward(this.throttle, throttleIn, 6.0 * dt);

    // Automatic gearbox.
    let gear = Math.round(this.gear);
    let shiftTimer = Math.max(0, this.shiftTimer - dt);
    let shiftCooldown = Math.max(0, this.shiftCooldown - dt);
    let reversing = !!this.reversing;
    if (brakeIn <= 0.05 || throttleIn > 0.5) reversing = false;
    if (!reversing && brakeIn > 0.05 && speed < 1.0 && vLong <= 0.5) reversing = true;

    let ratio = this.ratios[Math.max(0, Math.min(this.ratios.length - 1, gear - 1))];
    let wheelRpm = (Math.abs(vLong) / this.wheelR) * ratio * 9.5493;
    let rpmVal;
    if (reversing) {
      rpmVal = this.idleRpm + brakeIn * 5500.0;
    } else if (wheelRpm < this.idleRpm) {
      rpmVal = this.idleRpm + throttle * (this.maxRpm - this.idleRpm) * 0.3 * (1.0 - wheelRpm / this.idleRpm);
    } else {
      rpmVal = wheelRpm;
    }
    let rpm = clamp(rpmVal, this.idleRpm, this.maxRpm);

    if (!reversing && shiftTimer <= 0.0) {
      if (gear < this.ratios.length && rpm >= this.maxRpm * this.shiftUp) {
        gear += 1;
        shiftTimer = this.shiftTime;
        shiftCooldown = Math.max(shiftCooldown, this.shiftTime + 0.04);
      } else if (gear > 1 && rpm <= this.maxRpm * this.shiftDown && shiftCooldown <= 0.0) {
        gear -= 1;
        shiftTimer = this.shiftTime;
        shiftCooldown = this.downshiftDelay;
      }
      ratio = this.ratios[Math.max(0, Math.min(this.ratios.length - 1, gear - 1))];
      wheelRpm = (Math.abs(vLong) / this.wheelR) * ratio * 9.5493;
      rpm = clamp(wheelRpm >= this.idleRpm ? wheelRpm : this.idleRpm, this.idleRpm, this.maxRpm);
    }
    const shifting = shiftTimer > 0.0;

    // Engine drive force.
    let driveForce = 0.0;
    let engineBrake = 0.0;
    const motionSign = vLong >= 0.0 ? 1.0 : -1.0;
    let ers = this.ers;
    let boostActive = false;
    if (reversing) {
      if (vLong > -this.reverseMax) {
        const revFactor = Math.max(0.0, 1.0 + vLong / this.reverseMax);
        driveForce = -brakeIn * this.reverseForce * revFactor;
      }
    } else {
      if (throttle > 0.0 && !shifting) {
        const torque = this.peakTorque * lerpCurve(this.torqueCurve, rpm / this.maxRpm) * throttle;
        driveForce = (torque * ratio * this.efficiency) / this.wheelR;
      }
      if (throttle < 0.05 && !shifting && speed > 0.3) {
        engineBrake = ((this.engineBrakeTorque * ratio * this.efficiency) / this.wheelR) * (1.0 - throttle);
      }
    }

    // ERS hybrid boost / regeneration.
    if (boostIn > 0.5 && !reversing && !shifting && throttle > 0.05 && ers > 0.003) {
      boostActive = true;
      ers = Math.max(0.0, ers - (this.ersPower * dt) / this.ersCapacity);
      driveForce += this.ersPower / Math.max(Math.abs(vLong), this.ersMinSpeed);
    } else if (!reversing && speed > this.ersMinSpeed) {
      if (brakeIn > 0.05) {
        ers += (this.ersRegen * brakeIn * dt) / this.ersCapacity;
      } else if (throttleIn < 0.05) {
        ers += (0.4 * this.ersRegen * dt) / this.ersCapacity;
      }
    }
    ers = clamp(ers, 0.0, 1.0);

    // DRS: main.js gates it to straights; here only the physical preconditions.
    const drsActive = !!(
      drsIn > 0.5 && !reversing && vLong > 10.0 && throttle > 0.2 && brakeIn < 0.05 && Math.abs(steerIn) < 0.5
    );

    // Brakes.
    let brakeFront = 0.0;
    let brakeRear = 0.0;
    if (brakeIn > 0.0 && !reversing) {
      brakeFront = brakeIn * this.brakeFrontMax;
      brakeRear = brakeIn * this.brakeRearMax;
    }

    // Axle loads: static + aero downforce + longitudinal transfer.
    const weight = this.m * this.g;
    const fzFront0 = (weight * this.b) / this.L;
    const fzRear0 = (weight * this.a) / this.L;
    const v2 = speed * speed;
    const dfFront = this.dfFront * v2;
    const dfRear = this.dfRear * v2 * (drsActive ? this.drsDfRear : 1.0);
    let fzFront = fzFront0 + dfFront - (this.m * this.ax * this.h) / this.L;
    let fzRear = fzRear0 + dfRear + (this.m * this.ax * this.h) / this.L;
    const minFz = weight * 0.08;
    fzFront = Math.max(fzFront, minFz);
    fzRear = Math.max(fzRear, minFz);

    // Load sensitivity: more load -> slightly lower peak grip coefficient.
    const muF = this.muF * gripMul * clamp(1.0 - (this.loadSens * (fzFront - fzFront0)) / fzFront0, 0.6, 1.15);
    const muR = this.muR * gripMul * clamp(1.0 - (this.loadSens * (fzRear - fzRear0)) / fzRear0, 0.6, 1.15);

    // Slip angles.
    const lowGain = clamp(speed / this.lowFade, 0.0, 1.0);
    const sinD = Math.sin(steer);
    const cosD = Math.cos(steer);
    const vLatF = vLat + this.omega * this.a;
    const vLatWheel = vLatF * cosD - vLong * sinD;
    const vLongWheel = vLong * cosD + vLatF * sinD;
    const alphaF = Math.atan2(vLatWheel, Math.max(Math.abs(vLongWheel), this.slipFloor));
    const vLatR = vLat - this.omega * this.b;
    const alphaR = Math.atan2(vLatR, Math.max(Math.abs(vLong), this.slipFloor));

    let fyFront = this.tireLateral(muF, fzFront, alphaF) * lowGain;
    let fyRear = this.tireLateral(muR, fzRear, alphaR) * lowGain;

    // Combined slip per axle; TC/ABS cap longitudinal demand first, then
    // lateral grip is reduced by a friction-circle style coupling term.
    const capFront = muF * fzFront;
    const fxFrontRaw = -brakeFront * motionSign;
    const frontLimit = capFront * (brakeFront > 0.0 ? this.absLimit : 1.0);
    const fxFrontDesired = clamp(fxFrontRaw, -frontLimit, frontLimit);
    const fxFront = fxFrontDesired;
    if (capFront > 1e-6) {
      const rF = clamp(Math.abs(fxFrontDesired) / capFront, 0.0, 1.0);
      fyFront *= Math.sqrt(Math.max(0.0, 1.0 - this.couplingFront * rF * rF));
    }

    const capRear = muR * fzRear;
    const fxRearRaw = driveForce - brakeRear * motionSign - engineBrake * motionSign;
    const rearLimit = fxRearRaw > 0.0
      ? capRear * (driveForce > 0.0 ? this.tcLimit : 1.0)
      : capRear * (brakeRear > 0.0 ? this.absLimit : 1.0);
    const fxRearDesired = clamp(fxRearRaw, -rearLimit, rearLimit);
    const fxRear = fxRearDesired;
    if (capRear > 1e-6) {
      const rR = clamp(Math.abs(fxRearDesired) / capRear, 0.0, 1.0);
      fyRear *= Math.sqrt(Math.max(0.0, 1.0 - this.couplingRear * rR * rR));
    }

    // Resistances.
    const dragForce = -this.drag * dragMul * (drsActive ? this.drsDrag : 1.0) * vLong * Math.abs(vLong);
    const rollForce = speed > 0.2 ? -this.rolling * dragMul * weight * motionSign : 0.0;

    // Body-frame force totals (front tyre force rotated by steer angle).
    const fxBody = fxFront * cosD - fyFront * sinD + fxRear + dragForce + rollForce;
    const fyBody = fyFront * cosD + fxFront * sinD + fyRear;
    const yawMoment = this.a * (fyFront * cosD + fxFront * sinD) - this.b * fyRear;

    // Integrate. Positive omega turns right, which decreases rotation.y.
    const axWorld = (fxBody * fx + fyBody * rx) / this.m;
    const azWorld = (fxBody * fz + fyBody * rz) / this.m;
    let vx = this.vx + axWorld * dt;
    let vz = this.vz + azWorld * dt;
    let omega = (this.omega + (yawMoment / this.Iz) * dt) * Math.max(0.0, 1.0 - this.yawDamping * dt);

    let newSpeed = Math.hypot(vx, vz);
    if (newSpeed < this.stopSpeed && throttleIn === 0.0 && brakeIn === 0.0 && !boostActive) {
      vx = 0;
      vz = 0;
      omega = 0;
      newSpeed = 0;
    }

    const yaw = this.yaw - omega * dt;
    const x = this.x + vx * dt;
    const z = this.z + vz * dt;

    // Updated telemetry in the new body frame.
    const nfx = -Math.sin(yaw);
    const nfz = -Math.cos(yaw);
    const nrx = Math.cos(yaw);
    const nrz = -Math.sin(yaw);
    const nvLong = vx * nfx + vz * nfz;
    const nvLat = vx * nrx + vz * nrz;
    const slip = newSpeed > 0.5 ? Math.atan2(nvLat, Math.max(Math.abs(nvLong), 0.5)) : 0.0;
    const wheelspin = fxRearRaw > capRear * 1.02 && driveForce > 0.0 && speed > 1.5;
    const lockup = -fxRearRaw > capRear * 1.02 && brakeIn > 0.05 && vLong > 1.0;

    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = vx;
    this.vz = vz;
    this.omega = omega;
    this.steer = steer;
    this.throttle = throttle;
    this.gear = gear;
    this.shiftTimer = shiftTimer;
    this.shiftCooldown = shiftCooldown;
    this.reversing = reversing;
    this.ers = ers;
    this.drs = drsActive;
    this.rpm = rpm;
    this.ax = fxBody / this.m;

    this.telemetry = {
      speed: newSpeed,
      vLong: nvLong,
      vLat: nvLat,
      slipDeg: (slip * 180) / Math.PI,
      yawRate: omega,
      rpm,
      gear,
      ers,
      boostActive,
      drsActive,
      shifting,
      wheelspin,
      lockup,
      reversing,
      steerAngle: steer,
      throttle,
      brake: brakeIn,
      fzFront,
      fzRear,
      fxTotal: fxBody,
      fyTotal: fyBody,
    };
    return this;
  }
}

export { clamp, moveToward, lerpCurve };
