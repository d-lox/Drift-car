#!/usr/bin/env python3
"""Turn the official circuit GeoJSON files into compact game-ready tracks.

Source data: https://github.com/bacinger/f1-circuits (MIT licence, see
data/circuits-src/LICENSE.md). The script

  * converts longitude/latitude to local metres (east = +x, south = +z so
    that the minimap is naturally north-up with canvas y pointing down),
  * closes the loop, low-pass smooths the GPS polyline and resamples it to a
    uniform ~2 m spacing so the physics / AI can assume constant ds,
  * encodes the centreline as base64-encoded Int16 centimetre deltas to keep
    src/data/circuits.json small,
  * computes sanity statistics (lap length, minimum corner radius, corners).

Run `python tools/drift.py circuits` (or `assets`) to regenerate.
"""

from __future__ import annotations

import array
import base64
import json
import math
import random
import sys
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "circuits-src"
OUT = ROOT / "src" / "data" / "circuits.json"
CONFIG = ROOT / "config" / "physics.json"
DS = 2.0

sys.path.insert(0, str(Path(__file__).resolve().parent))
from physics_model import CarState, VehiclePhysics, load_config  # noqa: E402

# Procedural elevation amplitudes (metres) by circuit theme.
ELEV_AMPS = {
    "alpine": 16.0,
    "forest": 11.0,
    "park": 7.0,
    "coast": 5.5,
    "desert": 4.0,
    "modern": 3.0,
    "city": 1.5,
}

COUNTRIES = {
    "ae": ("United Arab Emirates", "🇦🇪", "Middle East"),
    "ar": ("Argentina", "🇦🇷", "Americas"),
    "at": ("Austria", "🇦🇹", "Europe"),
    "au": ("Australia", "🇦🇺", "Oceania"),
    "az": ("Azerbaijan", "🇦🇿", "Europe"),
    "be": ("Belgium", "🇧🇪", "Europe"),
    "bh": ("Bahrain", "🇧🇭", "Middle East"),
    "br": ("Brazil", "🇧🇷", "Americas"),
    "ca": ("Canada", "🇨🇦", "Americas"),
    "cn": ("China", "🇨🇳", "Asia"),
    "de": ("Germany", "🇩🇪", "Europe"),
    "es": ("Spain", "🇪🇸", "Europe"),
    "fr": ("France", "🇫🇷", "Europe"),
    "gb": ("United Kingdom", "🇬🇧", "Europe"),
    "hu": ("Hungary", "🇭🇺", "Europe"),
    "it": ("Italy", "🇮🇹", "Europe"),
    "jp": ("Japan", "🇯🇵", "Asia"),
    "mc": ("Monaco", "🇲🇨", "Europe"),
    "mx": ("Mexico", "🇲🇽", "Americas"),
    "my": ("Malaysia", "🇲🇾", "Asia"),
    "nl": ("Netherlands", "🇳🇱", "Europe"),
    "pt": ("Portugal", "🇵🇹", "Europe"),
    "qa": ("Qatar", "🇶🇦", "Middle East"),
    "ru": ("Russia", "🇷🇺", "Europe"),
    "sa": ("Saudi Arabia", "🇸🇦", "Middle East"),
    "sg": ("Singapore", "🇸🇬", "Asia"),
    "tr": ("Türkiye", "🇹🇷", "Europe"),
    "us": ("United States", "🇺🇸", "Americas"),
    "za": ("South Africa", "🇿🇦", "Africa"),
}

# 2026 FIA Formula One World Championship calendar order.
CALENDAR_2026 = [
    "au-1953", "cn-2004", "jp-1962", "us-2022", "ca-1978", "mc-1929",
    "es-1991", "at-1969", "gb-1948", "be-1925", "hu-1986", "nl-1948",
    "it-1922", "es-2026", "az-2016", "my-1999", "sg-2008", "us-2012",
    "mx-1962", "br-1940", "us-2023", "qa-2004", "ae-2009",
]

