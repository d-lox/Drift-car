"""Drift Car physics lab.

Runs the reference Python vehicle model through a set of standard manoeuvres
and checks that the tuned car behaves the way the game needs: quick enough,
stable in normal cornering, happy to drift on the handbrake, and able to hold
a drift with throttle + counter-steer.

Run:  python tools/physics_lab.py         (human-readable report)
      python tools/drift.py check         (part of CI, exit code 1 on failure)
"""

from __future__ import annotations

import math
import sys
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from physics_model import CarState, VehiclePhysics, load_config  # noqa: E402

DT = 1.0 / 120.0


@dataclass
class Check:
    name: str
    passed: bool
    detail: str


def _accelerate_to(physics: VehiclePhysics, state: CarState, kmh: float, throttle: float = 0.75) -> CarState:
    for _ in range(int(30.0 / DT)):
        state = physics.step(state, {"throttle": throttle, "steer": 0, "handbrake": 0, "brake": 0}, DT)
        if physics.telemetry.speed * 3.6 >= kmh:
            break
    return state


def test_acceleration(cfg: dict) -> tuple[list[Check], dict]:
    physics = VehiclePhysics(cfg)
    state = CarState()
    t_100 = None
    t_200 = None
    top = 0.0
    finite = True
    for i in range(int(30.0 / DT)):
        state = physics.step(state, {"throttle": 1.0, "steer": 0, "handbrake": 0, "brake": 0}, DT)
        kmh = physics.telemetry.speed * 3.6
        if not math.isfinite(kmh) or not math.isfinite(state.x):
            finite = False
            break
        if t_100 is None and kmh >= 100:
            t_100 = i * DT
        if t_200 is None and kmh >= 200:
            t_200 = i * DT
        top = max(top, kmh)
    checks = [
        Check("0-100 km/h under 7.0 s", t_100 is not None and t_100 < 7.0, f"{t_100:.2f} s" if t_100 else "never"),
        Check("0-200 km/h reached (sporty)", t_200 is not None and t_200 < 45.0, f"{t_200:.1f} s" if t_200 else "never"),
        Check("Top speed between 190 and 235 km/h", 190 <= top <= 235, f"{top:.1f} km/h"),
        Check("Straight-line run stays finite & centred", finite and abs(state.x) < 1e-6, f"x={state.x:.2e}"),
    ]
    return checks, {"t_100": t_100, "t_200": t_200, "top_kmh": top}


def test_cornering(cfg: dict) -> tuple[list[Check], dict]:
    physics = VehiclePhysics(cfg)
    state = _accelerate_to(physics, CarState(), 90.0)
    max_slip = 0.0
    min_speed = 1e9
    for _ in range(int(3.0 / DT)):
        state = physics.step(state, {"throttle": 1.0, "steer": 1.0, "handbrake": 0, "brake": 0}, DT)
        max_slip = max(max_slip, abs(physics.telemetry.slip_deg))
        min_speed = min(min_speed, physics.telemetry.speed * 3.6)
    checks = [
        Check("Full-throttle corner stays planted (slip < 35 deg)", max_slip < 35.0, f"max slip {max_slip:.1f} deg"),
        Check("Cornering speed stays above 75 km/h", min_speed > 75.0, f"min {min_speed:.1f} km/h"),
    ]
    return checks, {"max_slip_deg": max_slip, "min_speed_kmh": min_speed}


def drift_run(cfg: dict, hb_time: float = 0.35, steer_after: float = -0.6, total: float = 3.5) -> dict:
    physics = VehiclePhysics(cfg)
    state = _accelerate_to(physics, CarState(), 85.0)
    samples = []
    for i in range(int(total / DT)):
        t = i * DT
        if t < hb_time:
            inp = {"throttle": 0.0, "steer": 1.0, "handbrake": 1.0, "brake": 0.0}
        else:
            inp = {"throttle": 1.0, "steer": steer_after, "handbrake": 0.0, "brake": 0.0}
        state = physics.step(state, inp, DT)
        samples.append(
            {
                "t": t,
                "speed": physics.telemetry.speed * 3.6,
                "slip": physics.telemetry.slip_deg,
                "omega": physics.telemetry.yaw_rate,
                "steer": physics.telemetry.steer_angle * 57.29578,
            }
        )
    return {"samples": samples, "state": state}


