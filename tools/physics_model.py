"""Reference implementation of the Drift Car vehicle dynamics.

This mirrors src/physics.js step-for-step. It exists so the drift handling
can be simulated, measured and tuned offline (tools/physics_lab.py) and so
the Python and JavaScript models can be regression-tested against each other.
All units are SI: metres, kilograms, seconds, radians.
"""

from __future__ import annotations

import json
import math
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_CONFIG = ROOT / "config" / "physics.json"


def load_config(path: str | Path | None = None) -> dict:
    with open(path or DEFAULT_CONFIG, "r", encoding="utf-8") as fh:
        return json.load(fh)


def clamp(v: float, lo: float, hi: float) -> float:
    return lo if v < lo else hi if v > hi else v


def move_toward(current: float, target: float, max_delta: float) -> float:
    if abs(target - current) <= max_delta:
        return target
    return current + math.copysign(max_delta, target - current)


def smoothstep(edge0: float, edge1: float, x: float) -> float:
    if edge0 == edge1:
        return 0.0
    t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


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
    ax: float = 0.0
    reversing: bool = False


@dataclass
class Telemetry:
    speed: float = 0.0
    v_long: float = 0.0
    v_lat: float = 0.0
    slip_angle: float = 0.0
    slip_deg: float = 0.0
    yaw_rate: float = 0.0
    fz_front: float = 0.0
    fz_rear: float = 0.0
    fy_front: float = 0.0
    fy_rear: float = 0.0
    fx_total: float = 0.0
    fy_total: float = 0.0
    yaw_moment: float = 0.0
    handbrake: float = 0.0
    steer_angle: float = 0.0


