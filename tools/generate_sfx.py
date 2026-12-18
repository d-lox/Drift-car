"""Procedural sound-effect + music synthesiser for Apex GP.

Every sound in the game is generated from scratch here with Python + NumPy
(no sampled or third-party audio). One-shots are 16-bit mono 44.1 kHz WAV
files; the three seamless music loops are 16-bit stereo 32 kHz WAV files.
The WebAudio engine in src/audio.js layers live-synthesised engine / wind /
tyre sound on top and plays these samples through a fixed mixer.

Run directly:  python tools/generate_sfx.py
Or via CLI:    python tools/drift.py assets
"""

from __future__ import annotations

import math
import wave
from pathlib import Path

import numpy as np

SR = 44100
SR_MUSIC = 32000
ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "public" / "audio"
TAU = 2.0 * np.pi

# One-shot effects (mono, 44.1 kHz).
SOUNDS = [
    "ui_click.wav",
    "ui_back.wav",
    "ui_toggle.wav",
    "ui_open.wav",
    "countdown_beep.wav",
    "countdown_go.wav",
    "shift.wav",
    "lap.wav",
    "best_lap.wav",
    "final_lap.wav",
    "finish.wav",
    "crash_soft.wav",
    "crash_hard.wav",
    "scrape.wav",
    "boost.wav",
    "drs.wav",
    "wrong_way.wav",
    "medal.wav",
    "recover.wav",
]

# Looping background music (stereo, 32 kHz).
MUSIC = [
    "music_paddock.wav",
    "music_drive.wav",
    "music_night.wav",
]

ALL_FILES = SOUNDS + MUSIC


