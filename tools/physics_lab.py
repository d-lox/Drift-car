"""Apex GP physics lab.

Drives the reference Python vehicle model (tools/physics_model.py) through
standard motorsport manoeuvres and checks the F1 car behaves the way the game
needs: quick launches, 8 usable gears, strong downforce cornering without
spinning, ERS boost, DRS, braking, reverse and the steering-direction
regression guard.

Run:  python tools/physics_lab.py         (human-readable report)
      python tools/drift.py check         (part of CI, exit code 1 on failure)
"""

from __future__ import annotations

import json
import math
import sys
from dataclasses import dataclass
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from physics_model import CarState, VehiclePhysics, apply_car_setup, load_config  # noqa: E402

DT = 1.0 / 120.0
ROOT = Path(__file__).resolve().parent.parent


@dataclass
class Check:
    name: str
    passed: bool
    detail: str


def _drive(physics: VehiclePhysics, state: CarState, seconds: float, inp: dict) -> CarState:
    for _ in range(int(round(seconds / DT))):
        state = physics.step(state, inp, DT)
    return state


def _accelerate_to(physics: VehiclePhysics, state: CarState, kmh: float, throttle: float = 1.0, boost: float = 0.0) -> CarState:
    for _ in range(int(40.0 / DT)):
        state = physics.step(state, {"throttle": throttle, "steer": 0, "brake": 0, "boost": boost}, DT)
        if physics.telemetry.speed * 3.6 >= kmh:
            break
    return state


def test_acceleration(cfg: dict) -> tuple[list[Check], dict]:
    physics = VehiclePhysics(cfg)
    state = physics.initial_state()
    t_100 = t_200 = None
    top = 0.0
    finite = True
    gears = set()
    for i in range(int(45.0 / DT)):
        state = physics.step(state, {"throttle": 1.0, "steer": 0, "brake": 0}, DT)
        kmh = physics.telemetry.speed * 3.6
        gears.add(state.gear)
        if not math.isfinite(kmh) or not math.isfinite(state.x) or not math.isfinite(state.yaw):
            finite = False
            break
        if t_100 is None and kmh >= 100:
            t_100 = i * DT
        if t_200 is None and kmh >= 200:
            t_200 = i * DT
        top = max(top, kmh)
    checks = [
        Check("0-100 km/h in 2.0-3.5 s", t_100 is not None and 2.0 <= t_100 <= 3.5, f"{t_100:.2f} s" if t_100 else "never"),
        Check("0-200 km/h under 6.5 s", t_200 is not None and t_200 < 6.5, f"{t_200:.2f} s" if t_200 else "never"),
        Check("Top speed (no boost/DRS) 300-340 km/h", 300 <= top <= 340, f"{top:.1f} km/h"),
        Check("Gearbox uses all 8 gears", gears == set(range(1, 9)), str(sorted(gears))),
        Check("Straight-line run stays finite & centred", finite and abs(state.x) < 1e-6, f"x={state.x:.2e}"),
    ]
    return checks, {"t_100": t_100, "t_200": t_200, "top_kmh": top}


def test_ers(cfg: dict) -> tuple[list[Check], dict]:
    physics = VehiclePhysics(cfg)
    state = physics.initial_state()
    start = state.ers
    t_100 = t_200 = None
    top = 0.0
    for i in range(int(20.0 / DT)):
        state = physics.step(state, {"throttle": 1.0, "steer": 0, "brake": 0, "boost": 1.0}, DT)
        kmh = physics.telemetry.speed * 3.6
        if t_100 is None and kmh >= 100:
            t_100 = i * DT
        if t_200 is None and kmh >= 200:
            t_200 = i * DT
        top = max(top, kmh)
    after_boost = state.ers
    # Regen under braking.
    for _ in range(int(2.0 / DT)):
        state = physics.step(state, {"throttle": 0.0, "steer": 0, "brake": 1.0}, DT)
    regen = state.ers - after_boost
    checks = [
        Check("Boost gives faster 0-200 km/h", t_200 is not None and t_200 < 5.6, f"{t_200:.2f} s" if t_200 else "never"),
        Check("Boost raises top speed above 340 km/h", top > 340, f"{top:.1f} km/h"),
        Check("ERS charge drains when deployed", after_boost < 0.02 and after_boost <= start, f"{start:.2f} -> {after_boost:.2f}"),
        Check("ERS regenerates under braking", regen > 0.02, f"+{regen:.3f}"),
    ]
    return checks, {"t_100_boost": t_100, "t_200_boost": t_200, "top_boost_kmh": top, "ers_regen": regen}


