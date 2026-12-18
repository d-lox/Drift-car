// Rotating minimap radar + circuit preview drawing for Apex GP.
//
// The radar keeps the player at the centre with the car's heading pointing up
// (GTA style) and draws a zoomed window of the circuit around the car, DRS
// zones, the start line, rival cars and a coloured upcoming-turn cue.

const ACCENT = '#ff2d3f';
const CYAN = '#2ce0d0';

/** Rotation + scale transform: world (x, z) → radar pixel coordinates. */
export function radarPoint(wx, wz, px, pz, yaw, scale, cx, cy) {
  const dx = wx - px;
  const dz = wz - pz;
  const cosY = Math.cos(yaw);
  const sinY = Math.sin(yaw);
  // right = (cos yaw, -sin yaw); forward = (-sin yaw, -cos yaw).
  const right = dx * cosY - dz * sinY;
  const fwd = -dx * sinY - dz * cosY;
  return [cx + right * scale, cy - fwd * scale];
}

/** World-space radius (metres) shown by a radar sized `sizeVmin` vmin. */
export function radarRadiusM(track, sizeVmin = 17) {
  // Tight street tracks zoom in further so corners stay readable.
  const base = track && track.street ? 95 : 125;
  return base * (sizeVmin / 17) * 0.9 + 14;
}

/**
 * Build a screen-space list of polyline runs for the track around the player.
 * Each run is { pts: [[sx,sy],...], drs: [[sx,sy],...] } and only includes
 * samples within `radius` pixels (+ margin) of the radar centre.
 */
export function radarRuns(track, index, px, pz, yaw, scale, cx, cy, radius) {
  const n = track.n;
  const ds = track.ds;
  const R = radius + 34;
  const win = Math.min(n, Math.ceil(((radius + 50) / scale / ds) * 1.15) + 30);
  const runs = [];
  let cur = null;
  const maxD2 = R * R;
  let prev = null;
  for (let k = -win; k <= win; k++) {
    const i = (((index + k) % n) + n) % n;
    // Track points are the centreline; offset the radar window along the
    // car's position (px/pz) so the local geometry stays stable.
    const p = radarPoint(track.x[i], track.z[i], px, pz, yaw, scale, cx, cy);
    const inside = (p[0] - cx) ** 2 + (p[1] - cy) ** 2 <= maxD2;
    if (inside) {
      if (!cur) {
        cur = { pts: [], drs: [] };
        if (prev) cur.pts.push(prev);
      }
      cur.pts.push(p);
      if (track.drsZone[i]) cur.drs.push(p);
    } else if (cur) {
      runs.push(cur);
      cur = null;
    }
    prev = p;
  }
  if (cur) runs.push(cur);
  return runs;
}

/** Upcoming-turn indicator for HUD + radar (GTA-style left/right cue). */
export function upcomingIndicator(turn) {
  if (!turn || !turn.dir) {
    return { side: 'none', dir: 0, label: '', dist: 0, severity: 0, show: false };
  }
  const right = turn.dir > 0;
  const side = right ? 'right' : 'left';
  const dist = Math.max(0, turn.dist || 0);
  const severity = Math.max(0, Math.min(1, turn.severity || 0));
  let strength = 'Slight';
  if (severity > 0.78) strength = 'Hairpin';
  else if (severity > 0.52) strength = 'Sharp';
  else if (severity > 0.32) strength = 'Medium';
  let label;
  if (turn.inCorner) label = right ? 'RIGHT' : 'LEFT';
  else if (dist < 12) label = right ? 'TURN RIGHT' : 'TURN LEFT';
  else label = right ? 'RIGHT AHEAD' : 'LEFT AHEAD';
  return { side, dir: turn.dir, label, dist, severity, strength, show: true, inCorner: !!turn.inCorner };
}

/**
 * Draw the rotating radar on a 2D canvas. `ctx` is expected to be already
 * scaled so that drawing units are CSS pixels.
 */