# ----------------------------------------------------------------- helpers ----
def _write(name: str, data: np.ndarray, peak: float = 0.9, sr: int = SR, loop: bool = False) -> Path:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    data = np.asarray(data, dtype=np.float64)
    if data.ndim == 1:
        data = data[:, None]
    if not loop:
        data = data - np.mean(data, axis=0, keepdims=True)
    max_abs = float(np.max(np.abs(data))) or 1.0
    data = data / max_abs * peak
    if not loop:
        fade = min(len(data) // 4, int(sr * 0.005))
        if fade > 0:
            ramp = np.linspace(0.0, 1.0, fade)[:, None]
            data[:fade] *= ramp
            data[-fade:] *= ramp[::-1]
    pcm = np.clip(np.round(data * 32767.0), -32768, 32767).astype("<i2")
    path = OUT_DIR / name
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(data.shape[1])
        wav.setsampwidth(2)
        wav.setframerate(sr)
        wav.writeframes(pcm.tobytes())
    return path


def _bandpass_noise(rng: np.random.Generator, n: int, lo: float, hi: float, sr: int = SR) -> np.ndarray:
    """White noise shaped in the frequency domain to a soft band."""
    raw = rng.standard_normal(n)
    spectrum = np.fft.rfft(raw)
    freqs = np.fft.rfftfreq(n, 1.0 / sr)
    mask = np.zeros_like(freqs)
    inside = (freqs >= lo) & (freqs <= hi)
    edge = 0.25 * (hi - lo) + 1.0
    mask[inside] = np.clip((freqs[inside] - lo) / edge, 0.0, 1.0) * np.clip((hi - freqs[inside]) / edge, 0.0, 1.0)
    shaped = np.fft.irfft(spectrum * mask, n)
    return shaped / (np.max(np.abs(shaped)) or 1.0)


def _env(t: np.ndarray, attack: float, decay: float) -> np.ndarray:
    a = np.clip(t / max(attack, 1e-5), 0.0, 1.0)
    return a * np.exp(-np.maximum(0.0, t - attack) / max(decay, 1e-5))


def _sweep_sine(t: np.ndarray, f0: float, f1: float, curve: float = 1.0) -> np.ndarray:
    dur = max(t[-1], 1e-5)
    u = np.clip(t / dur, 0.0, 1.0) ** curve
    freq = f0 + (f1 - f0) * u
    phase = TAU * np.cumsum(freq) / SR
    return np.sin(phase)


def _bell(freq: float, dur: float, decay: float, detune: float = 0.0, partials=((1.0, 1.0), (2.0, 0.35), (3.0, 0.16), (4.2, 0.07)), sr: int = SR) -> np.ndarray:
    n = int(sr * dur)
    t = np.arange(n) / sr
    out = np.zeros(n)
    for mult, amp in partials:
        out += amp * np.sin(TAU * freq * mult * (1.0 + detune) * t) * np.exp(-t * decay * (0.7 + 0.45 * mult))
    a = np.clip(t / 0.004, 0, 1)
    r = np.clip((dur - t) / 0.02, 0, 1)
    return out * a * r


# -------------------------------------------------------------- one-shots -----
def make_ui_click() -> np.ndarray:
    n = int(SR * 0.085)
    t = np.arange(n) / SR
    body = _sweep_sine(t, 1500.0, 880.0, 0.6) * np.exp(-t * 55.0)
    tick = np.sin(TAU * 3200.0 * t) * np.exp(-t * 260.0)
    return 0.85 * body + 0.25 * tick


def make_ui_back() -> np.ndarray:
    n = int(SR * 0.12)
    t = np.arange(n) / SR
    body = _sweep_sine(t, 760.0, 400.0, 0.8) * _env(t, 0.003, 0.045)
    return 0.9 * body + 0.1 * np.sin(TAU * 190.0 * t) * _env(t, 0.002, 0.03)


def make_ui_toggle() -> np.ndarray:
    n = int(SR * 0.11)
    t = np.arange(n) / SR
    f = np.where(t < 0.045, 1050.0, 1620.0)
    sig = np.sin(TAU * np.cumsum(f) / SR) * np.exp(-((t % 0.055) * 38.0))
    return sig


def make_ui_open() -> np.ndarray:
    n = int(SR * 0.3)
    out = np.zeros(n)
    for i, (freq, at) in enumerate(((880.0, 0.0), (1318.5, 0.055), (1760.0, 0.11))):
        m = int((0.3 - at) * SR)
        tt = np.arange(m) / SR
        sig = np.sin(TAU * freq * tt) * _env(tt, 0.004, 0.075) * (0.8 + 0.1 * i)
        sig += 0.25 * np.sin(TAU * freq * 2 * tt) * _env(tt, 0.004, 0.04)
        start = int(at * SR)
        out[start : start + m] += sig[: n - start]
    return out


def make_countdown_beep() -> np.ndarray:
    dur = 0.34
    n = int(SR * dur)
    t = np.arange(n) / SR
    sig = np.sin(TAU * 740.0 * t) + 0.32 * np.sin(TAU * 1480.0 * t) + 0.14 * np.sin(TAU * 2220.0 * t)
    env = np.clip(t / 0.006, 0, 1) * np.clip((dur - t) / 0.05, 0, 1)
    env *= 0.86 + 0.14 * np.exp(-t * 10.0)
    return sig * env


def make_countdown_go() -> np.ndarray:
    dur = 0.72
    n = int(SR * dur)
    t = np.arange(n) / SR
    chord = (
        np.sin(TAU * 880.0 * t)
        + 0.7 * np.sin(TAU * 1318.5 * t)
        + 0.5 * np.sin(TAU * 1760.0 * t)
        + 0.25 * np.sin(TAU * 2637.0 * t)
    )
    env = np.clip(t / 0.004, 0, 1) * np.exp(-t * 3.4) * np.clip((dur - t) / 0.05, 0, 1)
    rng = np.random.default_rng(5)
    air = _bandpass_noise(rng, n, 1800.0, 7000.0) * np.exp(-t * 6.0) * 0.22
    return chord * env + air


def make_shift() -> np.ndarray:
    dur = 0.1
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(11)
    clack = _bandpass_noise(rng, n, 1200.0, 5200.0) * np.exp(-t * 95.0)
    thump = np.sin(TAU * _sweep_sine(t, 190.0, 110.0) * 0.0 + TAU * 150.0 * t) * np.exp(-t * 46.0)
    ping = np.sin(TAU * 2350.0 * t) * np.exp(-t * 80.0) * 0.25
    return 0.7 * clack + 0.8 * thump + ping


def make_lap() -> np.ndarray:
    dur = 0.75
    n = int(SR * dur)
    out = np.zeros(n)
    for freq, at, amp in ((987.77, 0.0, 0.9), (1318.51, 0.12, 1.0)):
        b = _bell(freq, 0.55, 4.2)
        start = int(at * SR)
        m = min(len(b), n - start)
        out[start : start + m] += amp * b[:m]
    return out


def make_best_lap() -> np.ndarray:
    dur = 1.25
    n = int(SR * dur)
    out = np.zeros(n)
    notes = ((1046.5, 0.0, 0.7), (1318.5, 0.09, 0.75), (1568.0, 0.18, 0.8), (2093.0, 0.27, 0.95))
    for freq, at, amp in notes:
        b = _bell(freq, 0.95, 3.0)
        start = int(at * SR)
        m = min(len(b), n - start)
        out[start : start + m] += amp * b[:m]
    # Shimmer tail.
    t = np.arange(n) / SR
    sh = np.sin(TAU * 4186.0 * t) * np.sin(TAU * 6.0 * t) * np.exp(-np.maximum(0.0, t - 0.25) * 3.6) * (t > 0.25)
    return out + 0.08 * sh


def make_final_lap() -> np.ndarray:
    dur = 0.95
    n = int(SR * dur)
    out = np.zeros(n)
    for at, f0 in ((0.0, 880.0), (0.22, 880.0), (0.44, 1174.66)):
        tt = np.arange(int(0.3 * SR)) / SR
        tone = np.sin(TAU * f0 * tt) + 0.4 * np.sin(TAU * f0 * 1.5 * tt) + 0.2 * np.sign(np.sin(TAU * f0 * 0.5 * tt)) * 0.3
        tone *= np.exp(-tt * 9.0) * np.clip(tt / 0.004, 0, 1)
        start = int(at * SR)
        m = min(len(tone), n - start)
        out[start : start + m] += tone[:m]
    return out


def make_finish() -> np.ndarray:
    dur = 1.75
    n = int(SR * dur)
    out = np.zeros(n)
    # Rising fanfare: C5 E5 G5 C6 then a held major chord with bells.
    seq = ((523.25, 0.0, 0.55, 0.72), (659.25, 0.12, 0.55, 0.74), (783.99, 0.24, 0.55, 0.78), (1046.5, 0.36, 1.2, 0.95))
    for freq, at, length, amp in seq:
        b = _bell(freq, length, 2.6, partials=((1.0, 1.0), (2.0, 0.45), (3.0, 0.22), (5.0, 0.08)))
        start = int(at * SR)
        m = min(len(b), n - start)
        out[start : start + m] += amp * b[:m]
    for freq, amp in ((261.63, 0.38), (329.63, 0.34), (392.0, 0.3)):
        tt = np.arange(n) / SR
        pad = np.sin(TAU * freq * tt) * np.clip(tt / 0.06, 0, 1) * np.exp(-np.maximum(0.0, tt - 0.38) * 2.1) * (tt >= 0.36)
        out += amp * pad
    return out


def make_crash_soft() -> np.ndarray:
    dur = 0.42
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(31)
    crunch = _bandpass_noise(rng, n, 220.0, 2600.0) * _env(t, 0.002, 0.075)
    thud = np.sin(TAU * 92.0 * t + 1.6 * np.sin(TAU * 38.0 * t) * np.exp(-t * 18.0)) * np.exp(-t * 17.0)
    return 0.78 * crunch + 0.8 * thud


def make_crash_hard() -> np.ndarray:
    dur = 0.92
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(47)
    crunch = _bandpass_noise(rng, n, 130.0, 6200.0) * _env(t, 0.0015, 0.15)
    boom = np.sin(TAU * 62.0 * t + 2.2 * np.sin(TAU * 31.0 * t) * np.exp(-t * 9.0)) * np.exp(-t * 8.5)
    metal = np.zeros(n)
    for freq, amp, dec in ((412.0, 0.3, 11.0), (733.0, 0.24, 13.0), (1186.0, 0.18, 16.0), (1873.0, 0.12, 20.0), (2950.0, 0.08, 24.0)):
        metal += amp * np.sin(TAU * freq * t + rng.uniform(0, TAU)) * np.exp(-t * dec)
    glass = _bandpass_noise(rng, n, 2800.0, 9000.0) * _env(t, 0.003, 0.22) * 0.3
    return 0.95 * crunch + 0.95 * boom + metal + glass


def make_scrape() -> np.ndarray:
    dur = 0.52
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(53)
    grit = _bandpass_noise(rng, n, 700.0, 5200.0)
    mod = 0.55 + 0.45 * np.sin(TAU * 47.0 * t + 0.8 * np.sin(TAU * 13.0 * t))
    ring = np.zeros(n)
    for freq in (1180.0, 1730.0, 2410.0):
        ring += 0.16 * np.sin(TAU * freq * t + 2.4 * np.sin(TAU * freq * 0.5 * t))
    env = np.clip(t / 0.02, 0, 1) * np.clip((dur - t) / 0.12, 0, 1)
    return (0.8 * grit * mod + ring * (0.5 + 0.5 * mod)) * env


def make_boost() -> np.ndarray:
    dur = 0.78
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(61)
    noise = rng.standard_normal(n)
    spectrum = np.fft.rfft(noise)
    freqs = np.fft.rfftfreq(n, 1.0 / SR)
    sweep_curve = 400.0 + 4200.0 * (t / dur) ** 1.5
    # Shape bins by distance to the moving sweep frequency.
    shaped = np.zeros(n)
    frame_centres = np.linspace(0, 1, 12)
    for k, c in enumerate(frame_centres):
        centre = 400.0 + 4200.0 * (c**1.5)
        window = np.clip(1.0 - np.abs(t - c * dur) / (dur * 0.22), 0.0, 1.0) ** 2
        band = _bandpass_noise(rng, n, centre * 0.6, min(centre * 1.7, SR * 0.45))
        shaped += band * window
    shaped /= np.max(np.abs(shaped)) or 1.0
    whine = _sweep_sine(t, 320.0, 1900.0, 1.4) + 0.4 * _sweep_sine(t, 640.0, 3800.0, 1.4)
    rumble = np.sin(TAU * 58.0 * t) * 0.5
    env = np.clip(t / 0.07, 0, 1) * np.clip((dur - t) / 0.22, 0, 1)
    return (0.75 * shaped + 0.4 * whine * np.exp(-t * 1.2) + 0.45 * rumble) * env


def make_drs() -> np.ndarray:
    dur = 0.38
    n = int(SR * dur)
    t = np.arange(n) / SR
    flutter = 26.0 + 34.0 * (t / dur)
    phase = TAU * np.cumsum(flutter) / SR
    whirr = np.sign(np.sin(TAU * 420.0 * t * (1.0 + 0.5 * t / dur))) * 0.22 + np.sin(TAU * 840.0 * t + 2.5 * np.sin(phase))
    whirr += 0.35 * _sweep_sine(t, 1500.0, 900.0, 1.0)
    env = np.clip(t / 0.008, 0, 1) * np.clip((dur - t) / 0.08, 0, 1)
    rng = np.random.default_rng(71)
    clack = _bandpass_noise(rng, n, 1500.0, 6000.0) * np.exp(-t * 120.0) * 0.6
    return whirr * env * 0.6 + clack


def make_wrong_way() -> np.ndarray:
    dur = 0.62
    n = int(SR * dur)
    out = np.zeros(n)
    for at in (0.0, 0.3):
        m = int(0.2 * SR)
        tt = np.arange(m) / SR
        sq = np.tanh(3.5 * np.sin(TAU * 330.0 * tt)) + 0.35 * np.tanh(3.5 * np.sin(TAU * 247.0 * tt))
        env = np.clip(tt / 0.006, 0, 1) * np.clip((0.2 - tt) / 0.04, 0, 1)
        start = int(at * SR)
        out[start : start + m] += sq * env * 0.7
    return out


def make_medal() -> np.ndarray:
    dur = 1.45
    n = int(SR * dur)
    out = np.zeros(n)
    notes = ((1318.5, 0.0, 0.5), (1568.0, 0.07, 0.55), (1975.5, 0.14, 0.6), (2637.0, 0.21, 0.65), (2093.0, 0.31, 0.9), (3136.0, 0.39, 0.5))
    for freq, at, amp in notes:
        b = _bell(freq, 1.0, 3.2, partials=((1.0, 1.0), (2.0, 0.28), (3.0, 0.12), (5.4, 0.05)))
        start = int(at * SR)
        m = min(len(b), n - start)
        out[start : start + m] += amp * b[:m]
    t = np.arange(n) / SR
    shimmer = np.sin(TAU * 5274.0 * t) * (0.5 + 0.5 * np.sin(TAU * 11.0 * t)) * np.exp(-np.maximum(0.0, t - 0.3) * 3.0) * (t > 0.28)
    return out + 0.06 * shimmer


def make_recover() -> np.ndarray:
    dur = 0.58
    n = int(SR * dur)
    t = np.arange(n) / SR
    rng = np.random.default_rng(83)
    air = _bandpass_noise(rng, n, 300.0, 2400.0) * _env(t, 0.09, 0.14) * 0.55
    tone = _sweep_sine(t, 420.0, 880.0, 1.2) * _env(t, 0.05, 0.17)
    tone += 0.4 * _sweep_sine(t, 630.0, 1320.0, 1.2) * _env(t, 0.05, 0.13)
    return air + 0.6 * tone


# ---------------------------------------------------------------- music -------
def midi(m: float) -> float:
    return 440.0 * (2.0 ** ((m - 69.0) / 12.0))


def _snap(freq: float, loop: float) -> float:
    """Nudge a frequency so it completes an integer number of cycles per loop."""
    cycles = max(1.0, round(freq * loop))
    return cycles / loop


def _add_circ(buf: np.ndarray, start: int, sig: np.ndarray, pan: float = 0.0, gain: float = 1.0) -> None:
    n = buf.shape[0]
    start %= n
    m = len(sig)
    gl = gain * math.cos((pan + 1.0) * math.pi / 4.0)
    gr = gain * math.sin((pan + 1.0) * math.pi / 4.0)
    if start + m <= n:
        buf[start : start + m, 0] += sig * gl
        buf[start : start + m, 1] += sig * gr
    else:
        first = n - start
        buf[start:, 0] += sig[:first] * gl
        buf[start:, 1] += sig[:first] * gr
        rest = m - first
        if rest > n:
            rest = n
        buf[:rest, 0] += sig[first : first + rest] * gl
        buf[:rest, 1] += sig[first : first + rest] * gr


def _pad_chord(buf: np.ndarray, midis, start_s: float, dur: float, loop: float, sr: int, gain: float, bright: float = 0.35, pan_spread: float = 0.5) -> None:
    """Soft periodic pad chord; envelope fades in/out so the loop point is clean."""
    n = buf.shape[0]
    m = int(dur * sr)
    t = np.arange(m) / sr
    env = np.clip(t / min(0.6, dur * 0.25), 0, 1) * np.clip((dur - t) / min(0.8, dur * 0.3), 0, 1)
    env = env * env * (3 - 2 * env)
    for i, note in enumerate(midis):
        f = _snap(midi(note), loop)
        det = _snap(midi(note) * 1.004, loop)
        sig = np.sin(TAU * f * t) + 0.5 * np.sin(TAU * det * t + 0.7)
        sig += bright * 0.4 * np.sin(TAU * 2 * f * t + 0.3) + bright * 0.16 * np.sin(TAU * 3 * f * t + 1.1)
        lfo = 0.86 + 0.14 * np.sin(TAU * (0.25 + 0.08 * i) * t / loop * 16 + i)
        start = int(start_s * sr)
        _add_circ(buf, start, sig * env * lfo, pan=(-pan_spread + 2 * pan_spread * (i / max(1, len(midis) - 1))), gain=gain * 0.22)


def _drum_kick(sr: int, dur: float = 0.32, f0: float = 150.0, f1: float = 44.0, decay: float = 13.0) -> np.ndarray:
    n = int(sr * dur)
    t = np.arange(n) / sr
    freq = f1 + (f0 - f1) * np.exp(-t * 32.0)
    sig = np.sin(TAU * np.cumsum(freq) / sr) * np.exp(-t * decay)
    click = np.exp(-t * 380.0) * np.sin(TAU * 1800.0 * t) * 0.25
    r = np.clip((dur - t) / 0.02, 0, 1)
    return (np.tanh(sig * 1.6) * 0.9 + click) * r


def _drum_snare(rng: np.random.Generator, sr: int, dur: float = 0.26) -> np.ndarray:
    n = int(sr * dur)
    t = np.arange(n) / sr
    noise = _bandpass_noise(rng, n, 900.0, 6500.0, sr) * _env(t, 0.002, 0.075)
    body = np.sin(TAU * 186.0 * t) * np.exp(-t * 28.0) * 0.6
    r = np.clip((dur - t) / 0.02, 0, 1)
    return (noise * 0.85 + body) * r


def _drum_hat(rng: np.random.Generator, sr: int, dur: float = 0.07, open_: bool = False) -> np.ndarray:
    n = int(sr * (0.16 if open_ else dur))
    t = np.arange(n) / sr
    noise = _bandpass_noise(rng, n, 5200.0, min(12000.0, sr * 0.46), sr)
    return noise * np.exp(-t * (20.0 if open_ else 75.0)) * np.clip(t / 0.002, 0, 1)


def _pluck(freq: float, dur: float, sr: int, decay: float = 9.0, harmonics: int = 6, bright: float = 1.0) -> np.ndarray:
    n = int(sr * dur)
    t = np.arange(n) / sr
    sig = np.zeros(n)
    for k in range(1, harmonics + 1):
        sig += (1.0 / (k**1.25)) * bright ** (k - 1) * np.sin(TAU * freq * k * t + 0.15 * k)
    env = np.clip(t / 0.004, 0, 1) * np.exp(-t * decay) * np.clip((dur - t) / 0.02, 0, 1)
    return sig * env


def _bass(freq: float, dur: float, sr: int, decay: float = 2.6) -> np.ndarray:
    n = int(sr * dur)
    t = np.arange(n) / sr
    sig = np.sin(TAU * freq * t) + 0.42 * np.sin(TAU * 2 * freq * t + 0.4) * np.exp(-t * 4.0) + 0.18 * np.tanh(3 * np.sin(TAU * freq * t))
    env = np.clip(t / 0.006, 0, 1) * np.exp(-t * decay) * np.clip((dur - t) / 0.03, 0, 1)
    return sig * env


def make_music_paddock() -> np.ndarray:
    """Warm, cosy slow lounge loop: electric-piano chords, soft bass, bells."""
    loop = 16.0 * 60.0 / 72.0  # 4 bars at 72 BPM = 13.333 s
    sr = SR_MUSIC
    n = int(round(loop * sr))
    n_adj = int(round(loop * sr))
    loop = n_adj / sr
    rng = np.random.default_rng(101)
    buf = np.zeros((n, 2))
    beat = loop / 16.0
    chords = [
        (48, (60, 64, 67, 71)),  # Cmaj7
        (45, (57, 60, 64, 67, 71)),  # Am9
        (41, (53, 57, 60, 64, 67)),  # Fmaj9
        (43, (55, 59, 62, 64, 69)),  # G6/9
    ]
    for bar, (bass_m, notes) in enumerate(chords):
        t0 = bar * 4 * beat
        _pad_chord(buf, notes, t0, 4 * beat + 0.3, loop, sr, gain=0.95, bright=0.45)
        # Soft electric-piano comping on beats 1 and 3 (beats 2.5 too).
        for off, vel, pan in ((0.0, 0.9, -0.25), (1.5 * beat, 0.55, 0.25), (2.0 * beat, 0.72, -0.1), (3.5 * beat, 0.45, 0.3)):
            for j, note in enumerate(notes[:4]):
                f = midi(note)
                sig = _bell(f, 1.5, 3.4, partials=((1.0, 1.0), (2.0, 0.22), (3.0, 0.07), (7.0, 0.03)))
                _add_circ(buf, int((t0 + off + j * 0.012) * sr), sig, pan=pan * (0.6 + 0.15 * j), gain=0.24 * vel)
        # Round bass notes: beat 1 and the and-of-2.
        fb = midi(bass_m - 12)
        _add_circ(buf, int((t0 + 0.01) * sr), _bass(fb, 1.5 * beat, sr, 1.9), pan=0.0, gain=0.62)
        _add_circ(buf, int((t0 + 2.5 * beat) * sr), _bass(fb * 1.5, 1.0 * beat, sr, 2.6), pan=0.0, gain=0.36)
    # Gentle bell melody (pentatonic over the chords), sparse so it stays cosy.
    melody = [
        (0.0 * beat, 76, 0.5, -0.3), (1.0 * beat, 79, 0.4, 0.35), (2.0 * beat, 76, 0.42, 0.15), (3.0 * beat, 74, 0.36, -0.2),
        (4.0 * beat, 72, 0.46, 0.3), (5.5 * beat, 76, 0.38, -0.3), (6.5 * beat, 74, 0.36, 0.2), (7.0 * beat, 72, 0.34, -0.1),
        (8.0 * beat, 72, 0.44, -0.25), (9.0 * beat, 76, 0.42, 0.3), (10.0 * beat, 79, 0.46, 0.1), (11.5 * beat, 76, 0.34, -0.3),
        (12.0 * beat, 74, 0.46, 0.25), (13.0 * beat, 76, 0.38, -0.2), (14.0 * beat, 72, 0.36, 0.1), (15.0 * beat, 67, 0.3, -0.1),
    ]
    for at, note, amp, pan in melody:
        sig = _bell(midi(note + 12), 1.4, 3.6, partials=((1.0, 1.0), (2.0, 0.3), (4.0, 0.08), (6.0, 0.03)))
        _add_circ(buf, int(at * sr), sig, pan=pan, gain=amp * 0.34)
    # Barely-there brushed shaker on offbeats.
    for b in range(16):
        if b % 2 == 1:
            hat = _drum_hat(rng, sr, 0.05) * 0.5
            _add_circ(buf, int((b * beat + 0.02) * sr), hat, pan=0.35 if b % 4 == 1 else -0.35, gain=0.07)
    # Warm vinyl-like pad wash for glue (periodic).
    tt = np.arange(n) / sr
    wash = 0.02 * (np.sin(TAU * _snap(midi(72), loop) * tt) + np.sin(TAU * _snap(midi(76), loop) * tt))
    wash *= 0.5 + 0.5 * np.sin(TAU * (1.0 / loop) * tt)
    buf[:, 0] += wash
    buf[:, 1] += wash * 0.95
    return buf


def make_music_drive() -> np.ndarray:
    """Bright, uplifting daytime driving loop: 8 bars at 124 BPM."""
    sr = SR_MUSIC
    bars = 8
    bpm = 124.0
    beat = 60.0 / bpm
    n_adj = int(round(bars * 4 * beat * sr))
    loop = n_adj / sr
    beat = loop / (bars * 4)
    n = n_adj
    rng = np.random.default_rng(202)
    buf = np.zeros((n, 2))
    prog = [  # Am, F, C, G ×2  (root midi, chord tones)
        (45, (57, 60, 64)), (41, (53, 57, 60)), (48, (60, 64, 67)), (43, (55, 59, 62)),
        (45, (57, 60, 64)), (41, (53, 57, 60)), (48, (60, 64, 67)), (43, (55, 59, 62)),
    ]
    kick = _drum_kick(sr)
    snare = _drum_snare(rng, sr)
    for bar, (root, chord) in enumerate(prog):
        t0 = bar * 4 * beat
        _pad_chord(buf, chord, t0, 4 * beat + 0.15, loop, sr, gain=0.62, bright=0.6, pan_spread=0.6)
        # Driving bass: eighth notes with octave pop on the off-beat.
        for e in range(8):
            f = midi(root - 12) * (2.0 if e in (3, 7) else 1.0)
            _add_circ(buf, int((t0 + e * 0.5 * beat) * sr), _bass(f, 0.52 * beat, sr, 2.4), gain=0.52 if e % 2 == 0 else 0.4)
        # Drums.
        for b in range(4):
            _add_circ(buf, int((t0 + b * beat) * sr), kick, gain=0.72)
            if b in (1, 3):
                _add_circ(buf, int((t0 + b * beat) * sr), snare, gain=0.42, pan=0.05)
                # Clap layer.
                clap = _bandpass_noise(rng, int(0.12 * sr), 1100.0, 4200.0, sr) * _env(np.arange(int(0.12 * sr)) / sr, 0.002, 0.028)
                _add_circ(buf, int((t0 + b * beat + 0.004) * sr), clap, gain=0.2, pan=-0.12)
        for h in range(8):
            open_hat = h == 7
            _add_circ(buf, int((t0 + h * 0.5 * beat) * sr), _drum_hat(rng, sr, open_=open_hat), gain=0.16 if h % 2 == 0 else 0.22, pan=0.28)
        for h in range(16):
            if h % 4 == 2:
                continue
            _add_circ(buf, int((t0 + h * 0.25 * beat) * sr), _drum_hat(rng, sr, 0.045), gain=0.07, pan=-0.3)
        # 16th-note synth arpeggio over the chord (up-down, octave 5).
        arp_notes = [chord[0] + 12, chord[1] + 12, chord[2] + 12, chord[1] + 12, chord[0] + 24, chord[2] + 12, chord[1] + 12, chord[2] + 12]
        for k in range(16):
            note = arp_notes[(k + bar) % len(arp_notes)]
            sig = _pluck(midi(note), 0.42 * beat, sr, decay=8.0, harmonics=5, bright=0.82)
            _add_circ(buf, int((t0 + k * 0.25 * beat) * sr), sig, pan=0.4 * math.sin(k * 1.7 + bar), gain=0.2 if k % 4 else 0.25)
    # Lead hook every other bar.
    hook = [
        (0.0, 76), (0.5, 79), (1.0, 81), (1.75, 79), (2.0, 76), (3.0, 72), (3.5, 74),
        (4.0, 76), (4.5, 79), (5.0, 81), (5.75, 84), (6.5, 81), (7.0, 79), (7.5, 76),
    ]
    for rep in range(4):
        shift = rep * 8 * beat
        trans = 0 if rep < 2 else (-3 if rep == 2 else 2)
        for at, note in hook:
            sig = _pluck(midi(note + trans), 0.7 * beat, sr, decay=5.2, harmonics=6, bright=0.8)
            _add_circ(buf, int((shift + at * beat) * sr), sig, pan=-0.18, gain=0.27)
    return buf


def make_music_night() -> np.ndarray:
    """Moody neon synthwave loop: 8 bars at 104 BPM."""
    sr = SR_MUSIC
    bars = 8
    beat = 60.0 / 104.0
    n_adj = int(round(bars * 4 * beat * sr))
    loop = n_adj / sr
    beat = loop / (bars * 4)
    n = n_adj
    rng = np.random.default_rng(303)
    buf = np.zeros((n, 2))
    prog = [  # Am, F, C, G, Am, F, Dm, E
        (45, (57, 60, 64)), (41, (53, 57, 60)), (48, (60, 64, 67)), (43, (55, 59, 62, 67)),
        (45, (57, 60, 64, 67)), (41, (53, 57, 60, 64)), (50, (57, 62, 65, 69)), (40, (56, 59, 64, 68)),
    ]
    kick_slow = _drum_kick(sr, 0.4, 120.0, 40.0, 9.0)
    snare = _drum_snare(rng, sr, 0.32)
    for bar, (root, chord) in enumerate(prog):
        t0 = bar * 4 * beat
        _pad_chord(buf, chord, t0, 4 * beat + 0.25, loop, sr, gain=1.05, bright=0.75, pan_spread=0.7)
        # Deep synthwave bass: eighth notes.
        for e in range(8):
            f = midi(root - 12) * (2.0 if e == 6 else 1.0)
            _add_circ(buf, int((t0 + e * 0.5 * beat) * sr), _bass(f, 0.6 * beat, sr, 2.0), gain=0.5 if e % 2 == 0 else 0.36)
        # Gated drums: kick 1 & 3, snare 2 & 4, but softened with distance.
        for b in range(4):
            if b in (0, 2):
                _add_circ(buf, int((t0 + b * beat) * sr), kick_slow, gain=0.62)
            if b in (1, 3):
                _add_circ(buf, int((t0 + b * beat) * sr), snare, gain=0.34, pan=0.05)
                _add_circ(buf, int((t0 + (b * beat + 0.5 * beat)) * sr), snare * 0.35, gain=0.2, pan=-0.2)
        for h in range(8):
            _add_circ(buf, int((t0 + h * 0.5 * beat) * sr), _drum_hat(rng, sr, 0.05), gain=0.12 if h % 2 else 0.08, pan=0.3)
        # Slow shimmer arpeggio, dotted feel.
        arp = [chord[0] + 12, chord[2] + 12, chord[1] + 24, chord[2] + 12, chord[0] + 24, chord[1] + 12, chord[2] + 24, chord[0] + 12]
        for k in range(8):
            sig = _pluck(midi(arp[k]), 0.9 * beat, sr, decay=4.2, harmonics=4, bright=0.72)
            _add_circ(buf, int((t0 + (k * 0.5 + (0.25 if bar % 2 else 0.0)) * beat) * sr), sig, pan=0.45 * math.sin(k * 1.3 + bar * 0.6), gain=0.2)
    # Long airy lead line, two phrases.
    lead = [
        (0.0 * beat, 76, 2.2), (2.0 * beat, 79, 0.9), (3.0 * beat, 76, 1.0), (4.0 * beat, 77, 2.0), (6.0 * beat, 72, 1.6), (7.5 * beat, 76, 0.8),
        (8.0 * beat, 76, 2.2), (10.0 * beat, 81, 0.9), (11.0 * beat, 79, 1.0), (12.0 * beat, 77, 1.8), (14.0 * beat, 74, 1.0), (15.0 * beat, 76, 1.0),
        (16.0 * beat, 72, 2.4), (18.0 * beat, 74, 1.0), (19.0 * beat, 76, 1.0), (20.0 * beat, 77, 2.0), (22.0 * beat, 76, 1.0), (23.0 * beat, 74, 1.0),
        (24.0 * beat, 76, 2.4), (26.0 * beat, 79, 1.0), (27.0 * beat, 76, 1.0), (28.0 * beat, 71, 1.6), (29.5 * beat, 68, 1.8),
    ]
    for at, note, length in lead:
        dur = length * beat * 0.96
        m = int(dur * sr)
        tt = np.arange(m) / sr
        f = midi(note)
        sig = np.sin(TAU * f * tt + 0.9 * np.sin(TAU * f * 2 * tt) * np.exp(-tt * 2.2) * 0.4)
        sig += 0.3 * np.sin(TAU * f * 2.0 * tt) * np.exp(-tt * 3.0) + 0.12 * np.sin(TAU * f * 3.0 * tt)
        env = np.clip(tt / 0.03, 0, 1) * np.exp(-tt * 1.1) * np.clip((dur - tt) / 0.08, 0, 1)
        _add_circ(buf, int(at * sr), sig * env, pan=-0.12, gain=0.2)
    # Starry high pad (periodic).
    tt = np.arange(n) / sr
    f1 = _snap(midi(88), loop)
    f2 = _snap(midi(93), loop)
    star = 0.016 * (np.sin(TAU * f1 * tt) + 0.7 * np.sin(TAU * f2 * tt + 0.9 * np.sin(TAU * (2.0 / loop) * tt)))
    buf[:, 0] += star
    buf[:, 1] += star * 0.9
    return buf


# ---------------------------------------------------------------- registry ----
BUILDERS = {
    "ui_click.wav": (make_ui_click, 0.85, 0.1),
    "ui_back.wav": (make_ui_back, 0.85, 0.25),
    "ui_toggle.wav": (make_ui_toggle, 0.85, 0.3),
    "ui_open.wav": (make_ui_open, 0.85, 0.95),
    "countdown_beep.wav": (make_countdown_beep, 0.9, 0.9),
    "countdown_go.wav": (make_countdown_go, 0.94, 0.6),
    "shift.wav": (make_shift, 0.85, 0.45),
    "lap.wav": (make_lap, 0.88, 0.5),
    "best_lap.wav": (make_best_lap, 0.9, 0.45),
    "final_lap.wav": (make_final_lap, 0.9, 0.5),
    "finish.wav": (make_finish, 0.94, 0.5),
    "crash_soft.wav": (make_crash_soft, 0.92, 0.4),
    "crash_hard.wav": (make_crash_hard, 0.95, 0.4),
    "scrape.wav": (make_scrape, 0.86, 0.35),
    "boost.wav": (make_boost, 0.9, 0.4),
    "drs.wav": (make_drs, 0.82, 0.35),
    "wrong_way.wav": (make_wrong_way, 0.9, 0.5),
    "medal.wav": (make_medal, 0.9, 0.5),
    "recover.wav": (make_recover, 0.85, 0.4),
}

MUSIC_BUILDERS = {
    "music_paddock.wav": (make_music_paddock, 0.82),
    "music_drive.wav": (make_music_drive, 0.86),
    "music_night.wav": (make_music_night, 0.84),
}


def generate_all() -> list[Path]:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Remove stale v1 samples so the APK only ships the current sound set.
    for old in OUT_DIR.glob("*.wav"):
        if old.name not in ALL_FILES:
            old.unlink()
    paths: list[Path] = []
    for name in SOUNDS:
        fn, peak, _ = BUILDERS[name]
        paths.append(_write(name, fn(), peak=peak, sr=SR, loop=False))
    for name in MUSIC:
        fn, peak = MUSIC_BUILDERS[name]
        paths.append(_write(name, fn(), peak=peak, sr=SR_MUSIC, loop=True))
    return paths


def _check(name: str, *, music: bool) -> list[str]:
    problems: list[str] = []
    path = OUT_DIR / name
    if not path.exists():
        return [f"missing {path.relative_to(ROOT)} (run: python tools/drift.py assets)"]
    if path.stat().st_size < (20000 if music else 1500):
        problems.append(f"{name} is suspiciously small ({path.stat().st_size} bytes)")
    try:
        with wave.open(str(path), "rb") as wav:
            channels = wav.getnchannels()
            rate = wav.getframerate()
            width = wav.getsampwidth()
            frames = wav.getnframes()
            if music:
                if channels != 2 or rate != SR_MUSIC or width != 2:
                    problems.append(f"{name} has unexpected music WAV format ({channels}ch {rate}Hz {width * 8}bit)")
                if frames < SR_MUSIC * 8:
                    problems.append(f"{name} music loop is shorter than 8 s")
                else:
                    raw = np.frombuffer(wav.readframes(frames), dtype="<i2").reshape(-1, 2).astype(np.float64)
                    # Loop seam check: the jump from the last sample to the first should be small.
                    seam = float(np.max(np.abs(raw[0] - raw[-1]))) / 32768.0
                    if seam > 0.12:
                        problems.append(f"{name} has an audible loop seam (jump {seam:.3f})")
                    rms = float(np.sqrt(np.mean(raw**2))) / 32768.0
                    if rms < 0.03:
                        problems.append(f"{name} is nearly silent (rms {rms:.3f})")
            else:
                if channels != 1 or rate != SR or width != 2:
                    problems.append(f"{name} has unexpected WAV format ({channels}ch {rate}Hz {width * 8}bit)")
                if frames < SR * 0.05:
                    problems.append(f"{name} is shorter than 50 ms")
    except Exception as exc:  # noqa: BLE001
        problems.append(f"{name} is not a valid WAV: {exc}")
    return problems


def verify() -> list[str]:
    problems: list[str] = []
    for name in SOUNDS:
        problems.extend(_check(name, music=False))
    for name in MUSIC:
        problems.extend(_check(name, music=True))
    return problems


def main() -> int:
    paths = generate_all()
    total = sum(p.stat().st_size for p in paths)
    for p in paths:
        print(f"  {p.relative_to(ROOT)}  {p.stat().st_size / 1024:.1f} KB")
    print(f"Generated {len(paths)} samples ({len(SOUNDS)} SFX + {len(MUSIC)} music loops), total {total / 1024:.1f} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