# Per-circuit presentation metadata. name/city/length come from the GeoJSON
# when not overridden here. theme: park | forest | desert | coast | city |
# modern | alpine. time: day | golden | night. runoff in metres.
META = {
    # --- 2026 season ---
    "au-1953": dict(name="Albert Park Circuit", theme="coast", time="day", ground="grass", runoff=5.0, water=True, trees="oak", city=0.25),
    "cn-2004": dict(name="Shanghai International Circuit", theme="modern", time="day", ground="grass", runoff=8.0, water=False, trees="mixed", city=0.35),
    "jp-1962": dict(name="Suzuka International Racing Course", theme="forest", time="day", ground="grass", runoff=6.5, water=False, trees="mixed", city=0.1, bridge=[2320, 4.5]),
    "us-2022": dict(name="Miami International Autodrome", theme="coast", time="day", ground="grass", runoff=3.8, water=True, trees="palm", city=0.5, street=True),
    "ca-1978": dict(name="Circuit Gilles-Villeneuve", theme="coast", time="day", ground="grass", runoff=6.0, water=True, trees="oak", city=0.3),
    "mc-1929": dict(name="Circuit de Monaco", theme="city", time="day", ground="urban", runoff=1.6, water=True, trees="palm", city=1.0, street=True),
    "es-1991": dict(name="Circuit de Barcelona-Catalunya", theme="park", time="day", ground="grass", runoff=9.0, water=False, trees="oak", city=0.15),
    "at-1969": dict(name="Spielberg Ring", theme="alpine", time="day", ground="grass", runoff=7.5, water=False, trees="pine", city=0.05),
    "gb-1948": dict(name="Silverstone Circuit", theme="park", time="day", ground="grass", runoff=9.0, water=False, trees="oak", city=0.05),
    "be-1925": dict(name="Circuit de Spa-Francorchamps", theme="forest", time="day", ground="grass", runoff=9.0, water=False, trees="pine", city=0.0, moody=True),
    "hu-1986": dict(name="Hungaroring", theme="park", time="golden", ground="grass", runoff=6.5, water=False, trees="oak", city=0.1),
    "nl-1948": dict(name="Circuit Zandvoort", theme="coast", time="day", ground="sand", runoff=5.5, water=True, trees="dune", city=0.08),
    "it-1922": dict(name="Autodromo Nazionale Monza", theme="park", time="golden", ground="grass", runoff=8.0, water=False, trees="pine", city=0.05),
    "es-2026": dict(name="Circuito de Madring", theme="city", time="golden", ground="urban", runoff=2.2, water=False, trees="oak", city=0.9, street=True),
    "az-2016": dict(name="Baku City Circuit", theme="city", time="day", ground="urban", runoff=1.8, water=True, trees="palm", city=0.95, street=True),
    "my-1999": dict(name="Sepang International Circuit", theme="coast", time="golden", ground="grass", runoff=8.0, water=False, trees="palm", city=0.1),
    "sg-2008": dict(name="Marina Bay Street Circuit", theme="city", time="night", ground="urban", runoff=1.7, water=True, trees="palm", city=1.0, street=True, neon=True),
    "us-2012": dict(name="Circuit of the Americas", theme="park", time="golden", ground="grass", runoff=8.5, water=False, trees="oak", city=0.05),
    "mx-1962": dict(name="Autódromo Hermanos Rodríguez", theme="park", time="day", ground="grass", runoff=6.5, water=False, trees="oak", city=0.35),
    "br-1940": dict(name="Autódromo José Carlos Pace - Interlagos", theme="park", time="day", ground="grass", runoff=6.5, water=False, trees="oak", city=0.3),
    "us-2023": dict(name="Las Vegas Strip Circuit", theme="city", time="night", ground="urban", runoff=1.8, water=False, trees="palm", city=1.0, street=True, neon=True),
    "qa-2004": dict(name="Lusail International Circuit", theme="desert", time="night", ground="sand", runoff=8.0, water=False, trees="palm", city=0.05),
    "ae-2009": dict(name="Yas Marina Circuit", theme="desert", time="night", ground="sand", runoff=6.5, water=True, trees="palm", city=0.25),
    # --- legendary / classic circuits ---
    "bh-2002": dict(name="Bahrain International Circuit", theme="desert", time="night", ground="sand", runoff=9.0, water=False, trees="palm", city=0.05),
    "sa-2021": dict(name="Jeddah Corniche Circuit", theme="desert", time="night", ground="sand", runoff=2.0, water=True, trees="palm", city=0.75, street=True),
    "it-1953": dict(name="Autodromo Enzo e Dino Ferrari", theme="park", time="day", ground="grass", runoff=6.0, water=False, trees="oak", city=0.15),
    "it-1914": dict(name="Autodromo Internazionale del Mugello", theme="forest", time="day", ground="grass", runoff=8.0, water=False, trees="pine", city=0.0),
    "pt-2008": dict(name="Autódromo Internacional do Algarve", theme="park", time="golden", ground="grass", runoff=8.0, water=False, trees="oak", city=0.05),
    "tr-2005": dict(name="Istanbul Park", theme="park", time="day", ground="grass", runoff=8.0, water=True, trees="oak", city=0.1),
    "us-1909": dict(name="Indianapolis Motor Speedway", theme="park", time="day", ground="grass", runoff=5.0, water=False, trees="oak", city=0.2),
    "us-1956": dict(name="Watkins Glen International", theme="forest", time="golden", ground="grass", runoff=7.0, water=False, trees="pine", city=0.0),
    "za-1961": dict(name="Kyalami Grand Prix Circuit", theme="park", time="golden", ground="grass", runoff=7.0, water=False, trees="oak", city=0.1),
    "ar-1952": dict(name="Autódromo Oscar y Juan Gálvez", theme="park", time="golden", ground="grass", runoff=6.0, water=False, trees="oak", city=0.25),
    "br-1977": dict(name="Autódromo Internacional Nelson Piquet", theme="coast", time="day", ground="sand", runoff=5.5, water=True, trees="palm", city=0.15),
    "de-1927": dict(name="Nürburgring", theme="forest", time="day", ground="grass", runoff=6.5, water=False, trees="pine", city=0.0),
    "de-1932": dict(name="Hockenheimring", theme="forest", time="day", ground="grass", runoff=7.0, water=False, trees="pine", city=0.05),
    "fr-1960": dict(name="Circuit de Nevers Magny-Cours", theme="park", time="day", ground="grass", runoff=8.0, water=False, trees="oak", city=0.05),
    "fr-1969": dict(name="Circuit Paul Ricard", theme="coast", time="day", ground="sand", runoff=9.0, water=True, trees="dune", city=0.05),
    "pt-1972": dict(name="Autódromo do Estoril", theme="coast", time="golden", ground="grass", runoff=7.5, water=True, trees="oak", city=0.1),
    "ru-2014": dict(name="Sochi Autodrom", theme="park", time="day", ground="grass", runoff=5.0, water=True, trees="palm", city=0.45),
}
CALENDAR_NAMES = {
    "us-2023": "Las Vegas Grand Prix",
    "es-2026": "Madrid Grand Prix",
}


