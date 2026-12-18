// Audio manager for Apex GP.
//
// Two layers:
//  1. Live-synthesised engine / wind / tyre / kerb / boost bed driven by the
//     physics telemetry every frame (WebAudio oscillators + filtered noise).
//  2. Pre-rendered original WAV samples (one-shots + three music loops) made
//     by tools/generate_sfx.py, loaded lazily and played from a fixed mixer.
//
// Everything degrades gracefully when WebAudio is unavailable.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

const SFX = {
  click: 'audio/ui_click.wav',
  back: 'audio/ui_back.wav',
  toggle: 'audio/ui_toggle.wav',
  open: 'audio/ui_open.wav',
  countdown: 'audio/countdown_beep.wav',
  go: 'audio/countdown_go.wav',
  shift: 'audio/shift.wav',
  lap: 'audio/lap.wav',
  bestLap: 'audio/best_lap.wav',
  finalLap: 'audio/final_lap.wav',
  finish: 'audio/finish.wav',
  crashSoft: 'audio/crash_soft.wav',
  crashHard: 'audio/crash_hard.wav',
  scrape: 'audio/scrape.wav',
  boost: 'audio/boost.wav',
  drs: 'audio/drs.wav',
  wrongWay: 'audio/wrong_way.wav',
  medal: 'audio/medal.wav',
  recover: 'audio/recover.wav',
};

const MUSIC = {
  paddock: 'audio/music_paddock.wav',
  drive: 'audio/music_drive.wav',
  night: 'audio/music_night.wav',
};

/** Pick a music mood from a circuit entry. */
export function musicForCircuit(entry) {
  if (!entry) return 'paddock';
  if (entry.time === 'night') return 'night';
  if (['coast', 'desert', 'city', 'urban', 'modern'].includes(entry.theme) && entry.time !== 'golden') return 'drive';
  if (entry.time === 'golden') return 'night';
  return 'paddock';
}

/** Soft-clip curve for the engine waveshaper. */
function makeDriveCurve(amount = 6) {
  const n = 512;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1;
    curve[i] = Math.tanh(x * amount) / Math.tanh(amount);
  }
  return curve;
}

function makeNoiseBuffer(ctx, seconds = 2) {
  const len = Math.floor(ctx.sampleRate * seconds);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  // Slightly pink-ish noise (running average mix) sounds less harsh than white.
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    last = last * 0.35 + w * 0.65;
    d[i] = last;
  }
  return buf;
}

export class AudioManager {
  constructor(base = './') {
    this.base = base.endsWith('/') ? base : `${base}/`;
    this.ctx = null;
    this.ready = false;
    this.unlocked = false;
    this.loading = null;
    this.buffers = {};
    this.settings = { master: 0.9, music: 0.5, sfx: 0.85, engine: 0.8, muted: false };
    this.engine = null;
    this.music = null;
    this.currentMusic = null;
    this.musicWanted = null;
    this.active = false;
    this.paused = false;
    this._lastPlay = {};
    this._lastShift = 0;
    this._mod = null;
    this.weather = null;
    this.rainLevel = 0;
  }

  /** Create the context + fetch/decode all samples. Call after a user gesture. */
  load() {
    if (this.loading) return this.loading;
    const Ctx = typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext : null;
    if (!Ctx) {
      this.loading = Promise.resolve(false);
      return this.loading;
    }
    try {
      this.ctx = new Ctx();
    } catch {
      this.loading = Promise.resolve(false);
      return this.loading;
    }
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = this.settings.muted ? 0 : this.settings.master;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -12;
    this.comp.knee.value = 18;
    this.comp.ratio.value = 5;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.16;
    this.master.connect(this.comp).connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.connect(this.master);
    this.musicBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.musicBus.gain.value = 0;

    this._setupSynth();

    const all = [...Object.entries(SFX), ...Object.entries(MUSIC)];
    this.loading = Promise.all(
      all.map(async ([key, rel]) => {
        try {
          const url = `${this.base}${rel}`;
          const res = await fetch(url);
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const arr = await res.arrayBuffer();
          this.buffers[key] = await ctx.decodeAudioData(arr);
        } catch (err) {
          console.warn(`audio: could not load ${rel}`, err);
        }
      }),
    ).then(() => {
      this.ready = true;
      this._applyMix();
      if (this.musicWanted) this.setMusic(this.musicWanted);
      return true;
    });
    return this.loading;
  }

