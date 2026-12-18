// Multi-touch + keyboard driving controls for Apex GP.
//
// Touch: listens on the #touch-layer container and maps every active pointer
// to the control it started on (identified by [data-action]). Any number of
// buttons can be held at once, so 2-, 3- and 4-finger layouts work naturally.
// The optional F1 steering wheel (#steer-wheel) is driven by dragging a thumb
// left / right across it.
// Keyboard: arrows / WASD, Space = ERS boost, E or Shift = DRS, R = recover.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const TOUCH_KEYS = new Set([
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space', 'KeyA', 'KeyD', 'KeyW', 'KeyS',
  'KeyE', 'ShiftLeft', 'ShiftRight', 'KeyR', 'KeyC', 'KeyP', 'Escape', 'Enter', 'KeyM',
]);

export class Controls {
  constructor() {
    this.keys = new Set();
    this.pointers = new Map(); // pointerId -> action
    this.layer = null;
    this.enabled = false;
    this.steer = 0; // smoothed -1..1
    this.steerTarget = 0;
    this.wheelMode = false; // true = F1 steering wheel drives steering
    this.wheelEl = null;
    this.wheelPointer = null;
    this.wheelStartX = 0;
    this.wheelStartSteer = 0;
    this.wheelTarget = 0;
    this.prevDrs = false;
    this.handlers = {};
    this._onDown = this._onDown.bind(this);
    this._onMove = this._onMove.bind(this);
    this._onUp = this._onUp.bind(this);
    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onBlur = this._onBlur.bind(this);
    this._onContext = (e) => e.preventDefault();
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
    window.addEventListener('blur', this._onBlur);
  }

  on(name, fn) {
    this.handlers[name] = fn;
  }

  _emit(name, arg) {
    const fn = this.handlers[name];
    if (fn) fn(arg);
  }

  /** Attach to the DOM layer that contains the driving buttons. */
  attach(layer) {
    if (this.layer) {
      this.layer.removeEventListener('pointerdown', this._onDown);
      this.layer.removeEventListener('pointermove', this._onMove);
      this.layer.removeEventListener('pointerup', this._onUp);
      this.layer.removeEventListener('pointercancel', this._onUp);
      this.layer.removeEventListener('lostpointercapture', this._onUp);
      this.layer.removeEventListener('contextmenu', this._onContext);
    }
    this.layer = layer;
    this.wheelEl = layer ? layer.querySelector('#steer-wheel') : null;
    this.wheelPointer = null;
    this.wheelTarget = 0;
    if (!layer) return;
    layer.addEventListener('pointerdown', this._onDown, { passive: false });
    layer.addEventListener('pointermove', this._onMove, { passive: false });
    layer.addEventListener('pointerup', this._onUp, { passive: false });
    layer.addEventListener('pointercancel', this._onUp, { passive: false });
    layer.addEventListener('lostpointercapture', this._onUp, { passive: false });
    layer.addEventListener('contextmenu', this._onContext);
  }

  setEnabled(on) {
    const next = !!on;
    if (!next) {
      this.pointers.clear();
      this.keys.clear();
      this.steer = 0;
      this.steerTarget = 0;
      this.wheelPointer = null;
      this.wheelTarget = 0;
      if (this.layer) {
        for (const el of this.layer.querySelectorAll('.is-pressed')) el.classList.remove('is-pressed');
      }
      this._refreshPressed();
    }
    this.enabled = next;
  }

  _actionFromEvent(e) {
    const t = e.target && e.target.closest ? e.target.closest('[data-action]') : null;
    if (!t) return null;
    return t.getAttribute('data-action');
  }

