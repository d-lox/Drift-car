// Vehicle dynamics for Drift Car.
//
// This is the runtime twin of tools/physics_model.py. Keep both in sync when
// changing the model. Planar rigid body, fixed timestep, Pacejka-style lateral
// tire curves, longitudinal load transfer, friction-circle combined slip and a
// handbrake that locks the rear axle to start a drift.
//
// Coordinates follow Three.js: +X right, +Z forward when yaw = 0. Positive
// yaw / steering means turning right. Physics uses world (x, z) and yaw.

import physicsConfig from '../config/physics.json' with { type: 'json' };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const moveToward = (cur, target, maxDelta) =>
  Math.abs(target - cur) <= maxDelta ? target : cur + Math.sign(target - cur) * maxDelta;

export class VehiclePhysics {
  constructor(config = physicsConfig) {
    const c = config;
    this.cfg = c;
    this.m = c.mass;
    this.g = c.gravity;
    this.a = c.cgToFront;
    this.b = c.cgToRear;
    this.L = this.a + this.b;
    this.h = c.cgHeight;
    this.Iz = c.yawInertia;

    this.muF = c.tire.muFront;
    this.muR = c.tire.muRear;
    this.pacejkaB = c.tire.pacejkaB;
    this.pacejkaC = c.tire.pacejkaC;
    this.minLoadShare = c.tire.minLoadShare;

    this.engineForce = c.drive.engineForce;
    this.enginePower = c.drive.enginePower;
    this.reverseForce = c.drive.reverseForce;
    this.maxReverseSpeed = c.drive.maxReverseSpeed;
    this.throttleResponse = c.drive.throttleResponse;

    this.maxBrakeForce = c.brakes.maxBrakeForce;
    this.frontBias = c.brakes.frontBias;
    this.handbrakeForce = c.brakes.handbrakeForce;
    this.handbrakeGrip = c.brakes.handbrakeGrip;

    this.dragCoeff = c.aero.dragCoeff;
    this.rollingResistance = c.aero.rollingResistance;

    this.maxAngle = c.steering.maxAngle;
    this.minAngle = c.steering.minAngle;
    this.steerFalloffSpeed = c.steering.falloffSpeed;
    this.steerRate = c.steering.steerRate;
    this.returnRate = c.steering.returnRate;

    this.yawDamping = c.stability.yawDamping;
    this.tractionCircle = clamp(c.stability.tractionCircle ?? 1, 0, 1);

    this.reset();
  }

  reset(x = 0, z = 0, yaw = 0) {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = 0;
    this.vz = 0;
    this.omega = 0;
    this.steer = 0;
    this.throttle = 0;
    this.ax = 0;

    // Telemetry filled every step (read by HUD, audio, VFX and tests).
    this.speed = 0;
    this.vLong = 0;
    this.vLat = 0;
    this.slipAngle = 0;
    this.slipDeg = 0;
    this.yawRate = 0;
    this.fzFront = 0;
    this.fzRear = 0;
    this.fyFront = 0;
    this.fyRear = 0;
    this.fxTotal = 0;
    this.fyTotal = 0;
    this.yawMoment = 0;
    this.fxFront = 0;
    this.fxRear = 0;
    this.lockedFront = false;
    this.lockedRear = false;
    this.reversing = false;
  }

  tireLateral(mu, fz, alpha) {
    return -mu * fz * Math.sin(this.pacejkaC * Math.atan(this.pacejkaB * alpha));
  }