def log(msg: str) -> None:
    print(msg)


def _dist(a, b) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def _resample_closed(points: list[tuple[float, float]], step: float) -> list[tuple[float, float]]:
    """Linear resample of a closed loop at (approximately) `step` metres."""
    n = len(points)
    seg = [_dist(points[i], points[(i + 1) % n]) for i in range(n)]
    total = sum(seg)
    count = max(16, int(round(total / step)))
    out = []
    seg_i = 0
    acc = 0.0
    for k in range(count):
        target = total * k / count
        while seg_i < n - 1 and acc + seg[seg_i] < target:
            acc += seg[seg_i]
            seg_i += 1
        a = points[seg_i]
        b = points[(seg_i + 1) % n]
        t = (target - acc) / seg[seg_i] if seg[seg_i] > 1e-9 else 0.0
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def _smooth_closed(points: list[tuple[float, float]], sigma_points: float) -> list[tuple[float, float]]:
    n = len(points)
    radius = int(max(1, round(sigma_points * 3)))
    w = [math.exp(-0.5 * (k / sigma_points) ** 2) for k in range(-radius, radius + 1)]
    xs = [p[0] for p in points]
    zs = [p[1] for p in points]
    out = []
    for i in range(n):
        sx = sz = sw = 0.0
        for k in range(-radius, radius + 1):
            wk = w[k + radius]
            j = (i + k) % n
            sx += xs[j] * wk
            sz += zs[j] * wk
            sw += wk
        out.append((sx / sw, sz / sw))
    return out


