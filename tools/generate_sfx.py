"""Procedural sound-effect synthesiser for Drift Car.

Every sound in the game is generated from scratch here with Python + NumPy
(no sampled or third-party audio). The output is 16-bit mono 44.1 kHz WAV files
in public/audio, which the WebAudio engine plays with dynamic pitch, gain and
filters.

Run directly:  python tools/generate_sfx.py
Or via CLI:    python tools/drift.py assets
"""

from __future__ import annotations

import wave
from pathlib import Path

import numpy as np

SR = 44100
ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "audio"
TAU = 2.0 * np.pi

SOUNDS = [
    "engine_loop.wav",
    "tire_screech.wav",
    "crash_soft.wav",
    "crash_hard.wav",
    "whoosh.wav",
    "ui_click.wav",
    "drift_bank.wav",
]


def _write(name: str, data: np.ndarray, peak: float = 0.9) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    data = np.asarray(data, dtype=np.float64)
    data = data - np.mean(data) if name.endswith("_loop.wav") is False else data
    max_abs = float(np.max(np.abs(data))) or 1.0
    data = data / max_abs * peak
    # Tiny fade at start/end of one-shots avoids clicks on trigger.
    if not name.endswith("_loop.wav"):
        fade = min(len(data) // 4, int(SR * 0.006))
        if fade > 0:
            data[:fade] *= np.linspace(0.0, 1.0, fade)
            data[-fade:] *= np.linspace(1.0, 0.0, fade)
    pcm = np.clip(np.round(data * 32767.0), -32768, 32767).astype("<i2")
    path = OUT_DIR / name
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(SR)
        wav.writeframes(pcm.tobytes())
    return path


def _bandpass_noise(rng: np.random.Generator, n: int, lo: float, hi: float) -> np.ndarray:
    """White noise shaped in the frequency domain to a soft band."""
    raw = rng.standard_normal(n)
    spectrum = np.fft.rfft(raw)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    mask = np.zeros_like(freqs)
    inside = (freqs >= lo) & (freqs <= hi)
    # Smooth raised edges so the band does not ring.
    edge = 0.25 * (hi - lo) + 1.0
    mask[inside] = np.clip((freqs[inside] - lo) / edge, 0.0, 1.0) * np.clip((hi - freqs[inside]) / edge, 0.0, 1.0)
    shaped = np.fft.irfft(spectrum * mask, n)
    return shaped / (np.max(np.abs(shaped)) or 1.0)


def make_engine(duration: float = 2.0) -> np.ndarray:
    """Seamless engine loop: harmonic stack with a half-order burble.

    Every partial completes an integer number of cycles over `duration`, so
    the loop point is click-free. WebAudio shifts playbackRate for RPM.
    """
    n = int(SR * duration)
    t = np.arange(n) / SR
    f0 = 75.0  # 150 cycles in 2 s
    partials = [
        (0.5, 0.50, 0.20),
        (1.0, 0.78, 0.00),
        (1.5, 0.30, 1.10),
        (2.0, 0.56, 0.40),
        (2.5, 0.22, 2.00),
        (3.0, 0.34, 0.80),
        (4.0, 0.24, 1.70),
        (5.0, 0.16, 0.30),
        (6.0, 0.12, 2.40),
        (8.0, 0.08, 0.90),
        (10.0, 0.055, 1.30),
        (14.0, 0.035, 0.50),
    ]
    sig = np.zeros(n)
    for order, amp, phase in partials:
        sig += amp * np.sin(TAU * f0 * order * t + phase)
    # High "intake" shimmer: random phases, half-integer multiples of f0 keep
    # the period intact.
    rng = np.random.default_rng(7)
    for order in np.arange(18.0, 42.0, 0.5):
        amp = 0.016 * np.exp(-((order - 26.0) / 11.0) ** 2)
        sig += amp * np.sin(TAU * f0 * order * t + rng.uniform(0.0, TAU))
    firing = 0.84 + 0.11 * np.sin(TAU * 37.5 * t + 0.3) + 0.05 * np.sin(TAU * 75.0 * t)
    sig *= firing
    sig = np.tanh(sig * 1.5)
    return sig


def make_tire_screech(duration: float = 2.0) -> np.ndarray:
    """Seamless tyre squeal: FM howl + rough broadband 'rub'."""
    n = int(SR * duration)
    t = np.arange(n) / SR
    # 36 Hz, 71 Hz ... all integer cycles in 2 s -> loop safe.
    tone1 = np.sin(TAU * 1240.0 * t + 1.25 * np.sin(TAU * 36.0 * t) + 0.5 * np.sin(TAU * 71.0 * t))
    tone2 = 0.58 * np.sin(TAU * 1745.0 * t + 0.9 * np.sin(TAU * 43.0 * t) + 0.4)
    tone3 = 0.30 * np.sin(TAU * 2360.0 * t + 0.7 * np.sin(TAU * 55.0 * t))
    tone4 = 0.35 * np.sin(TAU * 615.0 * t + 0.6 * np.sin(TAU * 24.0 * t))
    tones = (tone1 + tone2 + tone3 + tone4) * (0.72 + 0.18 * np.sin(TAU * 11.5 * t) + 0.10 * np.sin(TAU * 23.0 * t))

    rng = np.random.default_rng(21)
    rough = np.zeros(n)
    # Band-limited periodic "rub" made from partials locked to 0.5 Hz grid.
    for _ in range(150):
        freq = rng.uniform(500.0, 3400.0)
        freq = round(freq * 2.0) / 2.0
        weight = np.exp(-((freq - 1700.0) / 850.0) ** 2)
        rough += weight * np.sin(TAU * freq * t + rng.uniform(0.0, TAU))
    rough /= np.max(np.abs(rough)) or 1.0
    rough *= 0.7 + 0.2 * np.sin(TAU * 19.0 * t + 0.7) + 0.1 * np.sin(TAU * 31.0 * t)
    sig = 0.42 * tones + 0.58 * rough * (0.8 + 0.2 * np.sin(TAU * 5.5 * t))
    sig = np.tanh(sig * 1.3)
    return sig


def make_crash(duration: float, seed: int, hard: bool) -> np.ndarray:
    rng = np.random.default_rng(seed)
    n = int(SR * duration)
    t = np.arange(n) / SR
    # Metal crunch: noise with a short bright attack.
    band = _bandpass_noise(rng, n, 240.0, 6500.0)
    crunch_env = np.exp(-t * (20.0 if hard else 32.0)) + 0.25 * np.exp(-t * 6.0)
    crunch = band * crunch_env

    # Low chassis thump with downward pitch sweep.
    f_start, f_end = (118.0, 36.0) if hard else (150.0, 60.0)
    sweep = f_start + (f_end - f_start) * np.clip(t / (duration * 0.7), 0.0, 1.0)
    phase = TAU * np.cumsum(sweep) / SR
    thump = np.sin(phase) * np.exp(-t * (11.0 if hard else 20.0))
    thump += 0.35 * np.sin(2.0 * phase) * np.exp(-t * 22.0)

    # Twisted-metal ring.
    metal = np.zeros(n)
    for freq, amp, decay in ((341.0, 0.24, 9.0), (617.0, 0.18, 12.0), (953.0, 0.14, 16.0), (1487.0, 0.10, 22.0)):
        metal += amp * np.sin(TAU * freq * t + rng.uniform(0.0, 0.4)) * np.exp(-t * decay)
    if hard:
        # Extra crunch layer for the heavier impacts.
        band2 = _bandpass_noise(rng, n, 900.0, 7500.0)
        crunch += 0.55 * band2 * np.exp(-t * 14.0) * (0.6 + 0.4 * np.sin(TAU * 17.0 * t))

    sig = 0.55 * crunch + (0.95 if hard else 0.75) * thump + metal
    sig = np.tanh(sig * 1.4)
    return sig


def make_whoosh(duration: float = 0.42) -> np.ndarray:
    n = int(SR * duration)
    rng = np.random.default_rng(33)
    t = np.arange(n) / SR
    low = _bandpass_noise(rng, n, 180.0, 1100.0)
    high = _bandpass_noise(rng, n, 1200.0, 4800.0)
    blend = 0.25 + 0.75 * np.clip(t / duration, 0.0, 1.0)
    env = np.sin(np.pi * np.clip(t / duration, 0.0, 1.0)) ** 2
    sig = (low * (1.0 - 0.5 * blend) + high * 0.55 * blend) * env
    return sig


def make_ui_click(duration: float = 0.11) -> np.ndarray:
    n = int(SR * duration)
    t = np.arange(n) / SR
    sig = 0.75 * np.sin(TAU * 1040.0 * t) * np.exp(-t * 62.0)
    sig += 0.45 * np.sin(TAU * 1560.0 * t + 0.4) * np.exp(-t * 78.0)
    sig += 0.25 * np.sin(TAU * 2080.0 * t) * np.exp(-t * 95.0)
    sig *= np.clip(t / 0.003, 0.0, 1.0)
    return sig


def make_drift_bank(duration: float = 0.8) -> np.ndarray:
    """Short rising bell arpeggio played when a drift score is banked."""
    n = int(SR * duration)
    t = np.arange(n) / SR
    sig = np.zeros(n)
    notes = ((0.0, 1046.50, 1.0), (0.085, 1318.51, 0.9), (0.17, 1567.98, 0.85), (0.255, 2093.00, 0.8))
    for start, freq, amp in notes:
        local = t - start
        gate = local >= 0.0
        tt = np.where(gate, local, 0.0)
        attack = np.clip(tt / 0.006, 0.0, 1.0)
        env = np.exp(-tt * 6.5) * attack * gate
        voice = np.sin(TAU * freq * tt) + 0.33 * np.sin(TAU * 2.0 * freq * tt) * np.exp(-tt * 9.0)
        voice += 0.16 * np.sin(TAU * 3.01 * freq * tt) * np.exp(-tt * 13.0)
        sig += amp * env * voice
    sig *= 1.0 - 0.15 * np.cos(TAU * 7.0 * t)
    return sig


def generate_all() -> list[Path]:
    paths: list[Path] = []
    paths.append(_write("engine_loop.wav", make_engine(2.0), peak=0.86))
    paths.append(_write("tire_screech.wav", make_tire_screech(2.0), peak=0.82))
    paths.append(_write("crash_soft.wav", make_crash(0.45, 101, hard=False), peak=0.92))
    paths.append(_write("crash_hard.wav", make_crash(0.85, 202, hard=True), peak=0.95))
    paths.append(_write("whoosh.wav", make_whoosh(0.42), peak=0.8))
    paths.append(_write("ui_click.wav", make_ui_click(0.11), peak=0.85))
    paths.append(_write("drift_bank.wav", make_drift_bank(0.8), peak=0.88))
    return paths


def verify() -> list[str]:
    problems: list[str] = []
    for name in SOUNDS:
        path = OUT_DIR / name
        if not path.exists():
            problems.append(f"missing {path.relative_to(ROOT)} (run: python tools/drift.py assets)")
            continue
        if path.stat().st_size < 1000:
            problems.append(f"{name} is suspiciously small ({path.stat().st_size} bytes)")
        try:
            with wave.open(str(path), "rb") as wav:
                if wav.getframerate() != SR or wav.getnchannels() != 1 or wav.getsampwidth() != 2:
                    problems.append(f"{name} has unexpected WAV format")
                if wav.getnframes() < SR // 10:
                    problems.append(f"{name} is shorter than 100 ms")
        except Exception as exc:  # noqa: BLE001
            problems.append(f"{name} is not a valid WAV: {exc}")
    return problems


def main() -> int:
    paths = generate_all()
    total = sum(p.stat().st_size for p in paths)
    for p in paths:
        print(f"  {p.relative_to(ROOT)}  {p.stat().st_size / 1024:.1f} KB")
    print(f"Generated {len(paths)} sounds, total {total / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
