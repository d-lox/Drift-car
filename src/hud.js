// DOM HUD controller. Keeps cached copies of the last displayed values so it
// only touches the DOM when something actually changed.

const fmt = new Intl.NumberFormat('en-US');

export class HUD {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.el = {
      app: $('app'),
      score: $('score'),
      best: $('best'),
      speed: $('speed'),
      gear: $('gear'),
      distance: $('distance'),
      rpmFill: $('rpm-fill'),
      driftBanner: $('drift-banner'),
      driftMult: $('drift-mult'),
      driftPending: $('drift-pending'),
      driftBarFill: $('drift-bar-fill'),
      driftHint: $('drift-hint'),
      driftPill: $('drift-pill'),
      driftPillValue: $('drift-pill-value'),
      toast: $('toast'),
      crashFlash: $('crash-flash'),
      btnSound: $('btn-sound'),
      btnPauseSound: $('btn-pause-sound'),
      startBest: $('start-best'),
      pauseScore: $('pause-score'),
      pauseDistance: $('pause-distance'),
    };
    this._last = {};
    this._toastTimer = 0;
    this._flashTimer = 0;
  }

  setState(state) {
    this.el.app.dataset.state = state;
    document.body.classList.toggle('in-game', state === 'playing');
  }

  setBest(best) {
    const text = fmt.format(Math.round(best));
    if (this._last.best !== text) {
      this._last.best = text;
      this.el.best.textContent = text;
      this.el.startBest.textContent = text;
    }
  }

  setMuted(muted) {
    if (this._last.muted === muted) return;
    this._last.muted = muted;
    this.el.btnSound.textContent = muted ? '🔇' : '🔊';
    this.el.btnSound.classList.toggle('muted', muted);
    this.el.btnPauseSound.textContent = muted ? 'Sound: OFF' : 'Sound: ON';
  }

  update({ score, speedKmh, gear, rpm, distance, distanceText }) {
    const s = Math.round(score);
    if (this._last.score !== s) {
      this._last.score = s;
      this.el.score.textContent = fmt.format(s);
    }
    const sp = Math.round(speedKmh);
    if (this._last.speed !== sp) {
      this._last.speed = sp;
      this.el.speed.textContent = String(sp);
    }
    if (this._last.gear !== gear) {
      this._last.gear = gear;
      this.el.gear.textContent = gear;
    }
    const distTxt = distanceText ?? (distance >= 1000 ? `${(distance / 1000).toFixed(2)} km` : `${Math.round(distance)} m`);
    if (this._last.distance !== distTxt) {
      this._last.distance = distTxt;
      this.el.distance.textContent = distTxt;
    }
    const rpmPct = Math.round(Math.min(1, Math.max(0, rpm)) * 100);
    if (this._last.rpm !== rpmPct) {
      this._last.rpm = rpmPct;
      this.el.rpmFill.style.width = `${rpmPct}%`;
    }
  }

  updateDrift({ pending, mult, active, hint, danger = false }) {
    const p = Math.floor(pending);
    if (this._last.pending !== p) {
      this._last.pending = p;
      this.el.driftPending.textContent = fmt.format(p);
      this.el.driftPillValue.textContent = fmt.format(p);
    }
    const m = mult.toFixed(1);
    if (this._last.mult !== m) {
      this._last.mult = m;
      this.el.driftMult.textContent = `×${m}`;
    }
    const pct = Math.min(100, Math.round((pending / 500) * 100));
    if (this._last.bar !== pct) {
      this._last.bar = pct;
      this.el.driftBarFill.style.width = `${pct}%`;
    }
    if (this._last.driftActive !== active) {
      this._last.driftActive = active;
      this.el.driftBanner.classList.toggle('active', active);
      this.el.driftPill.classList.toggle('active', active);
      this.el.app.classList.toggle('drifting', active);
    }
    const h = active ? hint : '';
    if (this._last.hint !== h) {
      this._last.hint = h;
      this.el.driftHint.textContent = h;
    }
    const d = active && danger;
    if (this._last.danger !== d) {
      this._last.danger = d;
      this.el.driftBanner.classList.toggle('danger', d);
    }
  }

  toast(text, kind = 'good') {
    const el = this.el.toast;
    el.textContent = text;
    el.className = `toast show ${kind}`;
    // Retrigger the pop animation.
    void el.offsetWidth;
    el.classList.add('pop');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      el.className = 'toast';
    }, 1700);
  }

  flashCrash(strength) {
    const el = this.el.crashFlash;
    el.style.transition = 'none';
    el.style.opacity = String(Math.min(0.55, 0.16 + strength * 0.04));
    void el.offsetWidth;
    el.style.transition = 'opacity 0.55s ease-out';
    el.style.opacity = '0';
  }

  showCameraNotice(show) {
    if (this._last.notice === show) return;
    this._last.notice = show;
    document.body.classList.toggle('show-rotate', show);
  }
}