def _unwrap_periodic(values: list[float]) -> None:
    for i in range(1, len(values)):
        while values[i] - values[i - 1] > 180.0:
            values[i] -= 360.0
        while values[i] - values[i - 1] < -180.0:
            values[i] += 360.0


def make_elevation(cid: str, n: int, ds: float, meta: dict) -> list[float]:
    """Deterministic, closed-loop elevation profile in metres (plus optional bridge bump)."""
    rng = random.Random(zlib.crc32(cid.encode("utf-8")))
    amp = ELEV_AMPS.get(meta["theme"], 5.0) * (0.45 if meta.get("street") else 1.0)
    waves = [
        (1.0, 0.55, rng.uniform(0, 2 * math.pi)),
        (2.0, 0.30, rng.uniform(0, 2 * math.pi)),
        (float(rng.choice([3, 4])), 0.15, rng.uniform(0, 2 * math.pi)),
    ]
    h = []
    for i in range(n):
        u = i / n
        h.append(amp * sum(w * math.sin(2 * math.pi * k * u + ph) for k, w, ph in waves))
    lo, hi = min(h), max(h)
    if hi - lo > 1e-6:
        h = [amp * (2 * (v - lo) / (hi - lo) - 1.0) for v in h]
    # Level the start/finish straight around zero.
    h0 = h[0]
    h = [v - h0 for v in h]
    bridge = meta.get("bridge")
    if bridge:
        center_m, rise = bridge
        ci = (center_m / ds) % n
        sigma = 26.0 / ds
        for i in range(n):
            d = abs(i - ci)
            d = min(d, n - d)
            h[i] += rise * math.exp(-0.5 * (d / sigma) ** 2)
    return h


def _encode_int16(values: list[int]) -> str:
    arr = array.array("h", values)
    if arr.itemsize != 2:
        raise ValueError("unexpected int16 size")
    if array.array("h", [1]).tobytes() != b"\x01\x00":
        arr.byteswap()
    return base64.b64encode(arr.tobytes()).decode("ascii")


_ENVELOPE_CACHE: dict = {}


def cornering_envelope(cfg: dict) -> list[tuple[float, float]]:
    """Steady-state cornering ability of the physics model: (kmax 1/m, speed m/s).

    Sweeps constant-speed full-steer circles with the Python twin so the speed
    profile respects both tyre grip and the speed-sensitive steering lock.
    """
    key = json.dumps(cfg, sort_keys=True)
    if key in _ENVELOPE_CACHE:
        return _ENVELOPE_CACHE[key]
    dt = 1.0 / 120.0
    table: list[tuple[float, float]] = []
    for kmh in range(20, 406, 5):
        v0 = kmh / 3.6
        physics = VehiclePhysics(cfg)
        state = physics.initial_state()
        state.vx = 0.0
        state.vz = -v0
        state.gear = 3
        physics.telemetry.speed = v0
        for _ in range(int(2.5 / dt)):
            err = v0 - physics.telemetry.speed
            thr = max(0.0, min(1.0, 0.45 + err * 0.9))
            brk = max(0.0, min(1.0, -err * 0.6 - 0.15)) if err < -0.4 else 0.0
            state = physics.step(state, {"throttle": thr, "brake": brk, "steer": 1.0}, dt)
        omega = abs(state.omega)
        if omega > 1e-3 and physics.telemetry.speed > 2.0:
            table.append((1.0 / (physics.telemetry.speed / omega), kmh / 3.6))
    _ENVELOPE_CACHE[key] = table
    return table


def _speed_for_curvature(table: list[tuple[float, float]], k: float, top_speed: float) -> float:
    if k <= table[-1][0]:
        return top_speed
    best = table[0][1]
    for kmax, v in table:
        if kmax >= k:
            best = v
        else:
            break
    return best