def test_braking_and_reverse(cfg: dict) -> tuple[list[Check], dict]:
    out = {}
    checks = []
    for start_kmh, limit in ((100, 25.0), (200, 75.0)):
        physics = VehiclePhysics(cfg)
        state = _accelerate_to(physics, physics.initial_state(), start_kmh)
        x0, z0 = state.x, state.z
        for _ in range(int(12.0 / DT)):
            state = physics.step(state, {"brake": 1.0, "steer": 0, "throttle": 0}, DT)
            if physics.telemetry.speed < 0.2:
                break
        dist = math.hypot(state.x - x0, state.z - z0)
        out[f"brake_{start_kmh}_m"] = dist
        checks.append(Check(f"{start_kmh}-0 km/h stops within {limit:.0f} m", dist < limit, f"{dist:.1f} m"))
    # Braking from 200 in a straight line must not spin the car.
    physics = VehiclePhysics(cfg)
    state = _accelerate_to(physics, physics.initial_state(), 200)
    state = _drive(physics, state, 2.5, {"brake": 1.0, "steer": 0.35, "throttle": 0})
    checks.append(Check("Braking + light steering stays straight", abs(physics.telemetry.slip_deg) < 15.0, f"slip {physics.telemetry.slip_deg:.1f} deg"))

    # Reverse latch: hold brake from standstill.
    physics = VehiclePhysics(cfg)
    state = physics.initial_state()
    state = _drive(physics, state, 4.0, {"brake": 1.0, "steer": 0, "throttle": 0})
    rev_kmh = -physics.telemetry.v_long * 3.6
    checks.append(Check("Reverse engages and is speed limited", physics.telemetry.reversing and 10 <= rev_kmh <= 36.0, f"{rev_kmh:.1f} km/h"))
    state = physics.step(state, {"throttle": 1.0, "brake": 0, "steer": 0}, DT)
    checks.append(Check("Throttle cancels reverse", not physics.telemetry.reversing, f"reversing={physics.telemetry.reversing}"))

    # Coasting to rest comes to a complete stop.
    physics = VehiclePhysics(cfg)
    state = _accelerate_to(physics, physics.initial_state(), 25)
    state = _drive(physics, state, 8.0, {"throttle": 0, "brake": 0, "steer": 0})
    checks.append(Check("Car coasts down to a full stop", physics.telemetry.speed < 0.2, f"{physics.telemetry.speed:.3f} m/s"))
    return checks, out


def test_cornering(cfg: dict) -> tuple[list[Check], dict]:
    worst = 0.0
    min_speed = 1e9
    rows = []
    for target_ms, steer, throttle in (
        (8.0, 1.0, 0.8),
        (14.0, 1.0, 0.8),
        (22.0, 1.0, 0.9),
        (30.0, 0.7, 1.0),
        (40.0, 0.5, 1.0),
        (55.0, 0.4, 1.0),
        (70.0, 0.35, 1.0),
    ):
        physics = VehiclePhysics(cfg)
        state = physics.initial_state()
        for _ in range(int(30.0 / DT)):
            state = physics.step(state, {"throttle": 1.0, "steer": 0, "brake": 0}, DT)
            if physics.telemetry.speed >= target_ms:
                break
        v0 = physics.telemetry.speed * 3.6
        max_slip = 0.0
        for _ in range(int(1.6 / DT)):
            state = physics.step(state, {"throttle": throttle, "steer": steer, "brake": 0}, DT)
            max_slip = max(max_slip, abs(physics.telemetry.slip_deg))
            min_speed = min(min_speed, physics.telemetry.speed * 3.6)
        rows.append((round(v0, 1), steer, round(max_slip, 1)))
        worst = max(worst, max_slip)

    # Brake + full steering from 100 km/h.
    physics = VehiclePhysics(cfg)
    state = _accelerate_to(physics, physics.initial_state(), 100)
    brake_slip = 0.0
    for _ in range(int(1.2 / DT)):
        state = physics.step(state, {"brake": 0.85, "steer": 1.0, "throttle": 0}, DT)
        brake_slip = max(brake_slip, abs(physics.telemetry.slip_deg))

    checks = [
        Check("Full steering is planted at all speeds (slip < 20 deg)", worst < 20.0, f"worst {worst:.1f} deg at {rows}"),
        Check("Brake + full steering from 100 km/h planted", brake_slip < 20.0, f"slip {brake_slip:.1f} deg"),
        Check("Cornering never drops below 10 km/h", min_speed > 10.0, f"min {min_speed:.1f} km/h"),
    ]
    return checks, {"max_slip_deg": worst, "brake_slip_deg": brake_slip, "min_speed_kmh": min_speed}


