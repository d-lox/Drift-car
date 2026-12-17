// Drift scoring rules, kept free of DOM/game-engine code so they can be
// unit-tested in Node.
//
//  * Sliding sideways above ~11 degrees at speed earns points into a pending
//    pot. The multiplier grows the longer one continuous drift lasts (max x5).
//  * Every time the pot reaches `bankStep` (500) that chunk is banked into the
//    permanent score straight away, so most points can never be lost.
//  * When the drift ends (car straightens for 0.6 s) the remainder is banked.
//  * Hitting a wall hard drops only the un-banked remainder.

export const BANK_STEP = 500;
export const GRACE_TIME = 0.6;
export const MIN_SPEED = 8.0; // m/s
export const MIN_SLIP_DEG = 11;
export const MIN_VLONG = 2.5;

export class DriftScorer {
  constructor(best = 0, bankStep = BANK_STEP) {
    this.bankStep = bankStep;
    this.best = Math.max(0, Math.floor(best));
    this.reset();
  }

  /** Start a new run. Keeps the all-time best. */
  reset() {
    this.score = 0;
    this.pending = 0;
    this.mult = 1;
    this.driftTime = 0;
    this.grace = 0;
    this.drifting = false;
    return this;
  }

  get total() {
    return this.score + this.pending;
  }

  /**
   * Advance the scoring state by dt seconds using physics telemetry.
   * @returns {Array<{type:'bank', amount:number, partial:boolean, finished:boolean, driftTime:number, score:number, bestImproved:boolean}>}
   */
  update(dt, { speed, slipDeg, slipRad, vLong }) {
    const events = [];
    const driftingNow = speed > MIN_SPEED && Math.abs(slipDeg) > MIN_SLIP_DEG && vLong > MIN_VLONG;

    if (driftingNow) {
      if (!this.drifting) {
        this.drifting = true;
        this.driftTime = 0;
        this.mult = 1;
      }
      this.grace = GRACE_TIME;
      this.driftTime += dt;
      this.mult = Math.min(5, 1 + this.driftTime * 0.5);

      const gain = speed * Math.max(0, Math.abs(slipRad) - 0.13) * 16 * dt * this.mult;
      this.pending += gain;

      if (this.pending >= this.bankStep) {
        const chunks = Math.floor(this.pending / this.bankStep);
        this.pending -= chunks * this.bankStep;
        events.push(this._bank(this.bankStep * chunks, true, false));
      }
    } else if (this.drifting) {
      this.grace -= dt;
      if (this.grace <= 0) {
        const ev = this._finish();
        if (ev) events.push(ev);
      }
    }
    return events;
  }

  /**
   * The player hit a wall. Drops any pending drift.
   * @returns {boolean} true if something was lost (so the HUD can show "DRIFT LOST").
   */
  crash() {
    const hadPending = this.pending >= 20;
    const wasDrifting = this.drifting;
    this.pending = 0;
    this.drifting = false;
    this.driftTime = 0;
    this.grace = 0;
    this.mult = 1;
    return hadPending || wasDrifting;
  }

  _finish() {
    const rest = Math.round(this.pending);
    const driftTime = this.driftTime;
    this.pending = 0;
    this.drifting = false;
    this.driftTime = 0;
    this.grace = 0;
    this.mult = 1;
    if (rest >= 10) return this._bank(rest, false, true, driftTime);
    return null;
  }

  _bank(amount, partial, finished, driftTime = this.driftTime) {
    const pts = Math.round(amount);
    if (pts <= 0) return null;
    this.score += pts;
    let bestImproved = false;
    if (this.score > this.best) {
      this.best = Math.round(this.score);
      bestImproved = true;
    }
    return {
      type: 'bank',
      amount: pts,
      partial,
      finished,
      driftTime,
      score: this.score,
      bestImproved,
    };
  }
}