def estimate_lap(cfg: dict, pts: list[tuple[float, float]], curv: list[float], ds: float, half_width: float) -> dict:
    """Drive a clean flying lap with the Python physics twin + a simple AI driver.

    The driver follows a smooth racing line (offset towards the inside of
    corners), uses an envelope-based cornering speed + braking profile and
    curvature feed-forward Stanley steering, ERS on straights, DRS when legal.
    """
    n = len(pts)
    physics = VehiclePhysics(cfg)
    dt = 1.0 / 60.0
    env = cornering_envelope(cfg)
    a_brake = 15.5
    top_speed = 95.0
    safety = 0.94
    v_corner = []
    for k in curv:
        v_corner.append(min(top_speed, _speed_for_curvature(env, abs(k), top_speed) * safety))
    v_lim = list(v_corner)
    for _ in range(3):
        for i in range(n - 1, -1, -1):
            allowed = math.sqrt(v_lim[(i + 1) % n] ** 2 + 2.0 * a_brake * ds)
            if allowed < v_lim[i]:
                v_lim[i] = allowed

    yaw_tr = [
        math.atan2(-(pts[(i + 1) % n][0] - pts[i][0]), -(pts[(i + 1) % n][1] - pts[i][1]))
        for i in range(n)
    ]
    win = 10
    kl = [sum(curv[(i + k) % n] for k in range(-win, win + 1)) / (2 * win + 1) for i in range(n)]
    max_off = max(0.8, min(3.0, half_width - 2.0))
    lat_line = [max(-max_off, min(max_off, kk * 55.0)) for kk in kl]

    speed = max(11.0, min(40.0, v_lim[0]))
    yaw0 = yaw_tr[0]
    rx0, rz0 = math.cos(yaw0), -math.sin(yaw0)
    state = CarState(
        x=pts[0][0] + rx0 * lat_line[0],
        z=pts[0][1] + rz0 * lat_line[0],
        yaw=yaw0,
        vx=-math.sin(yaw0) * speed,
        vz=-math.cos(yaw0) * speed,
        gear=4,
        ers=physics.ers_start,
    )
    idx = 0
    passed_half = False
    t = 0.0
    max_lat = 0.0
    off_time = 0.0
    env_k = [e[0] for e in env]
    env_v = [e[1] for e in env]
    for step in range(int(360.0 / dt)):
        for _ in range(10):
            nxt = (idx + 1) % n
            cx, cz = pts[idx]
            nx, nz = pts[nxt]
            if (state.x - nx) ** 2 + (state.z - nz) ** 2 <= (state.x - cx) ** 2 + (state.z - cz) ** 2:
                idx = nxt
            else:
                break
        v = physics.telemetry.speed
        yt = yaw_tr[idx]
        rx, rz = math.cos(yt), -math.sin(yt)
        lx = pts[idx][0] + rx * lat_line[idx]
        lz = pts[idx][1] + rz * lat_line[idx]
        e_lat = (state.x - lx) * rx + (state.z - lz) * rz
        lat = (state.x - pts[idx][0]) * rx + (state.z - pts[idx][1]) * rz

        target = v_lim[idx]
        if abs(e_lat) > 2.0:
            target = min(target, max(8.0, target * 0.86))
        if v > target + 1.0:
            brake = min(1.0, (v - target) * 0.35 + 0.3)
            throttle = 0.0
        elif v > target - 0.5:
            brake = 0.0
            throttle = 0.35
        else:
            brake = 0.0
            throttle = min(1.0, 0.55 + (target - v) * 0.15)

        e_head = state.yaw - yt
        while e_head > math.pi:
            e_head -= 2 * math.pi
        while e_head < -math.pi:
            e_head += 2 * math.pi
        falloff = min(abs(v) / physics.speed_half, 4.0)
        max_angle = physics.base_angle + (physics.max_angle - physics.base_angle) / (1.0 + falloff ** physics.speed_exp)
        # curvature ability at the current speed (linear interpolation of envelope)
        if v <= env_v[0]:
            kmax_v = env_k[0]
        elif v >= env_v[-1]:
            kmax_v = env_k[-1]
        else:
            j = int((v - env_v[0]) / (env_v[1] - env_v[0]))
            j = max(0, min(len(env_v) - 2, j))
            f = (v - env_v[j]) / (env_v[j + 1] - env_v[j])
            kmax_v = env_k[j] + (env_k[j + 1] - env_k[j]) * f
        k_here = curv[idx]
        ratio_k = max(-1.2, min(1.2, k_here / max(kmax_v, 1e-4)))
        ff = max_angle * 0.96 * ratio_k
        delta = ff + 0.85 * e_head - math.atan(1.3 * e_lat / max(v, 5.0))
        steer = max(-1.0, min(1.0, delta / max_angle))

        i0 = max(1, int(6 / ds))
        i1 = max(i0 + 1, int(130 / ds))
        straight_ahead = all(abs(curv[(idx + k) % n]) < 0.0024 for k in range(i0, i1, 3))
        boost = 1.0 if (straight_ahead and abs(k_here) < 0.0015 and throttle > 0.85 and state.ers > 0.08 and v > 18.0) else 0.0
        drs = 1.0 if straight_ahead else 0.0

        max_lat = max(max_lat, abs(lat))
        if abs(lat) > half_width + 0.25:
            off_time += dt
            throttle *= 0.65
            boost = 0.0
            drs = 0.0

        state = physics.step(
            state,
            {"throttle": throttle, "brake": brake, "steer": steer, "boost": boost, "drs": drs},
            dt,
        )
        t += dt
        if idx > n // 2:
            passed_half = True
        if passed_half and idx < n // 8:
            return {"lap_s": t, "avg_kmh": (n * ds / t) * 3.6, "max_lat_m": max_lat, "off_s": off_time}
    return {"lap_s": 999.0, "avg_kmh": 0.0, "max_lat_m": max_lat, "off_s": off_time}