export function drawRadar(ctx, size, { track, px, pz, yaw, index, speed = 0, entries = [], turn = null, dpr = 1 }) {
  const w = size;
  const h = size * 0.86;
  const cx = w / 2;
  const cy = h / 2;
  const radius = Math.min(w, h) * 0.5 - 3;
  const rM = radarRadiusM(track, 17);
  const scale = (radius * 0.86) / rM;

  ctx.clearRect(0, 0, w, h);

  // ---- panel background ----------------------------------------------------
  ctx.save();
  roundRect(ctx, 0, 0, w, h, Math.min(w, h) * 0.16);
  ctx.clip();
  const bg = ctx.createRadialGradient(cx, cy, radius * 0.1, cx, cy, radius * 1.25);
  bg.addColorStop(0, 'rgba(38, 46, 62, 0.82)');
  bg.addColorStop(0.7, 'rgba(13, 17, 25, 0.86)');
  bg.addColorStop(1, 'rgba(8, 10, 16, 0.92)');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // subtle radial grid
  ctx.strokeStyle = 'rgba(255,255,255,0.055)';
  ctx.lineWidth = 1;
  for (let i = 1; i <= 2; i++) {
    ctx.beginPath();
    ctx.arc(cx, cy, (radius * i) / 2.2, 0, Math.PI * 2);
    ctx.stroke();
  }

  // ---- circuit geometry ----------------------------------------------------
  const runs = radarRuns(track, index, px, pz, yaw, scale, cx, cy, radius);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  // dark casing
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = Math.max(7, w * 0.075);
  for (const run of runs) strokePolyline(ctx, run.pts);
  // road
  ctx.strokeStyle = 'rgba(214, 224, 238, 0.92)';
  ctx.lineWidth = Math.max(3.6, w * 0.042);
  for (const run of runs) strokePolyline(ctx, run.pts);
  // DRS zones in cyan
  ctx.strokeStyle = CYAN;
  ctx.lineWidth = Math.max(3.6, w * 0.042);
  for (const run of runs) {
    if (run.drs.length > 1) {
      ctx.beginPath();
      const p0 = run.drs[0];
      ctx.moveTo(p0[0], p0[1]);
      for (let i = 1; i < run.drs.length; i++) ctx.lineTo(run.drs[i][0], run.drs[i][1]);
      ctx.stroke();
    }
  }

  // start/finish line if in view
  {
    const sp = radarPoint(track.x[0], track.z[0], px, pz, yaw, scale, cx, cy);
    if ((sp[0] - cx) ** 2 + (sp[1] - cy) ** 2 < (radius - 4) ** 2) {
      const a = radarPoint(track.x[0] + track.rx[0] * 7, track.z[0] + track.rz[0] * 7, px, pz, yaw, scale, cx, cy);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(sp[0], sp[1]);
      ctx.lineTo(a[0], a[1]);
      ctx.stroke();
    }
  }

  // ---- rival cars ----------------------------------------------------------
  for (const e of entries) {
    if (e.isPlayer) continue;
    const p = radarPoint(e.physics.x, e.physics.z, px, pz, yaw, scale, cx, cy);
    if ((p[0] - cx) ** 2 + (p[1] - cy) ** 2 > (radius - 2) ** 2) continue;
    ctx.beginPath();
    ctx.arc(p[0], p[1], Math.max(3.2, w * 0.036), 0, Math.PI * 2);
    ctx.fillStyle = e.car?.colors?.primary || '#ffd166';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(0,0,0,0.65)';
    ctx.stroke();
  }

  // ---- upcoming turn cue (chevron arcs around the player arrow) ------------
  if (turn && turn.dir) {
    const sev = Math.max(0.2, Math.min(1, turn.severity || 0.5));
    const col = turn.dir > 0 ? '#ffb020' : '#3fb6ff';
    const r0 = Math.min(w, h) * (0.2 + sev * 0.04);
    const start = turn.dir > 0 ? -0.55 : Math.PI + 0.55;
    const end = turn.dir > 0 ? 0.55 : Math.PI - 0.55;
    ctx.save();
    ctx.globalAlpha = 0.9;
    ctx.strokeStyle = col;
    ctx.lineCap = 'round';
    for (let k = 0; k < 3; k++) {
      const r = r0 + k * Math.max(3, w * 0.034);
      ctx.lineWidth = Math.max(2.2, w * 0.022);
      ctx.beginPath();
      if (turn.dir > 0) ctx.arc(cx, cy, r, start, end, false);
      else ctx.arc(cx, cy, r, start, end, true);
      ctx.stroke();
    }
    ctx.restore();
  }

  // ---- player arrow (always pointing up) ------------------------------------
  const s = Math.max(7, w * 0.085);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 4;
  ctx.beginPath();
  ctx.moveTo(0, -s * 1.15);
  ctx.lineTo(s * 0.78, s * 0.86);
  ctx.lineTo(0, s * 0.42);
  ctx.lineTo(-s * 0.78, s * 0.86);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = Math.max(1.6, w * 0.018);
  ctx.strokeStyle = ACCENT;
  ctx.stroke();
  ctx.restore();

  ctx.restore(); // clip

  // border + north tick
  roundRect(ctx, 0.75, 0.75, w - 1.5, h - 1.5, Math.min(w, h) * 0.16);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = 'rgba(255,255,255,0.16)';
  ctx.stroke();
}

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function strokePolyline(ctx, pts) {
  if (!pts || pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.stroke();
}

/**
 * Normalised outline of a circuit for cards/menus: [[u, v], ...] fitted into
 * 0..1 with aspect ratio preserved and a small margin. `samples` controls
 * detail; the start line point is included first.
 */
export function circuitOutline(track, samples = 140) {
  const n = track.n;
  const step = Math.max(1, Math.floor(n / samples));
  const raw = [];
  for (let i = 0; i < n; i += step) raw.push([track.x[i], track.z[i]]);
  const b = track.bounds;
  const size = Math.max(1, b.size);
  const out = [];
  for (const [x, z] of raw) {
    out.push([(x - b.cx) / size + 0.5, (z - b.cz) / size + 0.5]);
  }
  return out;
}

/** Draw a circuit outline inside a w×h box (for selection cards). */
export function drawCircuitPreview(ctx, track, w, h, { color = '#e8eef7', accent = ACCENT, drs = true, fill = true, lineWidth = 2.4, padding = 12, startDot = true, glow = false } = {}) {
  const n = track.n;
  const b = track.bounds;
  const size = Math.max(1, b.size);
  const scale = (Math.min(w, h) - padding * 2) / size;
  const ox = w / 2;
  const oy = h / 2;
  const X = (x) => ox + (x - b.cx) * scale;
  const Y = (z) => oy + (z - b.cz) * scale;
  const step = Math.max(1, Math.floor(n / 260));

  ctx.save();
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const trace = () => {
    ctx.beginPath();
    let first = true;
    for (let i = 0; i < n; i += step) {
      const px = X(track.x[i]);
      const py = Y(track.z[i]);
      if (first) {
        ctx.moveTo(px, py);
        first = false;
      } else ctx.lineTo(px, py);
    }
    // close the loop back to sample 0 (step lands on n or near it)
    ctx.lineTo(X(track.x[0]), Y(track.z[0]));
    ctx.closePath();
  };

  if (fill) {
    trace();
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    ctx.fill();
  }
  if (glow) {
    trace();
    ctx.strokeStyle = 'rgba(255,45,63,0.28)';
    ctx.lineWidth = lineWidth + 5;
    ctx.stroke();
  }
  // casing
  trace();
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = lineWidth + 3.5;
  ctx.stroke();
  // main line
  trace();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
  // DRS zones
  if (drs) {
    ctx.strokeStyle = CYAN;
    ctx.lineWidth = lineWidth;
    let drawing = false;
    for (let i = 0; i < n; i += step) {
      if (track.drsZone[i]) {
        if (!drawing) {
          ctx.beginPath();
          ctx.moveTo(X(track.x[i]), Y(track.z[i]));
          drawing = true;
        } else ctx.lineTo(X(track.x[i]), Y(track.z[i]));
      } else if (drawing) {
        ctx.stroke();
        drawing = false;
      }
    }
    if (drawing) ctx.stroke();
  }
  // start line dot
  if (startDot) {
    const sx = X(track.x[0]);
    const sy = Y(track.z[0]);
    ctx.beginPath();
    ctx.arc(sx, sy, Math.max(3, lineWidth * 1.3), 0, Math.PI * 2);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();
  }
  ctx.restore();
}

/** Draw a soft chevron arrow for the HUD turn indicator. */
export function drawTurnIcon(ctx, w, h, side, dir, severity = 0.5) {
  const col = dir > 0 ? '#ffb020' : '#3fb6ff';
  ctx.clearRect(0, 0, w, h);
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const s = Math.min(w, h) * 0.34;
  const bend = 0.5 + severity * 0.7;
  // shaft rising from the bottom then curving left/right
  const d = dir > 0 ? 1 : -1;
  ctx.strokeStyle = col;
  ctx.lineWidth = Math.max(4, s * 0.42);
  ctx.beginPath();
  ctx.moveTo(0, s * 1.05);
  ctx.lineTo(0, s * 0.1);
  ctx.quadraticCurveTo(0, -s * 0.55, d * s * bend, -s * (0.45 + severity * 0.2));
  ctx.stroke();
  // arrow head
  const hx = d * s * bend;
  const hy = -s * (0.45 + severity * 0.2);
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(hx + d * s * 0.55, hy - s * 0.05);
  ctx.lineTo(hx - d * s * 0.38, hy - s * 0.5);
  ctx.lineTo(hx - d * s * 0.2, hy + s * 0.32);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  return side;
}
