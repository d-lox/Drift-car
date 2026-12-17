// Unified input: keyboard (WASD / arrows / space / R / P) and multi-touch
// on-screen pedals. Produces analog throttle/brake/handbrake/steer values.

const KEY_MAP = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Space: 'handbrake',
  ShiftLeft: 'handbrake',
  ShiftRight: 'handbrake',
};

export class Controls {
  constructor({ onPause, onReset, onFirstGesture, onAnyKey } = {}) {
    this.keys = { up: false, down: false, left: false, right: false, handbrake: false };
    this.touch = { left: false, right: false, throttle: false, brake: false, handbrake: false };
    this.steer = 0;
    this.throttle = 0;
    this.brake = 0;
    this.handbrake = 0;
    this.enabled = true;
    this.onPause = onPause || (() => {});
    this.onReset = onReset || (() => {});
    this.onFirstGesture = onFirstGesture || (() => {});
    this.onAnyKey = onAnyKey || (() => {});
    this.gestured = false;

    this._bindKeyboard();
    this._bindTouch();
  }

  _gesture() {
    if (!this.gestured) {
      this.gestured = true;
      this.onFirstGesture();
    }
  }

  _bindKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.repeat) {
        if (KEY_MAP[e.code]) e.preventDefault();
        return;
      }
      const action = KEY_MAP[e.code];
      if (action) {
        this.keys[action] = true;
        e.preventDefault();
        this._gesture();
      }
      if (e.code === 'KeyP' || e.code === 'Escape') {
        e.preventDefault();
        this.onPause();
      } else if (e.code === 'KeyR') {
        e.preventDefault();
        this.onReset();
      } else if (e.code === 'KeyM') {
        this.onAnyKey('mute');
      } else if (e.code === 'Enter') {
        this.onAnyKey('enter');
      }
    });
    window.addEventListener('keyup', (e) => {
      const action = KEY_MAP[e.code];
      if (action) {
        this.keys[action] = false;
        e.preventDefault();
      }
    });
    window.addEventListener('blur', () => {
      this.keys.up = this.keys.down = this.keys.left = this.keys.right = this.keys.handbrake = false;
    });
  }

  _bindTouch() {
    const bind = (id, prop, group) => {
      const el = document.getElementById(id);
      if (!el) return;
      const set = (on) => {
        this[group][prop] = on;
        el.classList.toggle('active', on);
      };
      el.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        try {
          el.setPointerCapture(e.pointerId);
        } catch {
          /* ignore */
        }
        set(true);
        this._gesture();
      });
      const release = (e) => {
        if (e) e.preventDefault();
        set(false);
      };
      el.addEventListener('pointerup', release);
      el.addEventListener('pointercancel', release);
      el.addEventListener('lostpointercapture', () => set(false));
      el.addEventListener('contextmenu', (e) => e.preventDefault());
    };

    bind('btn-left', 'left', 'touch');
    bind('btn-right', 'right', 'touch');
    bind('btn-throttle', 'throttle', 'touch');
    bind('btn-brake', 'brake', 'touch');
    bind('btn-handbrake', 'handbrake', 'touch');
  }

  /** Forget held keys/buttons (used when pausing). */
  releaseAll() {
    for (const k of Object.keys(this.keys)) this.keys[k] = false;
    for (const k of Object.keys(this.touch)) this.touch[k] = false;
    document.querySelectorAll('.touch-btn.active').forEach((el) => el.classList.remove('active'));
  }

  /** Smooth analog values for the physics step. */
  sample(dt) {
    if (!this.enabled) {
      this.steer = 0;
      this.throttle = 0;
      this.brake = 0;
      this.handbrake = 0;
      return this;
    }
    const left = this.keys.left || this.touch.left;
    const right = this.keys.right || this.touch.right;
    const targetSteer = (right ? 1 : 0) - (left ? 1 : 0);
    // Ramp steering quickly but not instantly; centre faster so the car settles.
    const rate = targetSteer === 0 ? 9.5 : 6.5;
    const diff = targetSteer - this.steer;
    const maxStep = rate * dt;
    this.steer += Math.abs(diff) <= maxStep ? diff : Math.sign(diff) * maxStep;
    if (Math.abs(this.steer) < 0.002 && targetSteer === 0) this.steer = 0;

    const wantThrottle = this.keys.up || this.touch.throttle ? 1 : 0;
    const wantBrake = this.keys.down || this.touch.brake ? 1 : 0;
    const wantHandbrake = this.keys.handbrake || this.touch.handbrake ? 1 : 0;
    this.throttle += (wantThrottle - this.throttle) * Math.min(1, dt * 16);
    this.brake += (wantBrake - this.brake) * Math.min(1, dt * 18);
    this.handbrake = wantHandbrake;
    return this;
  }
}