def process_circuit(cid: str, data: dict) -> dict:
    geo = json.loads((SRC / f"{cid}.geojson").read_text(encoding="utf-8"))
    feat = geo["features"][0]
    props = feat["properties"]
    coords = feat["geometry"]["coordinates"]
    if coords[0] == coords[-1]:
        coords = coords[:-1]
    lat0 = coords[0][1]
    cos_lat = math.cos(math.radians(lat0))
    # x = east, z = south (so the map is north-up when drawn with y = z).
    pts = [((lon - coords[0][0]) * 111320.0 * cos_lat, -(lat - lat0) * 110540.0) for lon, lat in coords]

    # 1) uniform 0.5 m resample (dense), 2) gentle low-pass, 3) uniform ds grid.
    dense = _resample_closed(pts, 0.5)
    smooth = _smooth_closed(dense, 2.4)  # sigma 2.4 samples = 1.2 m
    raw_len = 0.0
    for i in range(len(pts)):
        raw_len += _dist(pts[i], pts[(i + 1) % len(pts)])
    target_n = max(64, int(round(raw_len / DS)))
    # resample smoothed dense loop to exactly target_n uniform points
    n_dense = len(smooth)
    seg = [_dist(smooth[i], smooth[(i + 1) % n_dense]) for i in range(n_dense)]
    total = sum(seg)
    count = target_n
    out: list[tuple[float, float]] = []
    seg_i, acc = 0, 0.0
    for k in range(count):
        target = total * k / count
        while seg_i < n_dense - 1 and acc + seg[seg_i] < target:
            acc += seg[seg_i]
            seg_i += 1
        a = smooth[seg_i]
        b = smooth[(seg_i + 1) % n_dense]
        t = (target - acc) / seg[seg_i] if seg[seg_i] > 1e-9 else 0.0
        out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    # Shift so start/finish (out[0]) is at the local origin.
    ox, oz = out[0]
    out = [(x - ox, z - oz) for x, z in out]
    ds = total / count
    length = total

    # Stats: yaw, curvature, corners, min radius.
    yaws = []
    for i in range(count):
        a = out[i]
        b = out[(i + 1) % count]
        yaws.append(math.atan2(b[0] - a[0], b[1] - a[1]))
    curv = []
    for i in range(count):
        # Shortest signed delta between consecutive headings (wraps at +-pi).
        # Positive curvature = right-hand turn (clockwise), matching the game's
        # physics convention where turning right decreases rotation.y.
        d = yaws[i] - yaws[(i + 1) % count]
        d = (d + math.pi) % (2.0 * math.pi) - math.pi
        curv.append(d / ds)
    # smooth curvature over +-3 samples (6 m)
    ksm = []
    for i in range(count):
        ksm.append(sum(curv[(i + k) % count] for k in range(-3, 4)) / 7.0)
    min_radius = 1e9
    for k in ksm:
        if abs(k) > 1e-5:
            min_radius = min(min_radius, 1.0 / abs(k))
    corners = 0
    in_corner = False
    gap = 0
    for k in ksm:
        if abs(k) > 1.0 / 220.0:
            if not in_corner:
                corners += 1
                in_corner = True
            gap = 0
        elif in_corner:
            gap += 1
            if gap > 12:
                in_corner = False
    if corners < 4:
        corners = 4

    # Encode centreline: first point absolute (m), then Int16 cm deltas.
    deltas = array.array("h")
    for i in range(1, count):
        dx = int(round((out[i][0] - out[i - 1][0]) * 100.0))
        dz = int(round((out[i][1] - out[i - 1][1]) * 100.0))
        if not (-32768 <= dx <= 32767 and -32768 <= dz <= 32767):
            raise ValueError(f"{cid}: delta out of Int16 range")
        deltas.append(dx)
        deltas.append(dz)
    if array.array("h", [1]).tobytes() != b"\x01\x00":
        # Big-endian host: byteswap so the payload is always little-endian.
        deltas.byteswap()
    b64 = base64.b64encode(deltas.tobytes()).decode("ascii")

    meta = META[cid]
    country, flag, region = COUNTRIES[cid.split("-")[0]]
    official_len = int(props.get("length") or round(length))
    half_width = 5.2 if meta.get("street") else 7.0
    kerb_width = 1.1
    barrier = round(half_width + kerb_width + meta["runoff"] + 0.9, 2)

    elev = make_elevation(cid, count, ds, meta)
    elev_cm = [int(round(v * 100.0)) for v in elev]
    lap = estimate_lap(load_config(CONFIG), out, ksm, ds, half_width)
    target_lap = round(lap["lap_s"] * 0.975, 2)

    entry = {
        "id": cid,
        "name": meta["name"],
        "city": props["Location"],
        "country": country,
        "flag": flag,
        "region": region,
        "round": CALENDAR_2026.index(cid) + 1 if cid in CALENDAR_2026 else None,
        "lengthM": official_len,
        "simLengthM": round(length, 1),
        "ds": round(ds, 5),
        "n": count,
        "x0": round(out[0][0], 2),
        "z0": round(out[0][1], 2),
        "deltas": b64,
        "elev": _encode_int16(elev_cm),
        "elevRangeM": round(max(elev) - min(elev), 1),
        "halfWidth": half_width,
        "kerbWidth": kerb_width,
        "barrierM": barrier,
        "turns": corners,
        "minRadiusM": round(min_radius, 1),
        "targetLapS": target_lap,
        "refLapS": round(lap["lap_s"], 2),
        "refAvgKmh": round(lap["avg_kmh"], 1),
        "street": bool(meta.get("street", False)),
        "runoff": meta["runoff"],
        "theme": meta["theme"],
        "time": meta["time"],
        "ground": meta["ground"],
        "water": bool(meta.get("water", False)),
        "trees": meta["trees"],
        "city": meta["city"],
        "neon": bool(meta.get("neon", False)),
        "moody": bool(meta.get("moody", False)),
        "bridge": meta.get("bridge"),
    }
    if cid in CALENDAR_NAMES:
        entry["event"] = CALENDAR_NAMES[cid]
    elif cid in CALENDAR_2026:
        # Derive the Grand Prix name from the country ("Australian Grand Prix").
        entry["event"] = country + " Grand Prix"
    else:
        entry["event"] = props["Name"]
    return entry