def test_steering_direction(cfg: dict) -> tuple[list[Check], dict]:
    """Regression guard for the v1 inverted-steering bug."""
    physics = VehiclePhysics(cfg)
    state = _accelerate_to(physics, physics.initial_state(), 60)
    x0, yaw0 = state.x, state.yaw
    state = _drive(physics, state, 1.0, {"throttle": 0.5, "steer": 1.0, "brake": 0})
    dx_right = state.x - x0
    dyaw_right = state.yaw - yaw0

    physics2 = VehiclePhysics(cfg)
    state2 = _accelerate_to(physics2, physics2.initial_state(), 60)
    x1, yaw1 = state2.x, state2.yaw
    state2 = _drive(physics2, state2, 1.0, {"throttle": 0.5, "steer": -1.0, "brake": 0})
    dx_left = state2.x - x1
    dyaw_left = state2.yaw - yaw1
    checks = [
        Check("Steer right (+1) moves car toward +X", dx_right > 0.5, f"dx={dx_right:+.2f} m"),
        Check("Steer right (+1) turns clockwise (yaw decreases)", dyaw_right < -0.05, f"dyaw={dyaw_right:+.3f} rad"),
        Check("Steer left (-1) moves car toward -X", dx_left < -0.5, f"dx={dx_left:+.2f} m"),
        Check("Steer left (-1) turns anticlockwise (yaw increases)", dyaw_left > 0.05, f"dyaw={dyaw_left:+.3f} rad"),
    ]
    return checks, {"dx_right": dx_right, "dyaw_right": dyaw_right}


def test_drs(cfg: dict) -> tuple[list[Check], dict]:
    tops = {}
    for drs in (0.0, 1.0):
        physics = VehiclePhysics(cfg)
        state = physics.initial_state()
        top = 0.0
        active_seen = False
        for _ in range(int(50.0 / DT)):
            state = physics.step(state, {"throttle": 1.0, "steer": 0, "brake": 0, "drs": drs}, DT)
            top = max(top, physics.telemetry.speed * 3.6)
            active_seen = active_seen or physics.telemetry.drs_active
        tops[drs] = (top, active_seen)

    # Preconditions: DRS must not open at low speed or while braking.
    physics = VehiclePhysics(cfg)
    state = _drive(physics, physics.initial_state(), 0.5, {"throttle": 1.0, "drs": 1.0, "brake": 0})
    low_speed_off = not physics.telemetry.drs_active
    state = _accelerate_to(physics, physics.initial_state(), 120)
    state = physics.step(state, {"throttle": 0.0, "brake": 1.0, "drs": 1.0, "steer": 0}, DT)
    brake_off = not physics.telemetry.drs_active

    checks = [
        Check("DRS opens at speed on throttle", tops[1.0][1], f"active={tops[1.0][1]}"),
        Check("DRS adds top speed (> +8 km/h)", tops[1.0][0] > tops[0.0][0] + 8.0, f"{tops[0.0][0]:.1f} -> {tops[1.0][0]:.1f} km/h"),
        Check("DRS stays shut at low speed and under braking", low_speed_off and brake_off, f"low={low_speed_off} brake={brake_off}"),
    ]
    return checks, {"top_no_drs": tops[0.0][0], "top_drs": tops[1.0][0]}


def test_surface(cfg: dict) -> tuple[list[Check], dict]:
    # Same corner entry on asphalt vs grass: grass must slow the car / lose grip.
    def corner(grip: float, drag: float) -> float:
        physics = VehiclePhysics(cfg)
        state = _accelerate_to(physics, physics.initial_state(), 120)
        for _ in range(int(0.8 / DT)):
            state = physics.step(
                state,
                {"throttle": 0.6, "steer": 0.8, "brake": 0, "grip": grip, "drag": drag},
                DT,
            )
        return physics.telemetry.speed * 3.6

    asphalt = corner(1.0, 1.0)
    grass = corner(0.6, 2.0)
    # Coast deceleration is stronger with drag multiplier.
    def coast(drag: float) -> float:
        physics = VehiclePhysics(cfg)
        state = _accelerate_to(physics, physics.initial_state(), 150)
        state = _drive(physics, state, 2.0, {"throttle": 0, "steer": 0, "brake": 0, "drag": drag})
        return physics.telemetry.speed * 3.6

    checks = [
        Check("Off-track surface slows the car", grass < asphalt - 5.0, f"{asphalt:.1f} -> {grass:.1f} km/h"),
        Check("Off-track drag increases deceleration", coast(2.0) < coast(1.0) - 5.0, f"coast {coast(1.0):.1f} vs {coast(2.0):.1f} km/h"),
    ]
    return checks, {"corner_asphalt_kmh": asphalt, "corner_grass_kmh": grass}


