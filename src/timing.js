// Lap timing, time formatting and medal targets for Apex GP.

export function formatTime(t, showSign = false) {
  if (t == null || !Number.isFinite(t)) return showSign ? '--.---' : "--:--.---";
  const neg = t < 0;
  const total = Math.abs(t);
  const m = Math.floor(total / 60);
  const s = Math.floor(total - m * 60);
  const ms = Math.floor((total - Math.floor(total)) * 1000 + 1e-6);
  const body = `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
  if (neg) return `-${body}`;
  return showSign ? `+${body}` : body;
}

export function formatLap(t) {
  if (t == null || !Number.isFinite(t)) return '--:--.---';
  return formatTime(t);
}

export function formatGap(gap) {
  if (gap == null || !Number.isFinite(gap)) return '--';
  if (gap >= 60) return formatTime(gap, true);
  return `+${gap.toFixed(3)}`;
}

/** Medal thresholds for Time Attack (based on the circuit's target lap). */
export function medalTargets(track) {
  const t = track && track.targetLapS ? track.targetLapS : 90;
  return {
    gold: t,
    silver: t * 1.05,
    bronze: t * 1.16,
  };
}

export function medalFor(lapTime, track) {
  if (lapTime == null || !Number.isFinite(lapTime)) return null;
  const t = medalTargets(track);
  if (lapTime <= t.gold) return 'gold';
  if (lapTime <= t.silver) return 'silver';
  if (lapTime <= t.bronze) return 'bronze';
  return null;
}

export const MEDAL_META = {
  gold: { label: 'Gold', icon: 'medal-gold', color: '#ffd166' },
  silver: { label: 'Silver', icon: 'medal-silver', color: '#d7dde6' },
  bronze: { label: 'Bronze', icon: 'medal-bronze', color: '#e0955a' },
};

/**
 * Lap timer for the player's car.
 *
 * Time runs continuously from lights out. A lap is completed when the sample
 * index wraps across the start/finish line (high index -> low index) while
 * moving forward. `lapsDone` counts completed laps; the first crossing ends
 * lap 1 (which includes the launch from the grid).
 */
export class LapTimer {
  constructor({ totalLaps = 3, mode = 'timeattack' } = {}) {
    this.totalLaps = totalLaps;
    this.mode = mode;
    this.reset();
  }

  reset() {
    this.time = 0;
    this.running = false;
    this.lapsDone = 0;
    this.crossings = 0;
    this.lapStartTime = 0;
    this.curLapTime = 0;
    this.lastLap = null;
    this.bestLap = null;
    this.laps = [];
    this.prevIndex = null;
    this.lastCrossTime = -100;
    this.started = false;
  }

  start() {
    this.running = true;
    this.started = true;
    this.lapStartTime = 0;
    this.lastCrossTime = -100;
  }

  /** Call after a player reset/teleport so the wrap detector does not fire. */
  resync(index) {
    this.prevIndex = index;
  }

  get currentLapNumber() {
    return Math.min(this.totalLaps, this.lapsDone + 1);
  }

  tick(dt, { index, n, forward = true }) {
    const events = [];
    if (!this.started) return events;
    if (this.running) {
      this.time += dt;
      this.curLapTime = this.time - this.lapStartTime;
    }
    if (this.prevIndex !== null && forward && this.running) {
      const wrapped = this.prevIndex >= n * 0.9 && index <= n * 0.1;
      if (wrapped && this.time - this.lastCrossTime > 4) {
        this.crossings += 1;
        this.lastCrossTime = this.time;
        // The grid sits behind the start line, so the first crossing only
        // starts the first flying lap; lap 1 is timed from lights out to the
        // second crossing (launch + one full lap).
        if (this.crossings >= 2) {
          this.lapsDone += 1;
          const lapTime = this.time - this.lapStartTime;
          this.lapStartTime = this.time;
          this.curLapTime = 0;
          this.lastLap = lapTime;
          const isBest = this.bestLap == null || lapTime < this.bestLap;
          if (isBest) this.bestLap = lapTime;
          this.laps.push(lapTime);
          events.push({ type: 'lap', lapNumber: this.lapsDone, lapTime, isBest, final: false });
          if (this.lapsDone >= this.totalLaps) {
            this.running = false;
            events[events.length - 1].final = true;
            events.push({ type: 'finish', time: this.time, bestLap: this.bestLap });
          }
        }
      }
    }
    this.prevIndex = index;
    return events;
  }
}