class VehiclePhysics:
    """Fixed-timestep planar rigid body with a Pacejka-style tire model."""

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
        t = c["tire"]
        self.mu_f = float(t["muFront"])
        self.mu_r = float(t["muRear"])
        self.pacejka_b = float(t["pacejkaB"])
        self.pacejka_c = float(t["pacejkaC"])
        self.min_load_share = float(t["minLoadShare"])
        d = c["drive"]
        self.engine_force = float(d["engineForce"])
        self.engine_power = float(d["enginePower"])
        self.reverse_force = float(d["reverseForce"])
        self.max_reverse_speed = float(d["maxReverseSpeed"])
        self.throttle_response = float(d["throttleResponse"])
        br = c["brakes"]
        self.max_brake_force = float(br["maxBrakeForce"])
        self.front_bias = float(br["frontBias"])
        self.handbrake_force = float(br["handbrakeForce"])
        self.handbrake_grip = float(br["handbrakeGrip"])
        ae = c["aero"]
        self.drag_coeff = float(ae["dragCoeff"])
        self.rolling_resistance = float(ae["rollingResistance"])
        s = c["steering"]
        self.max_angle = float(s["maxAngle"])
        self.min_angle = float(s["minAngle"])
        self.steer_falloff_speed = float(s["falloffSpeed"])
        self.steer_rate = float(s["steerRate"])
        self.return_rate = float(s["returnRate"])
        self.yaw_damping = float(c["stability"]["yawDamping"])
        self.traction_circle = clamp(float(c["stability"].get("tractionCircle", 1.0)), 0.0, 1.0)
        self.telemetry = Telemetry()

    def tire_lateral(self, mu: float, fz: float, alpha: float) -> float:
        # Simplified Pacejka "magic formula": rises to mu*Fz at the peak slip
        # angle (about 11 degrees for B=9, C=1.45) then falls away gently.
        return -mu * fz * math.sin(self.pacejka_c * math.atan(self.pacejka_b * alpha))

    def step(self, s: CarState, inp: dict, dt: float) -> CarState:
        throttle_in = clamp(float(inp.get("throttle", 0.0)), 0.0, 1.0)
        brake_in = clamp(float(inp.get("brake", 0.0)), 0.0, 1.0)
        handbrake_in = clamp(float(inp.get("handbrake", 0.0)), 0.0, 1.0)
        steer_in = clamp(float(inp.get("steer", 0.0)), -1.0, 1.0)

        fx = math.sin(s.yaw)
        fz = math.cos(s.yaw)
        rx = math.cos(s.yaw)
        rz = -math.sin(s.yaw)
        v_long = s.vx * fx + s.vz * fz
        v_lat = s.vx * rx + s.vz * rz
        speed = math.hypot(s.vx, s.vz)

        # Speed-sensitive steering limit, with smoothing so keyboard steering
        # does not snap instantly from lock to lock.
        falloff = abs(v_long) / self.steer_falloff_speed
        max_angle = self.min_angle + (self.max_angle - self.min_angle) / (1.0 + falloff * falloff)
        target_steer = steer_in * max_angle
        steer = s.steer
        if abs(target_steer) > abs(steer) and (target_steer * steer >= 0 or abs(steer) < 0.01):
            steer = move_toward(steer, target_steer, self.steer_rate * dt)
        else:
            steer = move_toward(steer, target_steer, self.return_rate * dt)

        throttle = move_toward(s.throttle, throttle_in, self.throttle_response * dt)

        # Longitudinal load transfer from the previous step's acceleration.
        total_weight = self.m * self.g
        fz_front = total_weight * self.b / self.L - self.m * s.ax * self.h / self.L
        fz_rear = total_weight * self.a / self.L + self.m * s.ax * self.h / self.L
        min_fz = total_weight * self.min_load_share
        max_fz = total_weight * (1.0 - self.min_load_share)
        fz_front = clamp(fz_front, min_fz, max_fz)
        fz_rear = clamp(fz_rear, min_fz, max_fz)

        # Slip angles. At very low speed the lateral tire response is faded in
        # to avoid jitter while manoeuvring in a car park.
        v_long_floor = 0.75
        low_speed_gain = clamp(speed / 2.2, 0.0, 1.0)
        sin_d = math.sin(steer)
        cos_d = math.cos(steer)

        v_lat_f = v_lat + s.omega * self.a
        v_lat_wheel = v_lat_f * cos_d - v_long * sin_d
        v_long_wheel = v_long * cos_d + v_lat_f * sin_d
        alpha_f = math.atan2(v_lat_wheel, max(abs(v_long_wheel), v_long_floor))

        v_lat_r = v_lat - s.omega * self.b
        alpha_r = math.atan2(v_lat_r, max(abs(v_long), v_long_floor))

        fy_front = self.tire_lateral(self.mu_f, fz_front, alpha_f) * low_speed_gain
        fy_rear = self.tire_lateral(self.mu_r, fz_rear, alpha_r) * low_speed_gain

        if handbrake_in > 0.0:
            fy_rear *= 1.0 - (1.0 - self.handbrake_grip) * handbrake_in

        # Longitudinal demands.
        drive_force = 0.0
        if throttle > 0.0 and handbrake_in < 0.05:
            power_limited = self.engine_power / max(v_long, 4.0)
            drive_force = throttle * min(self.engine_force, power_limited)

        # Brakes oppose the direction of travel (even mid-slide). Reverse is
        # only latched once the car is nearly stopped, so braking a sideways
        # car never accidentally accelerates it backwards.
        reversing = s.reversing
        if brake_in <= 0.05:
            reversing = False
        elif not reversing and speed < 1.0 and v_long <= 0.6:
            reversing = True

        brake_front = 0.0
        brake_rear = 0.0
        brake_direction = 0.0
        if brake_in > 0.0:
            if reversing:
                if v_long > -self.max_reverse_speed:
                    reverse_factor = max(0.0, 1.0 - max(0.0, -v_long) / self.max_reverse_speed)
                    drive_force -= brake_in * self.reverse_force * reverse_factor
            else:
                brake_total = brake_in * self.max_brake_force
                brake_front = brake_total * self.front_bias
                brake_rear = brake_total * (1.0 - self.front_bias)
                brake_direction = 1.0 if v_long >= 0.0 else -1.0

        handbrake_rear = 0.0
        if handbrake_in > 0.0:
            handbrake_rear = handbrake_in * self.handbrake_force * (1.0 if v_long >= 0 else -1.0)

        # Friction circle per axle. Longitudinal force uses what it needs and
        # lateral grip is scaled down by the remainder.
        cap_front = self.mu_f * fz_front
        fx_front_wheel = -brake_front * brake_direction
        fx_front_wheel = clamp(fx_front_wheel, -cap_front, cap_front)
        if cap_front > 1e-6:
            rem_front = math.sqrt(max(0.0, 1.0 - (fx_front_wheel / cap_front) ** 2))
            rem_front = 1.0 + (rem_front - 1.0) * self.traction_circle
        else:
            rem_front = 0.0
        fy_front *= rem_front

        cap_rear = self.mu_r * fz_rear
        fx_rear_desired = drive_force - brake_rear - handbrake_rear
        fx_rear = clamp(fx_rear_desired, -cap_rear, cap_rear)
        if cap_rear > 1e-6:
            rem_rear = math.sqrt(max(0.0, 1.0 - (fx_rear_desired / cap_rear) ** 2))
            rem_rear = 1.0 + (rem_rear - 1.0) * self.traction_circle
        else:
            rem_rear = 0.0
        fy_rear *= rem_rear

        # Resistances.
        drag = -self.drag_coeff * v_long * abs(v_long)
        if speed > 0.2:
            roll = -self.rolling_resistance * total_weight * (1.0 if v_long >= 0 else -1.0)
        else:
            roll = 0.0

        # Body-frame force totals (front tire force is rotated by steer angle).
        fx_body = (
            fx_front_wheel * cos_d
            - fy_front * sin_d
            + fx_rear
            + drag
            + roll
        )
        fy_body = fy_front * cos_d + fx_front_wheel * sin_d + fy_rear
        yaw_moment = self.a * (fy_front * cos_d + fx_front_wheel * sin_d) - self.b * fy_rear

        # Integrate.
        ax_world = (fx_body * fx + fy_body * rx) / self.m
        az_world = (fx_body * fz + fy_body * rz) / self.m
        vx = s.vx + ax_world * dt
        vz = s.vz + az_world * dt
        omega = (s.omega + (yaw_moment / self.Iz) * dt) * max(0.0, 1.0 - self.yaw_damping * dt)

        # Settle to a clean stop when nearly stationary and no drive/brake input.
        new_speed = math.hypot(vx, vz)
        if new_speed < 0.12 and throttle_in == 0.0 and brake_in == 0.0:
            vx = vz = omega = 0.0
            new_speed = 0.0

        yaw = s.yaw + omega * dt
        x = s.x + vx * dt
        z = s.z + vz * dt

        new_state = CarState(
            x=x,
            z=z,
            yaw=yaw,
            vx=vx,
            vz=vz,
            omega=omega,
            steer=steer,
            throttle=throttle,
            ax=fx_body / self.m,
            reversing=reversing,
        )

        # Body-frame telemetry for HUD / drift scoring.
        nfx = math.sin(yaw)
        nfz = math.cos(yaw)
        nrx = math.cos(yaw)
        nrz = -math.sin(yaw)
        nv_long = vx * nfx + vz * nfz
        nv_lat = vx * nrx + vz * nrz
        slip = math.atan2(nv_lat, max(abs(nv_long), 1e-3))
        self.telemetry = Telemetry(
            speed=new_speed,
            v_long=nv_long,
            v_lat=nv_lat,
            slip_angle=slip,
            slip_deg=math.degrees(slip),
            yaw_rate=omega,
            fz_front=fz_front,
            fz_rear=fz_rear,
            fy_front=fy_front,
            fy_rear=fy_rear,
            fx_total=fx_body,
            fy_total=fy_body,
            yaw_moment=yaw_moment,
            handbrake=handbrake_in,
            steer_angle=steer,
        )
        return new_state