def test_cars(cfg: dict) -> tuple[list[Check], dict]:
    cars_path = ROOT / "config" / "cars.json"
    if not cars_path.exists():
        return [Check("config/cars.json exists", False, "missing")], {}
    cars = json.loads(cars_path.read_text(encoding="utf-8"))["cars"]
    checks: list[Check] = []
    seen_ids, seen_codes, seen_numbers = set(), set(), set()
    times = {}
    for car in cars:
        seen_ids.add(car["id"])
        seen_codes.add(car["driver"]["code"])
        seen_numbers.add(car["driver"]["number"])
        tuned = apply_car_setup(cfg, car)
        physics = VehiclePhysics(tuned)
        state = physics.initial_state()
        t100 = None
        for i in range(int(10.0 / DT)):
            state = physics.step(state, {"throttle": 1.0, "steer": 0, "brake": 0}, DT)
            if t100 is None and physics.telemetry.speed * 3.6 >= 100:
                t100 = i * DT
                break
        times[car["id"]] = t100
        ok = t100 is not None and 2.0 <= t100 <= 3.8
        checks.append(Check(f"{car['id']} ({car['driver']['code']}) 0-100 in 2.0-3.8 s", ok, f"{t100:.2f} s" if t100 else "never"))
        base_wheelbase = tuned["cgToFront"] + tuned["cgToRear"]
        if abs(base_wheelbase - tuned["wheelbase"]) > 1e-6:
            checks.append(Check(f"{car['id']} wheelbase consistent", False, f"{base_wheelbase}"))
    checks.append(Check("At least 12 original cars", len(cars) >= 12, f"{len(cars)} cars"))
    checks.append(Check("Car ids, driver codes and numbers are unique", len(seen_ids) == len(cars) == len(seen_codes) == len(seen_numbers), f"{len(seen_codes)} codes"))
    spread = max(times.values()) - min(times.values())
    checks.append(Check("Car setups make a measurable difference", spread > 0.08, f"0-100 spread {spread * 1000:.0f} ms"))
    return checks, {"cars": len(cars), "fastest_0_100": min(times.values()), "slowest_0_100": max(times.values())}


TESTS = [
    ("Acceleration", test_acceleration),
    ("ERS hybrid", test_ers),
    ("Braking & reverse", test_braking_and_reverse),
    ("Cornering", test_cornering),
    ("Steering direction", test_steering_direction),
    ("DRS", test_drs),
    ("Surfaces", test_surface),
    ("Car setups", test_cars),
]


def run_lab(cfg: dict) -> tuple[list[Check], dict]:
    checks: list[Check] = []
    summary: dict = {}
    for name, fn in TESTS:
        got, info = fn(cfg)
        checks.extend(got)
        summary[name] = info
    summary["test_acceleration"] = summary["Acceleration"]
    summary["test_cornering"] = summary["Cornering"]
    return checks, summary


def main() -> int:
    cfg = load_config()
    checks, summary = run_lab(cfg)
    failed = 0
    for check in checks:
        mark = "PASS" if check.passed else "FAIL"
        print(f"[{mark}] {check.name:<62} {check.detail}")
        if not check.passed:
            failed += 1
    acc = summary["Acceleration"]
    ers = summary["ERS hybrid"]
    brk = summary["Braking & reverse"]
    print(
        f"\n0-100 {acc['t_100']:.2f}s | 0-200 {acc['t_200']:.2f}s | top {acc['top_kmh']:.1f} km/h | "
        f"boost 0-200 {ers['t_200_boost']:.2f}s top {ers['top_boost_kmh']:.1f} km/h | "
        f"100-0 {brk['brake_100_m']:.1f} m | 200-0 {brk['brake_200_m']:.1f} m"
    )
    print(f"{len(checks) - failed}/{len(checks)} checks passed")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