  /**
   * Advance the vehicle by dt seconds.
   * @param {{throttle?:number, brake?:number, handbrake?:number, steer?:number}} input
   * @param {number} dt
   */
  step(input, dt) {
    const throttleIn = clamp(input.throttle || 0, 0, 1);
    const brakeIn = clamp(input.brake || 0, 0, 1);
    const handbrakeIn = clamp(input.handbrake || 0, 0, 1);
    const steerIn = clamp(input.steer || 0, -1, 1);

    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    const rx = Math.cos(this.yaw);
    const rz = -Math.sin(this.yaw);
    const vLong = this.vx * fx + this.vz * fz;
    const vLat = this.vx * rx + this.vz * rz;
    const speed = Math.hypot(this.vx, this.vz);

    // Speed-sensitive steering limit with smoothing.
    const falloff = Math.abs(vLong) / this.steerFalloffSpeed;
    const maxAngle = this.minAngle + (this.maxAngle - this.minAngle) / (1 + falloff * falloff);
    const targetSteer = steerIn * maxAngle;
    let steer = this.steer;
    if (Math.abs(targetSteer) > Math.abs(steer) && (targetSteer * steer >= 0 || Math.abs(steer) < 0.01)) {
      steer = moveToward(steer, targetSteer, this.steerRate * dt);
    } else {
      steer = moveToward(steer, targetSteer, this.returnRate * dt);
    }

    const throttle = moveToward(this.throttle, throttleIn, this.throttleResponse * dt);

    // Longitudinal load transfer from the previous step's acceleration.
    const totalWeight = this.m * this.g;
    let fzFront = (totalWeight * this.b) / this.L - (this.m * this.ax * this.h) / this.L;
    let fzRear = (totalWeight * this.a) / this.L + (this.m * this.ax * this.h) / this.L;
    const minFz = totalWeight * this.minLoadShare;
    const maxFz = totalWeight * (1 - this.minLoadShare);
    fzFront = clamp(fzFront, minFz, maxFz);
    fzRear = clamp(fzRear, minFz, maxFz);

    // Slip angles.
    const vLongFloor = 0.75;
    const lowSpeedGain = clamp(speed / 2.2, 0, 1);
    const sinD = Math.sin(steer);
    const cosD = Math.cos(steer);

    const vLatF = vLat + this.omega * this.a;
    const vLatWheel = vLatF * cosD - vLong * sinD;
    const vLongWheel = vLong * cosD + vLatF * sinD;
    const alphaF = Math.atan2(vLatWheel, Math.max(Math.abs(vLongWheel), vLongFloor));

    const vLatR = vLat - this.omega * this.b;
    const alphaR = Math.atan2(vLatR, Math.max(Math.abs(vLong), vLongFloor));

    let fyFront = this.tireLateral(this.muF, fzFront, alphaF) * lowSpeedGain;
    let fyRear = this.tireLateral(this.muR, fzRear, alphaR) * lowSpeedGain;

    if (handbrakeIn > 0) {
      fyRear *= 1 - (1 - this.handbrakeGrip) * handbrakeIn;
    }

    // Longitudinal demands.
    let driveForce = 0;
    if (throttle > 0 && handbrakeIn < 0.05) {
      const powerLimited = this.enginePower / Math.max(vLong, 4.0);
      driveForce = throttle * Math.min(this.engineForce, powerLimited);
    }

    // Brakes oppose the direction of travel (even mid-slide). Reverse is only
    // latched once the car is nearly stopped, so braking a sideways car never
    // accidentally accelerates it backwards.
    let reversing = this.reversing;
    if (brakeIn <= 0.05) {
      reversing = false;
    } else if (!reversing && speed < 1.0 && vLong <= 0.6) {
      reversing = true;
    }

    let brakeFront = 0;
    let brakeRear = 0;
    let brakeDirection = 0;
    if (brakeIn > 0) {
      if (reversing) {
        if (vLong > -this.maxReverseSpeed) {
          const reverseFactor = Math.max(0, 1 - Math.max(0, -vLong) / this.maxReverseSpeed);
          driveForce -= brakeIn * this.reverseForce * reverseFactor;
        }
      } else {
        const brakeTotal = brakeIn * this.maxBrakeForce;
        brakeFront = brakeTotal * this.frontBias;
        brakeRear = brakeTotal * (1 - this.frontBias);
        brakeDirection = vLong >= 0 ? 1 : -1;
      }
    }

    let handbrakeRear = 0;
    if (handbrakeIn > 0) {
      handbrakeRear = handbrakeIn * this.handbrakeForce * (vLong >= 0 ? 1 : -1);
    }

    // Friction circle per axle.
    const capFront = this.muF * fzFront;
    let fxFrontWheel = -brakeFront * brakeDirection;
    const lockedFront = Math.abs(fxFrontWheel) > capFront;
    fxFrontWheel = clamp(fxFrontWheel, -capFront, capFront);
    let remFront = 0;
    if (capFront > 1e-6) {
      remFront = Math.sqrt(Math.max(0, 1 - (fxFrontWheel / capFront) ** 2));
      remFront = 1 + (remFront - 1) * this.tractionCircle;
    }
    fyFront *= remFront;

    const capRear = this.muR * fzRear;
    const fxRearDesired = driveForce - brakeRear - handbrakeRear;
    const fxRear = clamp(fxRearDesired, -capRear, capRear);
    const lockedRear = Math.abs(fxRearDesired) > capRear || handbrakeIn > 0.25;
    let remRear = 0;
    if (capRear > 1e-6) {
      remRear = Math.sqrt(Math.max(0, 1 - (fxRearDesired / capRear) ** 2));
      remRear = 1 + (remRear - 1) * this.tractionCircle;
    }
    fyRear *= remRear;

    // Resistances.
    const drag = -this.dragCoeff * vLong * Math.abs(vLong);
    let roll = 0;
    if (speed > 0.2) {
      roll = -this.rollingResistance * totalWeight * (vLong >= 0 ? 1 : -1);
    }

    // Body-frame force totals (front tire force is rotated by the steer angle).
    const fxBody = fxFrontWheel * cosD - fyFront * sinD + fxRear + drag + roll;
    const fyBody = fyFront * cosD + fxFrontWheel * sinD + fyRear;
    const yawMoment = this.a * (fyFront * cosD + fxFrontWheel * sinD) - this.b * fyRear;

    // Integrate.
    const axWorld = (fxBody * fx + fyBody * rx) / this.m;
    const azWorld = (fxBody * fz + fyBody * rz) / this.m;
    let vx = this.vx + axWorld * dt;
    let vz = this.vz + azWorld * dt;
    let omega = (this.omega + (yawMoment / this.Iz) * dt) * Math.max(0, 1 - this.yawDamping * dt);

    let newSpeed = Math.hypot(vx, vz);
    if (newSpeed < 0.12 && throttleIn === 0 && brakeIn === 0) {
      vx = 0;
      vz = 0;
      omega = 0;
      newSpeed = 0;
    }

    const yaw = this.yaw + omega * dt;
    const x = this.x + vx * dt;
    const z = this.z + vz * dt;

    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = vx;
    this.vz = vz;
    this.omega = omega;
    this.steer = steer;
    this.throttle = throttle;
    this.ax = fxBody / this.m;

    // Telemetry.
    const nfx = Math.sin(yaw);
    const nfz = Math.cos(yaw);
    const nrx = Math.cos(yaw);
    const nrz = -Math.sin(yaw);
    const nvLong = vx * nfx + vz * nfz;
    const nvLat = vx * nrx + vz * nrz;
    const slip = Math.atan2(nvLat, Math.max(Math.abs(nvLong), 1e-3));
    this.speed = newSpeed;
    this.vLong = nvLong;
    this.vLat = nvLat;
    this.slipAngle = slip;
    this.slipDeg = (slip * 180) / Math.PI;
    this.yawRate = omega;
    this.fzFront = fzFront;
    this.fzRear = fzRear;
    this.fyFront = fyFront;
    this.fyRear = fyRear;
    this.fxTotal = fxBody;
    this.fyTotal = fyBody;
    this.yawMoment = yawMoment;
    this.fxFront = fxFrontWheel;
    this.fxRear = fxRear;
    this.lockedFront = lockedFront;
    this.lockedRear = lockedRear;
    this.reversing = reversing;
  }
}