  _onDown(e) {
    if (!this.enabled) return;
    const action = this._actionFromEvent(e);
    if (!action) return;
    e.preventDefault();
    try {
      e.target.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
    if (action === 'steer') {
      // Steering wheel: remember where the thumb landed and the current lock.
      this.wheelPointer = e.pointerId;
      this.wheelStartX = e.clientX;
      this.wheelStartSteer = this.steer;
      this.wheelTarget = this.steer;
      this.wheelEl?.classList.add('is-held');
      this._emit('press', 'steer');
      return;
    }
    this.pointers.set(e.pointerId, action);
    this._refreshPressed();
    this._emit('press', action);
  }

  _onMove(e) {
    if (!this.enabled) return;
    if (this.wheelPointer === e.pointerId) {
      e.preventDefault();
      const w = this.wheelEl && this.wheelEl.clientWidth ? this.wheelEl.clientWidth : 170;
      const travel = Math.max(56, w * 0.36);
      this.wheelTarget = clamp(this.wheelStartSteer + (e.clientX - this.wheelStartX) / travel, -1, 1);
      return;
    }
    if (!this.pointers.has(e.pointerId)) return;
    // Sliding a finger from steer-left onto steer-right swaps the steering
    // action smoothly without lifting, like a virtual steering pad.
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const t = el && el.closest ? el.closest('[data-action]') : null;
    const action = t ? t.getAttribute('data-action') : this.pointers.get(e.pointerId);
    const cur = this.pointers.get(e.pointerId);
    if (action && action !== cur) {
      const swapOk =
        (cur === 'steerLeft' && action === 'steerRight') ||
        (cur === 'steerRight' && action === 'steerLeft');
      if (swapOk) {
        this.pointers.set(e.pointerId, action);
        this._refreshPressed();
      }
    }
  }

  _onUp(e) {
    if (this.wheelPointer === e.pointerId) {
      this.wheelPointer = null;
      this.wheelTarget = 0;
      this.wheelEl?.classList.remove('is-held');
      return;
    }
    if (!this.pointers.has(e.pointerId)) return;
    this.pointers.delete(e.pointerId);
    this._refreshPressed();
  }

  /** Switch between arrow-button steering and the F1 steering wheel. */
  setWheelMode(on) {
    this.wheelMode = !!on;
    if (!this.wheelMode) {
      this.wheelPointer = null;
      this.wheelTarget = 0;
      this.wheelEl?.classList.remove('is-held');
    }
  }

  _isPressed(action) {
    if (action === 'steer') return this.wheelPointer !== null;
    for (const a of this.pointers.values()) if (a === action) return true;
    switch (action) {
      case 'steerLeft':
        return this.keys.has('ArrowLeft') || this.keys.has('KeyA');
      case 'steerRight':
        return this.keys.has('ArrowRight') || this.keys.has('KeyD');
      case 'throttle':
        return this.keys.has('ArrowUp') || this.keys.has('KeyW');
      case 'brake':
        return this.keys.has('ArrowDown') || this.keys.has('KeyS');
      case 'boost':
        return this.keys.has('Space');
      case 'drs':
        return this.keys.has('KeyE') || this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
      default:
        return false;
    }
  }

  _refreshPressed() {
    if (!this.layer) return;
    for (const el of this.layer.querySelectorAll('[data-action]')) {
      const a = el.getAttribute('data-action');
      el.classList.toggle('is-pressed', this._isPressed(a));
    }
  }

  _onKeyDown(e) {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (TOUCH_KEYS.has(e.code)) e.preventDefault();
    if (e.repeat) return;
    this.keys.add(e.code);
    this._refreshPressed();
    if (e.code === 'KeyR') this._emit('recover');
    else if (e.code === 'KeyC') this._emit('camera');
    else if (e.code === 'KeyP' || e.code === 'Escape') this._emit('pause');
    else if (e.code === 'KeyM') this._emit('mute');
    else if (e.code === 'Enter') this._emit('confirm');
  }

  _onKeyUp(e) {
    this.keys.delete(e.code);
    this._refreshPressed();
  }

  _onBlur() {
    this.keys.clear();
    this.pointers.clear();
    this.wheelPointer = null;
    this.wheelTarget = 0;
    this.wheelEl?.classList.remove('is-held');
    this._refreshPressed();
  }

  /** Current raw button states. */
  state() {
    const left = this.enabled && this._isPressed('steerLeft');
    const right = this.enabled && this._isPressed('steerRight');
    const throttle = this.enabled && this._isPressed('throttle');
    const brake = this.enabled && this._isPressed('brake');
    const boost = this.enabled && this._isPressed('boost');
    const drs = this.enabled && this._isPressed('drs');
    const wheelSteer = this.enabled && this.wheelPointer !== null ? this.wheelTarget : 0;
    let steerTarget = (right ? 1 : 0) - (left ? 1 : 0);
    if (this.wheelPointer !== null) steerTarget = wheelSteer;
    return {
      steerTarget,
      throttle: throttle ? 1 : 0,
      brake: brake ? 1 : 0,
      boost,
      drs,
    };
  }

  /**
   * Read driving input for this frame. Steering is rate-limited so taps give
   * small corrections and holds give full lock; throttle/brake pick the value
   * directly (analog inputs can be passed through `analog`).
   */
  read(dt, analog = null) {
    const s = this.state();
    let target = s.steerTarget;
    if (this._isPressed('steerLeft') && this._isPressed('steerRight')) target = 0;
    // Return-to-centre is a bit quicker when only a tap happened; holding
    // gives the full rate. Exponential-ish approach with snap near zero.
    // The F1 wheel responds almost directly (like a real steering rack), while
    // arrow buttons keep the gentler rate-limited feel.
    const wheelLock = this.wheelMode || this.wheelPointer !== null;
    const rate = target === 0 ? (wheelLock ? 9 : 5.5) : wheelLock ? 16 : 3.2;
    this.steer += (target - this.steer) * Math.min(1, rate * dt);
    if (Math.abs(this.steer) < 0.01 && target === 0) this.steer = 0;
    if (Math.abs(target) === 1 && Math.abs(this.steer) > 0.985) this.steer = target;
    const input = {
      steer: this.steer,
      throttle: analog && analog.throttle != null ? analog.throttle : s.throttle,
      brake: analog && analog.brake != null ? analog.brake : s.brake,
      boost: analog && analog.boost != null ? analog.boost : s.boost,
      drs: s.drs,
    };
    this.prevDrs = s.drs;
    return input;
  }

  /** Steering value for visual front-wheel angle (-1..1). */
  get steerValue() {
    return this.steer;
  }

  dispose() {
    this.attach(null);
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
  }
}