def build() -> list[dict]:
    ids = [f.stem for f in sorted(SRC.glob("*.geojson"))]
    missing_meta = [i for i in ids if i not in META]
    if missing_meta:
        raise SystemExit("No META entry for: " + ", ".join(missing_meta))
    entries = [process_circuit(cid, {}) for cid in ids]
    entries.sort(key=lambda e: (e["round"] is None, e["round"] or 0, e["name"]))
    return entries


def generate_all() -> list[Path]:
    circuits = build()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    env = cornering_envelope(load_config(CONFIG))
    payload = {
        "source": "https://github.com/bacinger/f1-circuits (MIT licence)",
        "series": "2026 FIA Formula One World Championship calendar + classic circuits",
        "count": len(circuits),
        "envelope": [[round(k, 5), round(v, 2)] for k, v in env],
        "circuits": circuits,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return [OUT]


def verify() -> list[str]:
    problems: list[str] = []
    if not OUT.exists():
        return [f"missing {OUT.relative_to(ROOT)} (run: python tools/drift.py circuits)"]
    data = json.loads(OUT.read_text(encoding="utf-8"))
    circuits = data.get("circuits", [])
    if len(circuits) < 23:
        problems.append(f"expected at least 23 circuits, found {len(circuits)}")
    seen = set()
    for c in circuits:
        cid = c["id"]
        if cid in seen:
            problems.append(f"duplicate circuit {cid}")
        seen.add(cid)
        if c["n"] < 100:
            problems.append(f"{cid}: too few centreline samples ({c['n']})")
        raw = base64.b64decode(c["deltas"])
        if len(raw) != (c["n"] - 1) * 4:
            problems.append(f"{cid}: delta payload size mismatch")
        ratio = c["simLengthM"] / c["lengthM"]
        if not (0.9 <= ratio <= 1.1):
            problems.append(f"{cid}: simulated length {c['simLengthM']} differs from official {c['lengthM']}")
        if not (c["minRadiusM"] >= 4.0):
            problems.append(f"{cid}: suspiciously tight radius {c['minRadiusM']} m")
        if c["time"] not in ("day", "golden", "night"):
            problems.append(f"{cid}: bad time of day {c['time']}")
        elev_raw = base64.b64decode(c.get("elev", ""))
        if len(elev_raw) != c["n"] * 2:
            problems.append(f"{cid}: elevation payload size mismatch")
        if not (c.get("targetLapS", 0) > 20.0):
            problems.append(f"{cid}: missing target lap time")
        if not (c.get("targetLapS", 0) < c.get("refLapS", 1e9)):
            problems.append(f"{cid}: target lap should be faster than reference lap")
        if c.get("barrierM", 0) <= c.get("halfWidth", 0) + 1.5:
            problems.append(f"{cid}: barrier too close to track edge")
    rounds = sorted(c["round"] for c in circuits if c["round"])
    if rounds != list(range(1, 24)):
        problems.append("2026 calendar rounds are not exactly 1..23")
    return problems


def summary() -> str:
    data = json.loads(OUT.read_text(encoding="utf-8"))
    lines = []
    for c in data["circuits"]:
        star = f"R{c['round']:02d}" if c["round"] else "CLS"
        lines.append(
            f"{star}  {c['id']:8s} {c['name'][:34]:34s} {c['simLengthM']/1000:5.2f} km  {c['turns']:2d}T  "
            f"R{c['minRadiusM']:4.1f}  y{c['elevRangeM']:4.1f}  lap {c['refLapS']:6.1f}s -> {c['targetLapS']:6.1f}s  {c['theme']}/{c['time']}"
        )
    return "\n".join(lines)


if __name__ == "__main__":
    for path in generate_all():
        print(f"wrote {path.relative_to(ROOT)} ({path.stat().st_size / 1024:.0f} KB)")
    print(summary())
    probs = verify()
    if probs:
        print("PROBLEMS:")
        for p in probs:
            print("  -", p)
        raise SystemExit(1)
    print("All circuits valid.")