def test_drift(cfg: dict) -> tuple[list[Check], dict]:
    run = drift_run(cfg)
    samples = run["samples"]
    peak = max(abs(s["slip"]) for s in samples if s["t"] >= 0.2)
    # Sustained drift: at least 1.0 s inside the 0.5-3.0 s window with a healthy
    # slip angle and speed (i.e. not a spin-out that stops the car).
    good = [s for s in samples if 0.5 <= s["t"] <= 3.0 and abs(s["slip"]) > 15.0 and s["speed"] > 35.0]
    sustained_time = len(good) * DT
    late_speed = next(s["speed"] for s in samples if s["t"] >= 2.0)
    late_slip = next(s["slip"] for s in samples if s["t"] >= 2.0)
    spun = any(abs(s["slip"]) > 110.0 and s["t"] > 0.8 for s in samples)
    checks = [
        Check("Handbrake initiates a real drift (peak slip 25-80 deg)", 25.0 <= peak <= 80.0, f"peak {peak:.1f} deg"),
        Check("Drift is sustained for 1.0 s+ with throttle + counter-steer", sustained_time >= 1.0, f"{sustained_time:.2f} s"),
        Check("Drift keeps momentum (still above 35 km/h after 2 s)", late_speed > 35.0, f"{late_speed:.1f} km/h, slip {late_slip:.1f} deg"),
        Check("No unrecoverable spin-out", not spun, "clean" if not spun else "spun past 110 deg"),
    ]
    return checks, {"peak_slip_deg": peak, "sustained_s": sustained_time, "late_speed_kmh": late_speed}


def test_recovery(cfg: dict) -> tuple[list[Check], dict]:
    run = drift_run(cfg, hb_time=0.3, steer_after=0.0, total=1.6)
    physics = VehiclePhysics(cfg)
    state = run["state"]
    # Copy the state into a fresh physics object so telemetry continues correctly.
    physics.x, physics.z, physics.yaw = state.x, state.z, state.yaw
    physics.vx, physics.vz, physics.omega = state.vx, state.vz, state.omega
    physics.steer, physics.throttle, physics.ax, physics.reversing = (
        state.steer,
        state.throttle,
        state.ax,
        state.reversing,
    )
    # Lift off everything and coast: grip should pull the car straight.
    for _ in range(int(2.2 / DT)):
        state = physics.step(state, {"throttle": 0.0, "steer": 0.0, "handbrake": 0.0, "brake": 0.0}, DT)
    checks = [
        Check(
            "Lifting off straightens the car (residual slip < 4 deg)",
            abs(physics.telemetry.slip_deg) < 4.0,
            f"{physics.telemetry.slip_deg:.2f} deg",
        ),
        Check(
            "Recovery keeps momentum (still above 35 km/h)",
            physics.telemetry.speed * 3.6 > 35.0,
            f"{physics.telemetry.speed * 3.6:.1f} km/h",
        ),
    ]
    return checks, {}


def test_braking_and_reverse(cfg: dict) -> tuple[list[Check], dict]:
    physics = VehiclePhysics(cfg)
    state = _accelerate_to(physics, CarState(), 100.0)
    start_x, start_z = state.x, state.z
    for _ in range(int(6.0 / DT)):
        state = physics.step(state, {"throttle": 0.0, "steer": 0.0, "handbrake": 0.0, "brake": 1.0}, DT)
        if physics.telemetry.speed < 0.05:
            break
    dist = math.hypot(state.x - start_x, state.z - start_z)
    checks = [
        Check("100-0 km/h braking distance under 50 m", dist < 50.0, f"{dist:.1f} m"),
        Check("Brakes bring the car to rest", physics.telemetry.speed < 0.05, f"{physics.telemetry.speed * 3.6:.2f} km/h"),
    ]

    # Reverse from rest: holding brake should back up, capped near max reverse speed.
    physics = VehiclePhysics(cfg)
    state = CarState()
    for _ in range(int(4.0 / DT)):
        state = physics.step(state, {"throttle": 0.0, "steer": 0.0, "handbrake": 0.0, "brake": 1.0}, DT)
    reverse_kmh = -physics.telemetry.v_long * 3.6
    checks.append(Check("Holding brake at rest reverses (18-35 km/h)", 18.0 <= reverse_kmh <= 35.0, f"{reverse_kmh:.1f} km/h"))
    return checks, {"braking_distance_m": dist, "reverse_kmh": reverse_kmh}


def run_lab(cfg: dict | None = None) -> tuple[list[Check], dict]:
    cfg = cfg or load_config()
    checks: list[Check] = []
    summary: dict = {}
    for fn in (test_acceleration, test_cornering, test_drift, test_recovery, test_braking_and_reverse):
        result, info = fn(cfg)
        checks.extend(result)
        summary[fn.__name__] = info
    return checks, summary


def main() -> int:
    cfg = load_config()
    checks, summary = run_lab(cfg)
    print("Drift Car physics lab")
    print("=" * 72)
    for check in checks:
        mark = "PASS" if check.passed else "FAIL"
        print(f"[{mark}] {check.name:<58} {check.detail}")
    print("-" * 72)
    acc = summary["test_acceleration"]
    print(
        f"0-100: {acc['t_100']:.2f}s | 0-200: {acc['t_200']:.1f}s | "
        f"top: {acc['top_kmh']:.1f} km/h | drift peak: {summary['test_drift']['peak_slip_deg']:.1f} deg"
    )
    failed = [c for c in checks if not c.passed]
    print(f"{len(checks) - len(failed)}/{len(checks)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
