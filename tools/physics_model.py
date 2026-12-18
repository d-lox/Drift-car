"""Reference implementation of the Apex GP (v2) Formula 1 car dynamics.

This mirrors src/physics.js step-for-step. It exists so the handling can be
simulated, measured and tuned offline (tools/physics_lab.py), so the Python
lap-time estimator can use the same numbers, and so the Python and JavaScript
models can be regression-tested against each other.
All units are SI: metres, kilograms, seconds, radians.

Coordinate convention (matches Three.js rendering and the chase camera):
  * yaw is the car's rotation.y; the nose points along local -Z at yaw = 0,
  * forward F = (-sin yaw, -cos yaw), right R = (cos yaw, -sin yaw),
  * steering right (steer > 0) DECREASES yaw; omega is the right-turn rate,
    so yaw(t + dt) = yaw(t) - omega * dt.
"""

from __future__ import annotations

import copy
import json
import math
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = ROOT / "config" / "physics.json"


def load_config(path: str | Path | None = None) -> dict:
    with open(path or DEFAULT_CONFIG, "r", encoding="utf-8") as fh:
        return json.load(fh)


def apply_car_setup(config: dict, car: dict) -> dict:
    """Return a copy of `config` with a car's performance modifiers applied."""
    c = copy.deepcopy(config)
    mods = (car or {}).get("mods", {})
    power = float(mods.get("power", 1.0))
    grip = float(mods.get("grip", 1.0))
    aero = float(mods.get("aero", 1.0))
    brake = float(mods.get("brake", 1.0))
    weight = float(mods.get("weight", 1.0))
    c["mass"] = float(c["mass"]) * weight
    c["yawInertia"] = float(c["yawInertia"]) * weight
    c["engine"]["peakTorque"] = float(c["engine"]["peakTorque"]) * power
    c["ers"]["powerW"] = float(c["ers"]["powerW"]) * power
    c["tyres"]["muFront"] = float(c["tyres"]["muFront"]) * grip
    c["tyres"]["muRear"] = float(c["tyres"]["muRear"]) * grip
    c["aero"]["downforceFront"] = float(c["aero"]["downforceFront"]) * aero
    c["aero"]["downforceRear"] = float(c["aero"]["downforceRear"]) * aero
    c["brakes"]["maxForceFront"] = float(c["brakes"]["maxForceFront"]) * brake
    c["brakes"]["maxForceRear"] = float(c["brakes"]["maxForceRear"]) * brake
    return c


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else hi if v > hi else v


def move_toward(current: float, target: float, max_delta: float) -> float:
    if abs(target - current) <= max_delta:
        return target
    return current + math.copysign(max_delta, target - current)


def lerp_curve(curve: list, x: float) -> float:
    if x <= curve[0][0]:
        return float(curve[0][1])
    for i in range(1, len(curve)):
        x0, y0 = curve[i - 1]
        x1, y1 = curve[i]
        if x <= x1:
            t = (x - x0) / (x1 - x0) if x1 > x0 else 0.0
            return float(y0) + (float(y1) - float(y0)) * t
    return float(curve[-1][1])


@dataclass
class CarState:
    x: float = 0.0
    z: float = 0.0
    yaw: float = 0.0
    vx: float = 0.0
    vz: float = 0.0
    omega: float = 0.0
    steer: float = 0.0
    throttle: float = 0.0
    gear: int = 1
    shift_timer: float = 0.0
    shift_cooldown: float = 0.0
    reversing: bool = False
    ers: float = 0.85
    drs: bool = False
    rpm: float = 3800.0
    ax: float = 0.0


@dataclass
class Telemetry:
    speed: float = 0.0
    v_long: float = 0.0
    v_lat: float = 0.0
    slip_deg: float = 0.0
    yaw_rate: float = 0.0
    rpm: float = 3800.0
    gear: int = 1
    ers: float = 0.85
    boost_active: bool = False
    drs_active: bool = False
    shifting: bool = False
    wheelspin: bool = False
    lockup: bool = False
    reversing: bool = False
    steer_angle: float = 0.0
    throttle: float = 0.0
    brake: float = 0.0
    fz_front: float = 0.0
    fz_rear: float = 0.0
    fx_total: float = 0.0
    fy_total: float = 0.0


