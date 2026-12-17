// Procedural audio manager. All sounds were synthesised in Python
// (tools/generate_sfx.py) and are played through the Web Audio API so engine
// pitch, tyre screech and crashes react live to the physics telemetry.

const FILES = {
  engine: 'audio/engine_loop.wav',
  screech: 'audio/tire_screech.wav',
  crashSoft: 'audio/crash_soft.wav',
  crashHard: 'audio/crash_hard.wav',
  whoosh: 'audio/whoosh.wav',
  click: 'audio/ui_click.wav',
  bank: 'audio/drift_bank.wav',
};

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export class AudioManager {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.buffers = {};
    this.ready = false;
    this.muted = false;
    this.engineGain = null;
    this.engineSource = null;
    this.screechGain = null;
    this.screechSource = null;
    this._loading = null;
    this._lastOneShot = {};
  }

  /** Fetch + decode every WAV. Safe to call before any user gesture. */
  load() {
    if (this._loading) return this._loading;
    const base = import.meta.env.BASE_URL || './';
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) {
      this._loading = Promise.resolve();
      return this._loading;
    }
    try {
      this.ctx = new Ctx();
    } catch {
      this._loading = Promise.resolve();
      return this._loading;
    }
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.85;
    this.master.connect(this.ctx.destination);

    this._loading = Promise.all(
      Object.entries(FILES).map(async ([key, rel]) => {
        try {
          const url = `${base}${rel}`.replace(/([^:]\/)\/+/g, '$1');
          const res = await fetch(url);
          const arr = await res.arrayBuffer();
          this.buffers[key] = await this.ctx.decodeAudioData(arr);
        } catch (err) {
          console.warn(`audio: failed to load ${rel}`, err);
        }
      }),
    ).then(() => {
      this.ready = true;
      this._setupLoops();
    });
    return this._loading;
  }

  _setupLoops() {
    const ctx = this.ctx;
    if (!ctx) return;
    const makeLoop = (buffer, gainValue) => {
      if (!buffer) return { src: null, gain: null };
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const gain = ctx.createGain();
      gain.gain.value = gainValue;
      src.connect(gain).connect(this.master);
      src.start();
      return { src, gain };
    };
    const engine = makeLoop(this.buffers.engine, 0.0);
    this.engineSource = engine.src;
    this.engineGain = engine.gain;
    const screech = makeLoop(this.buffers.screech, 0.0);
    this.screechSource = screech.src;
    this.screechGain = screech.gain;
  }

  /** Call from a user gesture (tap/click/key) so Android allows playback. */
  async unlock() {
    await this.load();
    if (this.ctx && this.ctx.state !== 'running') {
      try {
        await this.ctx.resume();
      } catch {
        /* ignore */
      }
    }
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.master && this.ctx) {
      this.master.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.03);
    }
  }

  toggleMuted() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /** Smoothly drive the looping layers from physics telemetry. */
  update({ speed = 0, throttle = 0, drifting = 0, slip = 0, active = true }) {
    const ctx = this.ctx;
    if (!ctx || !this.ready) return;
    const t = ctx.currentTime;
    if (this.engineGain && this.engineSource) {
      // Fake a 5-speed gearbox so the engine note rises and drops as you accelerate.
      const kmh = speed * 3.6;
      const gearSpan = 42;
      const gear = Math.min(5, Math.floor(kmh / gearSpan));
      const inGear = clamp((kmh - gear * gearSpan) / gearSpan, 0, 1);
      const rpm = 0.22 + inGear * 0.62 + throttle * 0.16;
      const idle = active ? 0.07 : 0.03;
      const vol = active ? idle + throttle * 0.115 + clamp(speed / 60, 0, 1) * 0.04 : 0.02;
      this.engineSource.playbackRate.setTargetAtTime(0.62 + rpm * 1.55, t, 0.045);
      this.engineGain.gain.setTargetAtTime(vol, t, 0.06);
    }
    if (this.screechGain && this.screechSource) {
      const amt = active ? clamp(drifting, 0, 1) * 0.42 + clamp(slip, 0, 1) * 0.18 : 0;
      this.screechSource.playbackRate.setTargetAtTime(0.92 + clamp(drifting, 0, 1) * 0.24, t, 0.08);
      this.screechGain.gain.setTargetAtTime(clamp(amt, 0, 0.5), t, 0.07);
    }
  }

  play(name, volume = 1, rate = 1) {
    const ctx = this.ctx;
    if (!ctx || !this.ready || this.muted) return;
    const buffer = this.buffers[name];
    if (!buffer) return;
    // Avoid machine-gunning the same sample within a few milliseconds.
    const now = performance.now();
    if (this._lastOneShot[name] && now - this._lastOneShot[name] < 55) return;
    this._lastOneShot[name] = now;
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = rate;
    const gain = ctx.createGain();
    gain.gain.value = clamp(volume, 0, 1.5);
    src.connect(gain).connect(this.master);
    src.start();
  }

  crash(impact) {
    const strength = clamp(impact / 22, 0.15, 1.2);
    if (impact > 9) {
      this.play('crashHard', 0.55 + strength * 0.35, 0.9 + Math.random() * 0.2);
    } else {
      this.play('crashSoft', 0.45 + strength * 0.4, 0.95 + Math.random() * 0.2);
    }
  }

  click() {
    this.play('click', 0.6, 1.0);
  }

  whoosh() {
    this.play('whoosh', 0.5, 1.0);
  }

  bank(level = 1) {
    this.play('bank', 0.5 + Math.min(0.25, level * 0.05), 1.0 + Math.min(0.25, level * 0.05));
  }
}
