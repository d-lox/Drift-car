#!/usr/bin/env python3
"""Apex GP developer CLI (kept at tools/drift.py for CI compatibility).

Everything Python does in this project is reachable from one entry point:

    python tools/drift.py assets          regenerate SFX, music, logo, icons, splash
    python tools/drift.py check           run the physics lab + asset checks (used by CI)
    python tools/drift.py sim             run every physics lab scenario
    python tools/drift.py sim -s ers -v   inspect one scenario with its details

The Android project itself is configured by tools/configure_android.py, which
is invoked by the GitHub Actions workflow after `npx cap add android`.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

TOOLS = Path(__file__).resolve().parent
ROOT = TOOLS.parent
sys.path.insert(0, str(TOOLS))


def cmd_assets(_args: argparse.Namespace) -> int:
    import generate_brand_assets
    import generate_sfx

    print("Synthesising F1 sound effects + music loops with NumPy...")
    for path in generate_sfx.generate_all():
        print(f"  {path.relative_to(ROOT)}  {path.stat().st_size / 1024:.1f} KB")

    print("Drawing original F1 logo / icon / splash art with Pillow...")
    for path in generate_brand_assets.generate_all():
        print(f"  {path.relative_to(ROOT)}  {path.stat().st_size / 1024:.1f} KB")

    problems = generate_sfx.verify() + generate_brand_assets.ensure_exist()
    if problems:
        print("Asset problems:")
        for problem in problems:
            print(f"  - {problem}")
        return 1
    print("All web assets generated and verified.")
    return 0


def cmd_check(_args: argparse.Namespace) -> int:
    import generate_brand_assets
    import generate_sfx
    import physics_lab
    from physics_model import load_config

    failures = 0
    print("== Physics lab ==")
    cfg = load_config()
    checks, summary = physics_lab.run_lab(cfg)
    for check in checks:
        mark = "PASS" if check.passed else "FAIL"
        print(f"[{mark}] {check.name:<62} {check.detail}")
        if not check.passed:
            failures += 1
    acc = summary["Acceleration"]
    boost = summary["ERS hybrid"]
    brk = summary["Braking & reverse"]
    corner = summary["Cornering"]
    print(
        f"  Summary: 0-100 {acc['t_100']:.2f}s | 0-200 {acc['t_200']:.2f}s | top {acc['top_kmh']:.1f} km/h | "
        f"boost top {boost['top_boost_kmh']:.1f} km/h | 100-0 {brk['brake_100_m']:.1f} m | "
        f"worst corner slip {corner.get('max_slip_deg', 0.0):.1f} deg"
    )

    print("== Physics config sanity ==")
    wheelbase = cfg["cgToFront"] + cfg["cgToRear"]
    if abs(wheelbase - cfg["wheelbase"]) > 1e-6:
        print("  FAIL wheelbase does not equal cgToFront + cgToRear")
        failures += 1
    else:
        print(f"[PASS] wheelbase {wheelbase:.2f} m matches cgToFront + cgToRear")
    if cfg["mass"] <= 0 or cfg["yawInertia"] <= 0 or cfg["tyres"]["muFront"] <= 0 or cfg["tyres"]["muRear"] <= 0:
        print("  FAIL non-positive mass / inertia / grip in config/physics.json")
        failures += 1
    else:
        print("[PASS] mass, yaw inertia and tyre grip are positive")
    ratios = cfg["gearbox"]["ratios"]
    if len(ratios) != 8 or any(b >= a for a, b in zip(ratios, ratios[1:])):
        print("  FAIL gearbox should have 8 strictly decreasing ratios")
        failures += 1
    else:
        print("[PASS] 8-speed gearbox ratios are strictly decreasing")

    print("== Generated assets ==")
    asset_problems = generate_sfx.verify() + generate_brand_assets.ensure_exist()
    if asset_problems:
        failures += len(asset_problems)
        for problem in asset_problems:
            print(f"  FAIL {problem}")
    else:
        print(f"[PASS] {len(generate_sfx.SOUNDS)} synthesised SFX + {len(generate_sfx.MUSIC)} music loops present and well-formed")
        print("[PASS] F1 logo, icon layers, splash and in-game branding present")

    print("-" * 78)
    if failures:
        print(f"FAILED: {failures} problem(s) found")
        return 1
    print("All Python checks passed.")
    return 0


def _print_checks(title: str, checks, info: dict | None = None) -> int:
    print(f"== {title} ==")
    failed = 0
    for check in checks:
        mark = "PASS" if check.passed else "FAIL"
        print(f"[{mark}] {check.name:<62} {check.detail}")
        if not check.passed:
            failed += 1
    if info:
        parts = []
        for key, value in info.items():
            if isinstance(value, float):
                parts.append(f"{key}={value:.3f}")
            else:
                parts.append(f"{key}={value}")
        print("  " + "  ".join(parts))
    return failed


def cmd_sim(args: argparse.Namespace) -> int:
    import physics_lab
    from physics_model import load_config

    cfg = load_config()
    scenarios = {
        "accel": ("Acceleration", physics_lab.test_acceleration),
        "ers": ("ERS hybrid", physics_lab.test_ers),
        "brake": ("Braking & reverse", physics_lab.test_braking_and_reverse),
        "corner": ("Cornering", physics_lab.test_cornering),
        "steering": ("Steering direction", physics_lab.test_steering_direction),
        "drs": ("DRS", physics_lab.test_drs),
        "surface": ("Surfaces", physics_lab.test_surface),
        "cars": ("Car setups", physics_lab.test_cars),
    }
    chosen = list(scenarios) if args.scenario == "all" else [args.scenario]
    failures = 0
    for name in chosen:
        title, fn = scenarios[name]
        checks, info = fn(cfg)
        failures += _print_checks(title, checks, info)

    if args.verbose:
        cars = [c for c in (cfg.get("_cars") or [])]
        if cars:
            print("  cars:", ", ".join(cars))
    return 1 if failures else 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="drift.py",
        description="Apex GP developer CLI (assets, checks and physics simulation).",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_assets = sub.add_parser("assets", help="regenerate SFX, music and brand art")
    p_assets.set_defaults(func=cmd_assets)

    p_check = sub.add_parser("check", help="run the physics lab and asset checks")
    p_check.set_defaults(func=cmd_check)

    p_sim = sub.add_parser("sim", help="simulate physics scenarios")
    p_sim.add_argument(
        "--scenario",
        "-s",
        choices=["all", "accel", "ers", "brake", "corner", "steering", "drs", "surface", "cars"],
        default="all",
        help="which manoeuvre to simulate (default: all)",
    )
    p_sim.add_argument("--verbose", "-v", action="store_true", help="print extra scenario details")
    p_sim.set_defaults(func=cmd_sim)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