  async unlock() {
    if (!this.ctx) this.load();
    try {
      await this.loading;
      if (this.ctx && this.ctx.state !== 'running') await this.ctx.resume();
      this.unlocked = true;
      if (this.musicWanted) this.setMusic(this.musicWanted);
    } catch {
      /* audio unavailable */
    }
  }

  _setupSynth() {
    const ctx = this.ctx;
    const noiseBuf = makeNoiseBuffer(ctx, 2.0);

    // ---- Engine: stacked saw/square oscillators through a waveshaper --------
    const engineOut = ctx.createGain();
    engineOut.gain.value = 0;
    engineOut.connect(this.sfxBus);
    const shaper = ctx.createWaveShaper();
    shaper.curve = makeDriveCurve(5.5);
    shaper.oversample = '2x';
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 1800;
    lp.Q.value = 1.1;
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 320;
    body.Q.value = 1.2;
    body.gain.value = 7;
    const engineIn = ctx.createGain();
    engineIn.gain.value = 0.36;
    engineIn.connect(shaper).connect(body).connect(lp).connect(engineOut);

    const makeOsc = (type, gainValue, detune = 0) => {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = 180;
      o.detune.value = detune;
      const g = ctx.createGain();
      g.gain.value = gainValue;
      o.connect(g).connect(engineIn);
      o.start();
      return { osc: o, gain: g };
    };
    const osc1 = makeOsc('sawtooth', 0.5, -7); // main firing note
    const osc2 = makeOsc('square', 0.3, 5); // sub body
    const osc3 = makeOsc('sawtooth', 0.24, 14); // upper harmonic bite
    const osc4 = makeOsc('sawtooth', 0.1, -3);

    // Turbo / ERS electric whine.
    const whineOsc = ctx.createOscillator();
    whineOsc.type = 'sine';
    whineOsc.frequency.value = 1800;
    const whineGain = ctx.createGain();
    whineGain.gain.value = 0;
    whineOsc.connect(whineGain).connect(this.sfxBus);
    whineOsc.start();

    // ---- Noise loops: wind, tyre scrub, kerb rumble -------------------------
    const mkNoise = (filterType, freq, q) => {
      const src = ctx.createBufferSource();
      src.buffer = noiseBuf;
      src.loop = true;
      const f = ctx.createBiquadFilter();
      f.type = filterType;
      f.frequency.value = freq;
      f.Q.value = q;
      const g = ctx.createGain();
      g.gain.value = 0;
      src.connect(f).connect(g).connect(this.sfxBus);
      src.start();
      return { src, filter: f, gain: g };
    };
    const wind = mkNoise('lowpass', 600, 0.6);
    const tyres = mkNoise('bandpass', 950, 2.2);
    const kerb = mkNoise('bandpass', 140, 1.0);
    const boostNoise = mkNoise('highpass', 2200, 0.7);
    const rain = mkNoise('bandpass', 1400, 0.55);
    rain.filter.frequency.value = 1500;

    this.engine = { engineOut, lp, osc1, osc2, osc3, osc4, whineOsc, whineGain, wind, tyres, kerb, boostNoise, rain };
  }

  /** Push audio settings (from the settings screen) into the mixer. */
  applySettings(audio) {
    this.settings = { ...this.settings, ...(audio || {}) };
    this._applyMix();
  }