class VehiclePhysics:
    """Fixed-timestep planar rigid body: engine + 8-speed gearbox + ERS + aero."""

    def __init__(self, config: dict | None = None):
        self.cfg = config or load_config()
        c = self.cfg
        self.m = float(c["mass"])
        self.g = float(c["gravity"])
        self.a = float(c["cgToFront"])
        self.b = float(c["cgToRear"])
        self.L = self.a + self.b
        self.h = float(c["cgHeight"])
        self.Iz = float(c["yawInertia"])
        self.wheel_r = float(c["wheelRadius"])

        self.ratios = [float(r) * float(c["finalDrive"]) for r in c["gearbox"]["ratios"]]
        self.shift_up = float(c["gearbox"]["shiftUp"])
        self.shift_down = float(c["gearbox"]["shiftDown"])
        self.shift_time = float(c["gearbox"]["shiftTime"])
        self.downshift_delay = float(c["gearbox"]["downshiftDelay"])

        e = c["engine"]
        self.idle_rpm = float(e["idleRpm"])
        self.max_rpm = float(e["maxRpm"])
        self.peak_torque = float(e["peakTorque"])
        self.efficiency = float(e["efficiency"])
        self.engine_brake_torque = float(e["engineBrakeTorque"])
        self.torque_curve = e["torqueCurve"]

        ers = c["ers"]
        self.ers_power = float(ers["powerW"])
        self.ers_capacity = float(ers["capacityJ"])
        self.ers_regen = float(ers["regenPowerW"])
        self.ers_min_speed = float(ers["minSpeed"])
        self.ers_start = float(ers.get("startCharge", 0.85))

        t = c["tyres"]
        self.mu_f = float(t["muFront"])
        self.mu_r = float(t["muRear"])
        self.pacejka_b = float(t["B"])
        self.pacejka_c = float(t["C"])
        self.pacejka_e = float(t.get("E", 0.0))
        self.load_sens = float(t["loadSensitivity"])
        self.rolling = float(t["rollingResistance"])

        ae = c["aero"]
        self.df_front = float(ae["downforceFront"])
        self.df_rear = float(ae["downforceRear"])
        self.drag = float(ae["drag"])
        self.drs_drag = float(ae["drsDragFactor"])
        self.drs_df_rear = float(ae["drsRearDownforceFactor"])

        br = c["brakes"]
        self.brake_front_max = float(br["maxForceFront"])
        self.brake_rear_max = float(br["maxForceRear"])

        s = c["steering"]
        self.max_angle = float(s["maxAngle"])
        self.base_angle = float(s["baseAngle"])
        self.speed_half = float(s["speedHalf"])
        self.speed_exp = float(s["speedExp"])
        self.steer_rate = float(s["steerRate"])
        self.return_rate = float(s["returnRate"])
        self.yaw_damping = float(c["stability"]["yawDamping"])

        rv = c["reverse"]
        self.reverse_force = float(rv["forceN"])
        self.reverse_max = float(rv["maxSpeed"])

        ls = c["lowSpeed"]
        self.slip_floor = float(ls["floor"])
        self.low_fade = float(ls["fadeSpeed"])
        self.stop_speed = float(ls["stopSpeed"])

        assists = c.get("assists", {})
        self.tc_limit = clamp(float(assists.get("tractionControl", 1.0)), 0.1, 1.0)
        self.abs_limit = clamp(float(assists.get("absLimit", 1.0)), 0.1, 1.0)
        self.coupling_front = clamp(float(assists.get("gripCouplingFront", 1.0)), 0.0, 1.0)
        self.coupling_rear = clamp(float(assists.get("gripCouplingRear", 1.0)), 0.0, 1.0)

        self.telemetry = Telemetry(ers=self.ers_start, rpm=self.idle_rpm)

    def initial_state(self) -> CarState:
        return CarState(ers=self.ers_start, rpm=self.idle_rpm)

    def tire_lateral(self, mu: float, fz: float, alpha: float) -> float:
        b_a = self.pacejka_b * alpha
        x = b_a - self.pacejka_e * (b_a - math.atan(b_a))
        return -mu * fz * math.sin(self.pacejka_c * math.atan(x))

    def step(self, s: CarState, inp: dict, dt: float) -> CarState:
        throttle_in = clamp(float(inp.get("throttle", 0.0)), 0.0, 1.0)
        brake_in = clamp(float(inp.get("brake", 0.0)), 0.0, 1.0)
        steer_in = clamp(float(inp.get("steer", 0.0)), -1.0, 1.0)
        boost_in = 1.0 if float(inp.get("boost", 0.0)) > 0.5 else 0.0
        drs_in = 1.0 if float(inp.get("drs", 0.0)) > 0.5 else 0.0
        grip_mul = clamp(float(inp.get("grip", 1.0)), 0.2, 1.5)
        drag_mul = clamp(float(inp.get("drag", 1.0)), 0.1, 4.0)

        # Heading frame: forward = nose, right = driver's right.
        fx = -math.sin(s.yaw)
        fz = -math.cos(s.yaw)
        rx = math.cos(s.yaw)
        rz = -math.sin(s.yaw)
        v_long = s.vx * fx + s.vz * fz
        v_lat = s.vx * rx + s.vz * rz
        speed = math.hypot(s.vx, s.vz)

        # Speed-sensitive steering limit with smoothing.
        falloff = min(abs(v_long) / self.speed_half, 4.0)
        max_angle = self.base_angle + (self.max_angle - self.base_angle) / (1.0 + falloff ** self.speed_exp)
        target_steer = steer_in * max_angle
        steer = s.steer
        if abs(target_steer) > abs(steer) and (target_steer * steer >= 0 or abs(steer) < 0.01):
            steer = move_toward(steer, target_steer, self.steer_rate * dt)
        else:
            steer = move_toward(steer, target_steer, self.return_rate * dt)
        throttle = move_toward(s.throttle, throttle_in, 6.0 * dt)

        # Automatic gearbox.
        gear = int(s.gear)
        shift_timer = max(0.0, s.shift_timer - dt)
        shift_cooldown = max(0.0, s.shift_cooldown - dt)
        reversing = bool(s.reversing)
        if brake_in <= 0.05 or throttle_in > 0.5:
            reversing = False
        if not reversing and brake_in > 0.05 and speed < 1.0 and v_long <= 0.5:
            reversing = True

        ratio = self.ratios[max(0, min(len(self.ratios) - 1, gear - 1))]
        wheel_rpm = abs(v_long) / self.wheel_r * ratio * 9.5493
        if reversing:
            rpm_val = self.idle_rpm + brake_in * 5500.0
        elif wheel_rpm < self.idle_rpm:
            rpm_val = self.idle_rpm + throttle * (self.max_rpm - self.idle_rpm) * 0.3 * (1.0 - wheel_rpm / self.idle_rpm)
        else:
            rpm_val = wheel_rpm
        rpm = clamp(rpm_val, self.idle_rpm, self.max_rpm)

        if not reversing and shift_timer <= 0.0:
            if gear < len(self.ratios) and rpm >= self.max_rpm * self.shift_up:
                gear += 1
                shift_timer = self.shift_time
                shift_cooldown = max(shift_cooldown, self.shift_time + 0.04)
            elif gear > 1 and rpm <= self.max_rpm * self.shift_down and shift_cooldown <= 0.0:
                gear -= 1
                shift_timer = self.shift_time
                shift_cooldown = self.downshift_delay
            ratio = self.ratios[max(0, min(len(self.ratios) - 1, gear - 1))]
            wheel_rpm = abs(v_long) / self.wheel_r * ratio * 9.5493
            rpm = clamp(wheel_rpm if wheel_rpm >= self.idle_rpm else self.idle_rpm, self.idle_rpm, self.max_rpm)
        shifting = shift_timer > 0.0

        # Engine drive force.
        drive_force = 0.0
        engine_brake = 0.0
        motion_sign = 1.0 if v_long >= 0.0 else -1.0
        ers = float(s.ers)
        boost_active = False
        if reversing:
            if v_long > -self.reverse_max:
                rev_factor = max(0.0, 1.0 + v_long / self.reverse_max)
                drive_force = -brake_in * self.reverse_force * rev_factor
        else:
            if throttle > 0.0 and not shifting:
                torque = self.peak_torque * lerp_curve(self.torque_curve, rpm / self.max_rpm) * throttle
                drive_force = torque * ratio * self.efficiency / self.wheel_r
            if throttle < 0.05 and not shifting and speed > 0.3:
                engine_brake = self.engine_brake_torque * ratio * self.efficiency / self.wheel_r * (1.0 - throttle)

        # ERS hybrid boost / regeneration.
        if (
            boost_in > 0.5
            and not reversing
            and not shifting
            and throttle > 0.05
            and ers > 0.003
        ):
            boost_active = True
            ers = max(0.0, ers - self.ers_power * dt / self.ers_capacity)
            drive_force += self.ers_power / max(abs(v_long), self.ers_min_speed)
        elif not reversing and speed > self.ers_min_speed:
            if brake_in > 0.05:
                ers += self.ers_regen * brake_in * dt / self.ers_capacity
            elif throttle_in < 0.05:
                ers += 0.4 * self.ers_regen * dt / self.ers_capacity
        ers = clamp(ers, 0.0, 1.0)

        # DRS (only meaningful when the caller says it is legal; main.js gates it
        # to straights, here we only check the physical preconditions).
        drs_active = bool(
            drs_in > 0.5
            and not reversing
            and v_long > 10.0
            and throttle > 0.2
            and brake_in < 0.05
            and abs(steer_in) < 0.5
        )

        # Brakes.
        brake_front = 0.0
        brake_rear = 0.0
        if brake_in > 0.0 and not reversing:
            brake_front = brake_in * self.brake_front_max
            brake_rear = brake_in * self.brake_rear_max

        # Axle loads: static + aero downforce + longitudinal transfer.
        weight = self.m * self.g
        fz_front0 = weight * self.b / self.L
        fz_rear0 = weight * self.a / self.L
        v2 = speed * speed
        df_front = self.df_front * v2
        df_rear = self.df_rear * v2 * (self.drs_df_rear if drs_active else 1.0)
        fz_front = fz_front0 + df_front - self.m * s.ax * self.h / self.L
        fz_rear = fz_rear0 + df_rear + self.m * s.ax * self.h / self.L
        min_fz = weight * 0.08
        fz_front = max(fz_front, min_fz)
        fz_rear = max(fz_rear, min_fz)

        # Load sensitivity: more load -> slightly lower peak grip coefficient.
        mu_f = self.mu_f * grip_mul * clamp(1.0 - self.load_sens * (fz_front - fz_front0) / fz_front0, 0.6, 1.15)
        mu_r = self.mu_r * grip_mul * clamp(1.0 - self.load_sens * (fz_rear - fz_rear0) / fz_rear0, 0.6, 1.15)

        # Slip angles.
        low_gain = clamp(speed / self.low_fade, 0.0, 1.0)
        sin_d = math.sin(steer)
        cos_d = math.cos(steer)
        v_lat_f = v_lat + s.omega * self.a
        v_lat_wheel = v_lat_f * cos_d - v_long * sin_d
        v_long_wheel = v_long * cos_d + v_lat_f * sin_d
        alpha_f = math.atan2(v_lat_wheel, max(abs(v_long_wheel), self.slip_floor))
        v_lat_r = v_lat - s.omega * self.b
        alpha_r = math.atan2(v_lat_r, max(abs(v_long), self.slip_floor))

        fy_front = self.tire_lateral(mu_f, fz_front, alpha_f) * low_gain
        fy_rear = self.tire_lateral(mu_r, fz_rear, alpha_r) * low_gain

        # Combined slip per axle. Electronic assists (traction control and ABS)
        # cap the longitudinal demand first, then lateral grip is reduced by a
        # friction-circle style coupling term.
        cap_front = mu_f * fz_front
        fx_front_raw = -brake_front * motion_sign
        front_limit = cap_front * (self.abs_limit if brake_front > 0.0 else 1.0)
        fx_front_desired = clamp(fx_front_raw, -front_limit, front_limit)
        fx_front = fx_front_desired
        if cap_front > 1e-6:
            r_f = clamp(abs(fx_front_desired) / cap_front, 0.0, 1.0)
            fy_front *= math.sqrt(max(0.0, 1.0 - self.coupling_front * r_f * r_f))

        cap_rear = mu_r * fz_rear
        fx_rear_raw = drive_force - brake_rear * motion_sign - engine_brake * motion_sign
        if fx_rear_raw > 0.0:
            rear_limit = cap_rear * (self.tc_limit if drive_force > 0.0 else 1.0)
        else:
            rear_limit = cap_rear * (self.abs_limit if brake_rear > 0.0 else 1.0)
        fx_rear_desired = clamp(fx_rear_raw, -rear_limit, rear_limit)
        fx_rear = fx_rear_desired
        if cap_rear > 1e-6:
            r_r = clamp(abs(fx_rear_desired) / cap_rear, 0.0, 1.0)
            fy_rear *= math.sqrt(max(0.0, 1.0 - self.coupling_rear * r_r * r_r))

        # Resistances.
        drag_force = -self.drag * drag_mul * (self.drs_drag if drs_active else 1.0) * v_long * abs(v_long)
        if speed > 0.2:
            roll_force = -self.rolling * drag_mul * weight * motion_sign
        else:
            roll_force = 0.0

        # Body-frame force totals (front tyre force rotated by steer angle).
        fx_body = fx_front * cos_d - fy_front * sin_d + fx_rear + drag_force + roll_force
        fy_body = fy_front * cos_d + fx_front * sin_d + fy_rear
        yaw_moment = self.a * (fy_front * cos_d + fx_front * sin_d) - self.b * fy_rear

        # Integrate. Positive omega turns right, which decreases rotation.y.
        ax_world = (fx_body * fx + fy_body * rx) / self.m
        az_world = (fx_body * fz + fy_body * rz) / self.m
        vx = s.vx + ax_world * dt
        vz = s.vz + az_world * dt
        omega = (s.omega + (yaw_moment / self.Iz) * dt) * max(0.0, 1.0 - self.yaw_damping * dt)

        new_speed = math.hypot(vx, vz)
        if new_speed < self.stop_speed and throttle_in == 0.0 and brake_in == 0.0 and not boost_active:
            vx = vz = omega = 0.0
            new_speed = 0.0

        yaw = s.yaw - omega * dt
        x = s.x + vx * dt
        z = s.z + vz * dt

        # Updated telemetry in the new body frame.
        nfx = -math.sin(yaw)
        nfz = -math.cos(yaw)
        nrx = math.cos(yaw)
        nrz = -math.sin(yaw)
        nv_long = vx * nfx + vz * nfz
        nv_lat = vx * nrx + vz * nrz
        slip = math.atan2(nv_lat, max(abs(nv_long), 0.5)) if new_speed > 0.5 else 0.0
        wheelspin = fx_rear_raw > cap_rear * 1.02 and drive_force > 0.0 and speed > 1.5
        lockup = -fx_rear_raw > cap_rear * 1.02 and brake_in > 0.05 and v_long > 1.0

        self.telemetry = Telemetry(
            speed=new_speed,
            v_long=nv_long,
            v_lat=nv_lat,
            slip_deg=math.degrees(slip),
            yaw_rate=omega,
            rpm=rpm,
            gear=gear,
            ers=ers,
            boost_active=boost_active,
            drs_active=drs_active,
            shifting=shifting,
            wheelspin=wheelspin,
            lockup=lockup,
            reversing=reversing,
            steer_angle=steer,
            throttle=throttle,
            brake=brake_in,
            fz_front=fz_front,
            fz_rear=fz_rear,
            fx_total=fx_body,
            fy_total=fy_body,
        )

        return CarState(
            x=x,
            z=z,
            yaw=yaw,
            vx=vx,
            vz=vz,
            omega=omega,
            steer=steer,
            throttle=throttle,
            gear=gear,
            shift_timer=shift_timer,
            shift_cooldown=shift_cooldown,
            reversing=reversing,
            ers=ers,
            drs=drs_active,
            rpm=rpm,
            ax=fx_body / self.m,
        )
