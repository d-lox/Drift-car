#!/usr/bin/env python3
"""Drift Car developer CLI.

Everything Python does in this project is reachable from one entry point:

    python tools/drift.py assets          regenerate SFX, logo, icon and splash art
    python tools/drift.py check           run the physics lab + asset checks (used by CI)
    python tools/drift.py sim             run the physics lab with a summary
    python tools/drift.py sim -s drift -v print the drift test's telemetry curve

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

    print("Synthesising sound effects with NumPy...")
    for path in generate_sfx.generate_all():
        print(f"  {path.relative_to(ROOT)}  {path.stat().st_size / 1024:.1f} KB")

    print("Drawing original logo / icon / splash art with Pillow...")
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
    acc = summary["test_acceleration"]
    drift = summary["test_drift"]
    print(
        f"  Summary: 0-100 {acc['t_100']:.2f}s | 0-200 {acc['t_200']:.1f}s | "
        f"top {acc['top_kmh']:.1f} km/h | drift peak {drift['peak_slip_deg']:.1f} deg"
    )

    print("== Physics config sanity ==")
    wheelbase = cfg["cgToFront"] + cfg["cgToRear"]
    if abs(wheelbase - cfg["wheelbase"]) > 1e-6:
        print("  FAIL wheelbase does not equal cgToFront + cgToRear")
        failures += 1
    else:
        print(f"[PASS] wheelbase {wheelbase:.2f} m matches cgToFront + cgToRear")
    if cfg["mass"] <= 0 or cfg["yawInertia"] <= 0 or cfg["tire"]["muFront"] <= 0:
        print("  FAIL non-positive mass / inertia / grip in config/physics.json")
        failures += 1
    else:
        print("[PASS] mass, yaw inertia and tyre grip are positive")

    print("== Generated assets ==")
    asset_problems = generate_sfx.verify() + generate_brand_assets.ensure_exist()
    if asset_problems:
        failures += len(asset_problems)
        for problem in asset_problems:
            print(f"  FAIL {problem}")
    else:
        print("[PASS] 7 synthesised WAV effects present and well-formed")
        print("[PASS] logo, icon layers, splash and in-game branding present")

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
        "corner": ("Cornering", physics_lab.test_cornering),
        "drift": ("Handbrake drift", physics_lab.test_drift),
        "recovery": ("Drift recovery", physics_lab.test_recovery),
        "brake": ("Braking & reverse", physics_lab.test_braking_and_reverse),
    }
    chosen = list(scenarios) if args.scenario == "all" else [args.scenario]
    failures = 0
    for name in chosen:
        title, fn = scenarios[name]
        checks, info = fn(cfg)
        failures += _print_checks(title, checks, info)

    if args.verbose and (args.scenario in ("drift", "all")):
        run = physics_lab.drift_run(cfg)
        print("\nDrift telemetry (t, speed km/h, slip deg, yaw rad/s):")
        for sample in run["samples"]:
            if round(sample["t"] * 120) % 24 == 0:
                print(
                    f"  t={sample['t']:4.2f}s  v={sample['speed']:6.1f}  "
                    f"slip={sample['slip']:7.2f}  yaw_rate={sample['omega']:+.3f}"
                )

    return 1 if failures else 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="drift.py",
        description="Drift Car developer CLI (assets, checks and physics simulation).",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_assets = sub.add_parser("assets", help="regenerate SFX and brand art")
    p_assets.set_defaults(func=cmd_assets)

    p_check = sub.add_parser("check", help="run the physics lab and asset checks")
    p_check.set_defaults(func=cmd_check)

    p_sim = sub.add_parser("sim", help="simulate physics scenarios")
    p_sim.add_argument(
        "--scenario",
        "-s",
        choices=["all", "accel", "corner", "drift", "recovery", "brake"],
        default="all",
        help="which manoeuvre to simulate (default: all)",
    )
    p_sim.add_argument("--verbose", "-v", action="store_true", help="print drift telemetry samples")
    p_sim.set_defaults(func=cmd_sim)

    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    return args.func(args)


if __name__ == "__main__":
    raise SystemExit(main())