  _applyMix() {
    const ctx = this.ctx;
    if (!ctx) return;
    const s = this.settings;
    const t = ctx.currentTime;
    this.master.gain.setTargetAtTime(s.muted ? 0 : s.master, t, 0.04);
    this.sfxBus.gain.setTargetAtTime(clamp(s.sfx, 0, 1), t, 0.04);
    const musicTarget = this.music && this.musicWanted ? clamp(s.music, 0, 1) * 0.9 : 0;
    this.musicBus.gain.setTargetAtTime(musicTarget, t, 0.15);
  }

  setMuted(muted) {
    this.settings.muted = !!muted;
    this._applyMix();
  }

  /** Switch the looping background music ('paddock' | 'drive' | 'night' | null). */
  setMusic(track) {
    this.musicWanted = track || null;
    const ctx = this.ctx;
    if (!ctx || !this.ready) return;
    if (this.music && this.currentMusic === track && this.music.src) {
      this._applyMix();
      return;
    }
    const t = ctx.currentTime;
    // Fade out the previous loop.
    if (this.music) {
      const old = this.music;
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setTargetAtTime(0, t, 0.25);
      try {
        old.src.stop(t + 1.2);
      } catch {
        /* already stopped */
      }
      this.music = null;
    }
    this.currentMusic = track;
    const buf = track ? this.buffers[track] : null;
    if (!buf) {
      this._applyMix();
      return;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    src.connect(gain).connect(this.musicBus);
    src.start();
    gain.gain.setTargetAtTime(1, t, 0.6);
    this.music = { src, gain };
    this._applyMix();
  }

  /** Call at race start (lights out) so the shift blip has a baseline. */
  resetTelemetry() {
    this._lastShift = 0;
  }

  /** Apply the session weather so rain has an audible bed. */
  setWeather(weather) {
    this.weather = weather || null;
    this.rainLevel = clamp(Number(weather?.rain || 0), 0, 1);
    if (this.engine?.rain) {
      const t = this.ctx ? this.ctx.currentTime : 0;
      const f = 900 + this.rainLevel * 1500 + (weather?.wind || 0) * 300;
      this.engine.rain.filter.frequency.setTargetAtTime(f, t, 0.2);
    }
  }

  /** Pause / resume proximity audio (engine bed ducks to idle). */
  setPaused(paused) {
    this.paused = !!paused;
  }

  setActive(active) {
    this.active = !!active;
  }

  /**
   * Drive the live synth from telemetry. Safe to call every frame.
   * @param {number} dt
   * @param {object} tp physics telemetry + flags { rpm, throttle, speed, gear, active, shifting, boostActive, slipDeg, onKerb, offTrack, braking, reversing, boost }
   */
  update(dt, tp, active = true) {
    const e = this.engine;
    const ctx = this.ctx;
    if (!e || !ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;

    const engineVol = clamp(this.settings.engine, 0, 1) * clamp(this.settings.sfx, 0, 1);
    const on = active && !this.paused;
    const rpm = clamp(tp.rpm || 0, 700, 15000);
    const thr = clamp(tp.throttle || 0, 0, 1);
    const speed = Math.max(0, tp.speed || 0);
    const gear = tp.gear || 1;

    // Firing frequency: 6 cylinders → 3 power strokes per rev; gearbox maps
    // rpm to rpm/60*3 (≈ 150-750 Hz) and detuned partials add the scream.
    const firing = (rpm / 60) * 3;
    e.osc1.osc.frequency.setTargetAtTime(firing, t, 0.035);
    e.osc2.osc.frequency.setTargetAtTime(firing * 0.5, t, 0.035);
    e.osc3.osc.frequency.setTargetAtTime(firing * 2, t, 0.035);
    e.osc4.osc.frequency.setTargetAtTime(firing * 1.5, t, 0.035);
    e.lp.frequency.setTargetAtTime(900 + thr * 3600 + (rpm / 13000) * 1500, t, 0.05);
    const loadVol = on ? (0.22 + thr * 0.52 + clamp(speed / 90, 0, 1) * 0.16) * (tp.boostActive ? 1.12 : 1) : 0;
    e.engineOut.gain.setTargetAtTime(loadVol * engineVol * 0.72, t, on ? 0.05 : 0.12);

    // ERS / turbo electric whine.
    e.whineOsc.frequency.setTargetAtTime(950 + (rpm / 13000) * 2600 + (tp.boostActive ? 650 : 0), t, 0.08);
    e.whineGain.gain.setTargetAtTime(on ? (0.014 + (tp.boostActive ? 0.05 : 0) + thr * 0.012) * engineVol : 0, t, 0.08);

    // Wind rush.
    const windVol = on ? clamp((speed / 88) ** 2, 0, 1) * 0.16 * engineVol : 0;
    e.wind.gain.gain.setTargetAtTime(windVol, t, 0.08);
    e.wind.filter.frequency.setTargetAtTime(350 + speed * 16, t, 0.1);

    // Tyre scrub + lockup squeal.
    const slip = Math.max(0, (tp.slipDeg || 0) - 6) / 20;
    const tyreAmt = on ? clamp(Math.max(slip * 0.7, (tp.lockup || 0) * 0.9, (tp.wheelspin || 0) * 0.55), 0, 1) : 0;
    e.tyres.gain.gain.setTargetAtTime(tyreAmt * 0.14 * engineVol, t, 0.06);
    e.tyres.filter.frequency.setTargetAtTime(700 + clamp(tp.slipDeg || 0, 0, 40) * 28, t, 0.08);

    // Kerb rumble / off-track rattle.
    let kerbAmt = 0;
    if (on && tp.onKerb && speed > 5) kerbAmt = 0.24;
    else if (on && tp.offTrack && speed > 6) kerbAmt = 0.2;
    e.kerb.gain.gain.setTargetAtTime(kerbAmt * clamp(speed / 45, 0.25, 1) * engineVol, t, 0.05);
    e.kerb.filter.frequency.setTargetAtTime(80 + clamp(speed * 2.2, 0, 170), t, 0.05);

    // Boost jet.
    const boostVol = on && tp.boostActive ? 0.17 * engineVol : 0;
    e.boostNoise.gain.gain.setTargetAtTime(boostVol, t, 0.06);
    e.boostNoise.filter.frequency.setTargetAtTime(2000 + speed * 14, t, 0.1);

    // Auto up-shift blip when the gear changes.
    if (on && gear !== this._lastShift) {
      if (this._lastShift !== 0 && gear > this._lastShift) this.play('shift', 0.5, 0.95 + Math.random() * 0.12);
      this._lastShift = gear;
    }
  }

  /** One-shot playback with a tiny debounce per sample. */
  play(name, volume = 1, rate = 1) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const buffer = this.buffers[name];
    if (!buffer) return;
    if (this.settings.muted) return;
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const gap = name === 'scrape' ? 90 : name === 'drs' || name === 'shift' ? 45 : 30;
    if (this._lastPlay[name] && now - this._lastPlay[name] < gap) return;
    this._lastPlay[name] = now;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = clamp(rate, 0.5, 2);
    const gain = ctx.createGain();
    gain.gain.value = clamp(volume, 0, 1.5) * clamp(this.settings.sfx, 0, 1);
    src.connect(gain).connect(this.sfxBus);
    src.start();
  }

  crash(impact) {
    const strength = clamp(impact / 18, 0.15, 1.2);
    if (impact > 7) this.play('crashHard', 0.55 + strength * 0.35, 0.9 + Math.random() * 0.2);
    else this.play('crashSoft', 0.45 + strength * 0.4, 0.95 + Math.random() * 0.2);
  }

  dispose() {
    if (this.music) {
      try {
        this.music.src.stop();
      } catch {
        /* ignore */
      }
    }
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        /* ignore */
      }
    }
    this.ctx = null;
    this.ready = false;
    this.loading = null;
    this.engine = null;
    this.music = null;
  }
}
