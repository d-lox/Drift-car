// Apex GP — main runtime.
// Wires the F1 physics/race session, procedural circuit world, original car
// models, VFX, audio, multi-touch controls, minimap, HUD and menus into one
// fixed-timestep loop. All game data lives in config/ and src/data/.

import * as THREE from 'three';
import './style.css';
import { RaceSession, MODE_META, getTrack } from './race.js';
import { circuitById } from './track.js';
import { TrackWorld } from './trackWorld.js';
import { createF1Car } from './car.js';
import { VFX } from './vfx.js';
import { AudioManager, musicForCircuit } from './audio.js';
import { Controls } from './controls.js';
import { drawRadar, upcomingIndicator } from './minimap.js';
import { loadSettings, loadProfile, saveProfile, saveSettings, resolveQuality } from './settings.js';
import { carById } from './cars.js';
import { formatTime, formatLap } from './timing.js';
import { UI } from './ui.js';

const FIXED_DT = 1 / 120;
const MAX_FRAME_DT = 1 / 20;
const CAMERA_MODES = ['chase', 'far', 'hood', 'cockpit'];
const CAMERA_LABELS = { chase: 'CHASE CAM', far: 'FAR CAM', hood: 'HOOD CAM', cockpit: 'COCKPIT CAM' };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

const isTouch =
  (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
  ('ontouchstart' in window && navigator.maxTouchPoints > 0);
document.body.classList.toggle('touch-device', !!isTouch);

// -------------------------------------------------------- persisted state ---
let settings = loadSettings();
const profile = loadProfile();
if (!profile.bestLaps) profile.bestLaps = {};
if (!profile.bestCruise) profile.bestCruise = {};

// --------------------------------------------------------------- renderer ---
const canvas = document.getElementById('game');
let quality = resolveQuality(settings.graphics.quality);
let adaptScale = 1; // render-resolution multiplier, lowered by the thermal governor

let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    // MSAA is the single biggest mobile GPU cost here; a sharp resolution cap
    // plus the bloom-free pipeline looks cleaner and runs much cooler.
    antialias: false,
    powerPreference: 'high-performance',
    alpha: false,
    stencil: false,
    depth: true,
    preserveDrawingBuffer: false,
  });
} catch (err) {
  console.error('WebGL unavailable', err);
  document.getElementById('app').dataset.state = 'error';
  throw err;
}
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.08;
renderer.shadowMap.enabled = false;

const camera = new THREE.PerspectiveCamera(58, 1, 0.15, 5200);
const _look = new THREE.Vector3();

// ------------------------------------------------------------ audio + input --
const audio = new AudioManager('./');
audio.load();
let audioUnlocked = false;
function unlockAudio() {
  if (!audio.ctx) audio.load();
  audioUnlocked = true;
  audio.unlock().then(() => audio.applySettings(settings.audio));
  if (!audio.loading) audio.applySettings(settings.audio);
}
window.addEventListener('pointerdown', () => unlockAudio(), { passive: true });
window.addEventListener('keydown', () => unlockAudio(), { passive: true });

// -------------------------------------------------------------- global state --
let state = 'loading'; // loading | menu | race | paused | results | error
let lastFrame = performance.now();
let accumulator = 0;
let elapsedTime = 0;
let fpsFrames = 0;
let fpsAccum = 0;
let fpsValue = 60;
let perfFrames = 0;
let perfAccum = 0;
let perfWindows = 0;
let perfGoodWindows = 0;
let lastResults = null;
// Frame-rate governor: menus render at ~30 fps, racing at <=60 fps (the S25
// display runs at 120 Hz, so this halves GPU work), paused/results render 0.
const MENU_FPS = 30;
const RACE_FPS = 60;
let lastRenderAt = 0;
let lastFpsAt = 0;
const MIN_RENDER_SCALE = 0.5;
const MAX_RENDER_SCALE = 1.0;

function nextFrame() {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}
async function paint() {
  await nextFrame();
  await nextFrame();
}

function currentQuality() {
  return resolveQuality(settings.graphics.quality);
}
function particleAmount() {
  const tier = quality === 'low' ? 0.45 : quality === 'medium' ? 0.75 : 1;
  return clamp(settings.graphics.particles * tier, 0.2, 1.3);
}

// ============================================================== SHOWROOM =====
const menuScene = new THREE.Scene();
menuScene.background = new THREE.Color('#05070c');
menuScene.fog = new THREE.Fog('#05070c', 20, 48);

const showroom = {
  group: null,
  car: null,
  carId: null,
  spin: 0.65,
  spinVel: 0.3,
  pop: 0,
  time: 0,
  dragging: false,
  drag: null,
  lastDx: 0,
};
const menuCam = { x: 4.7, y: 2.15, z: 8.4, tx: -2.3, ty: 0.72, tz: 0, ready: false };

function initShowroom() {
  const root = new THREE.Group();
  root.name = 'showroom';
  menuScene.add(root);

  // Lighting: warm key, cool fill and racing-red / teal rim accents.
  const hemi = new THREE.HemisphereLight(0xdbe8ff, 0x141824, 0.95);
  menuScene.add(hemi);
  const key = new THREE.SpotLight(0xfff4e6, 520, 46, 0.66, 0.7, 1.4);
  key.position.set(3.6, 7.8, 5.6);
  key.target.position.set(0, 0.45, 0);
  menuScene.add(key, key.target);
  const fill = new THREE.SpotLight(0x9cc4ff, 170, 46, 0.78, 0.85, 1.2);
  fill.position.set(-5.8, 5.4, -4.6);
  fill.target.position.set(0, 0.5, 0);
  menuScene.add(fill, fill.target);
  const rimRed = new THREE.PointLight(0xff2d3f, 70, 24, 2);
  rimRed.position.set(-5.4, 2.5, 3.4);
  menuScene.add(rimRed);

  // Floor + turntable.
  const floorGeo = new THREE.CircleGeometry(36, 48);
  floorGeo.rotateX(-Math.PI / 2);
  const floor = new THREE.Mesh(
    floorGeo,
    new THREE.MeshStandardMaterial({ color: 0x0a0d15, roughness: 0.3, metalness: 0.72 }),
  );
  floor.position.y = -0.3;
  root.add(floor);

  const plat = new THREE.Mesh(
    new THREE.CylinderGeometry(4.25, 4.5, 0.36, 64),
    new THREE.MeshStandardMaterial({ color: 0x151a25, roughness: 0.28, metalness: 0.78 }),
  );
  plat.position.y = -0.16;
  root.add(plat);
  const inner = new THREE.Mesh(
    new THREE.CylinderGeometry(3.42, 3.42, 0.012, 64),
    new THREE.MeshStandardMaterial({ color: 0x1d2534, roughness: 0.52, metalness: 0.42 }),
  );
  inner.position.y = 0.008;
  root.add(inner);

  // Glowing rings around the turntable.
  const mkRing = (radius, tube, color, opacity = 1) => {
    const m = new THREE.Mesh(
      new THREE.TorusGeometry(radius, tube, 8, 96),
      new THREE.MeshBasicMaterial({ color, transparent: opacity < 1, opacity, toneMapped: false }),
    );
    m.rotation.x = Math.PI / 2;
    return m;
  };
  const ringA = mkRing(4.38, 0.03, 0xff2d3f);
  ringA.position.y = 0.012;
  root.add(ringA);
  const ringB = mkRing(3.5, 0.014, 0x2ce0d0, 0.55);
  ringB.position.y = 0.024;
  root.add(ringB);
  const ringC = mkRing(5.05, 0.012, 0x9fb6ff, 0.22);
  ringC.position.y = -0.02;
  root.add(ringC);

  // Back wall + vertical light bars (premium studio backdrop).
  const wall = new THREE.Mesh(
    new THREE.PlaneGeometry(44, 16),
    new THREE.MeshStandardMaterial({ color: 0x0b0f18, roughness: 0.92, metalness: 0.08 }),
  );
  wall.position.set(0, 4.2, -10.5);
  root.add(wall);
  const barGeo = new THREE.BoxGeometry(0.08, 3.8, 0.08);
  const barCols = [0xff2d3f, 0x8fb6ff, 0x2ce0d0, 0xffffff, 0xffffff, 0x2ce0d0, 0x8fb6ff, 0xff2d3f];
  for (let i = 0; i < 8; i++) {
    const bar = new THREE.Mesh(
      barGeo,
      new THREE.MeshBasicMaterial({ color: barCols[i], transparent: true, opacity: 0.5, toneMapped: false }),
    );
    bar.position.set(-6.3 + i * 1.8, 2.0, -10.1);
    root.add(bar);
  }
  // Overhead light strips.
  const stripGeo = new THREE.BoxGeometry(8.2, 0.05, 0.22);
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Mesh(
      stripGeo,
      new THREE.MeshBasicMaterial({ color: 0xdfeaff, toneMapped: false }),
    );
    s.position.set(0, 8.4, -6 + i * 3.6);
    s.rotation.y = 0.1 * (i - 1);
    root.add(s);
  }

  showroom.group = new THREE.Group();
  showroom.group.position.y = 0.03;
  root.add(showroom.group);
}

function loadShowroomCar(carId, dir = 0) {
  const car = carById(carId);
  if (showroom.car && showroom.carId === car.id) return;
  if (showroom.car) showroom.car.dispose();
  showroom.car = createF1Car(car, { shadows: false, details: true });
  showroom.carId = car.id;
  showroom.group.add(showroom.car.group);
  showroom.pop = 1;
  showroom.spinVel = dir ? dir * 1.9 : 0.9;
}

function updateShowroom(dt) {
  showroom.time += dt;
  if (!showroom.dragging) {
    showroom.spinVel += (0.3 - showroom.spinVel) * Math.min(1, dt * 1.7);
    showroom.spin += showroom.spinVel * dt;
  }
  showroom.pop = Math.max(0, showroom.pop - dt * 2.4);
  if (showroom.group) {
    showroom.group.rotation.y = Math.PI + showroom.spin;
    showroom.group.scale.setScalar(1 + showroom.pop * 0.035 * showroom.pop);
    showroom.group.position.y = 0.03 + showroom.pop * 0.045 * showroom.pop;
  }
  if (showroom.car) {
    showroom.car.update(dt, {
      speed: 0,
      steerAngle: Math.sin(showroom.time * 0.8) * 0.11,
      drs: false,
      brake: 0,
      reversing: false,
    });
  }
}

function updateMenuCamera(dt, snap = false) {
  const aspect = camera.aspect || 1.7;
  const port = clamp((1.3 - aspect) / 0.85, 0, 1);
  const t = elapsedTime;
  const px = lerp(4.7, 3.1, port) + Math.sin(t * 0.21) * 0.26 * (1 - port * 0.5);
  const py = lerp(2.15, 2.85, port) + Math.sin(t * 0.17 + 0.6) * 0.07;
  const pz = lerp(8.4, 11.8, port);
  const tx = lerp(-2.3, 0, port);
  const ty = lerp(0.72, 0.42, port);
  const k = snap || !menuCam.ready ? 1 : 1 - Math.exp(-dt * 2.4);
  menuCam.x += (px - menuCam.x) * k;
  menuCam.y += (py - menuCam.y) * k;
  menuCam.z += (pz - menuCam.z) * k;
  menuCam.tx += (tx - menuCam.tx) * k;
  menuCam.ty += (ty - menuCam.ty) * k;
  menuCam.tz = 0;
  menuCam.ready = true;
  camera.position.set(menuCam.x, menuCam.y, menuCam.z);
  _look.set(menuCam.tx, menuCam.ty, menuCam.tz);
  camera.lookAt(_look);
  const fovT = lerp(37, 42, port);
  if (Math.abs(camera.fov - fovT) > 0.05) {
    camera.fov = fovT;
    camera.updateProjectionMatrix();
  }
}

// Garage drag-to-rotate (pointer lands on the canvas because menu-root is transparent to input).
canvas.addEventListener('pointerdown', (e) => {
  if (state !== 'menu') return;
  if (!ui || ui.screen !== 'garage') return;
  if (ui.isOverlayOpen('overlay-settings') || ui.isOverlayOpen('overlay-layout')) return;
  showroom.dragging = true;
  showroom.drag = { id: e.pointerId, x: e.clientX };
  showroom.lastDx = 0;
  try {
    canvas.setPointerCapture(e.pointerId);
  } catch {
    /* ignore */
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!showroom.dragging || !showroom.drag || e.pointerId !== showroom.drag.id) return;
  const dx = e.clientX - showroom.drag.x;
  showroom.drag.x = e.clientX;
  showroom.lastDx = dx;
  showroom.spin += dx * 0.012;
});
function endShowroomDrag(e) {
  if (!showroom.dragging || !showroom.drag || (e && e.pointerId !== showroom.drag.id)) return;
  showroom.dragging = false;
  showroom.spinVel = clamp(showroom.lastDx * 2.2, -3.5, 3.5);
  showroom.drag = null;
}
canvas.addEventListener('pointerup', endShowroomDrag);
canvas.addEventListener('pointercancel', endShowroomDrag);
canvas.addEventListener('lostpointercapture', endShowroomDrag);

// ============================================================== RACE SCENE ===
const raceScene = new THREE.Scene();
let session = null;
let world = null;
let raceVfx = null;
let raceCars = [];
let raceStarting = false;
let finishTimer = 0;
let pendingResults = null;
let resultsCtx = null;
let scrape = 0;
let scrapeSide = 1;
let cameraMode = CAMERA_MODES.includes(settings.gameplay.camera) ? settings.gameplay.camera : 'chase';
const camRig = { yaw: 0, x: 0, y: 0, z: 0, lx: 0, ly: 0, lz: 0, fov: 58, ready: false };

const BLOB_GEO = new THREE.CircleGeometry(1, 20);
const BLOB_MAT = new THREE.MeshBasicMaterial({
  color: 0x000000,
  transparent: true,
  opacity: 0.4,
  depthWrite: false,
  polygonOffset: true,
  polygonOffsetFactor: -2,
  polygonOffsetUnits: -2,
});

function makeRaceCar(e, track) {
  const model = createF1Car(e.car, { shadows: false, details: quality !== 'low' });
  // Fake soft contact shadow keeps every car grounded without shadow maps.
  const blob = new THREE.Mesh(BLOB_GEO, BLOB_MAT);
  blob.rotation.x = -Math.PI / 2;
  blob.position.y = 0.045;
  blob.scale.set(1.12, 2.62, 1);
  blob.renderOrder = 1;
  model.group.add(blob);
  raceScene.add(model.group);
  const row = track.y[track.wrapIndex(e.index)] ?? 0;
  model.group.position.set(e.physics.x, row, e.physics.z);
  model.group.rotation.y = e.physics.yaw;
  e._visY = row;
  return { model, entry: e, y: row };
}

function disposeRace() {
  finishTimer = 0;
  pendingResults = null;
  if (raceVfx) {
    raceVfx.dispose();
    raceVfx = null;
  }
  for (const rc of raceCars) rc.model.dispose();
  raceCars = [];
  if (world) {
    world.dispose();
    world = null;
  }
  if (camera.parent) camera.parent.remove(camera);
  raceScene.fog = null;
  raceScene.background = null;
  audio.setWeather(null);
  session = null;
  accumulator = 0;
}

function snapRaceCamera() {
  camRig.ready = false;
  updateRaceCamera(1 / 60);
}

function applyCameraShake() {
  if (!raceVfx) return;
  const g = settings.graphics;
  if (g.cameraShake <= 0) return;
  camera.translateX(raceVfx.shakeOffset.x);
  camera.translateY(raceVfx.shakeOffset.y);
}

function updateRaceCamera(dt) {
  if (!session) return;
  const player = session.player;
  const cp = player.physics;
  const idx = session.track.wrapIndex(player.index);
  const baseY = player._visY ?? session.track.y[idx] ?? 0;
  const speed = cp.telemetry.speed;
  const sf = clamp(speed / 85, 0, 1);
  const mode = cameraMode;

  if (mode === 'hood' || mode === 'cockpit') {
    const fx = -Math.sin(cp.yaw);
    const fz = -Math.cos(cp.yaw);
    const rx = Math.cos(cp.yaw);
    const rz = -Math.sin(cp.yaw);
    const offF = mode === 'hood' ? 0.42 : -0.12;
    const lx = mode === 'hood' ? 0 : -0.34;
    const offY = mode === 'hood' ? 1.05 : 1.2;
    const tx = cp.x + fx * offF + rx * lx;
    const tz = cp.z + fz * offF + rz * lx;
    const vib = (mode === 'hood' ? 0.014 : 0.008) * (0.25 + sf) * Math.sin(elapsedTime * 47);
    const ty = baseY + offY + vib;
    const k = camRig.ready ? 1 - Math.exp(-dt * 32) : 1;
    camRig.x += (tx - camRig.x) * k;
    camRig.y += (ty - camRig.y) * k;
    camRig.z += (tz - camRig.z) * k;
    camRig.yaw += wrapAngle(cp.yaw - camRig.yaw) * k;
    camera.position.set(camRig.x, camRig.y, camRig.z);
    _look.set(camRig.x - Math.sin(camRig.yaw) * 22, camRig.y - 0.62 + sf * 0.22, camRig.z - Math.cos(camRig.yaw) * 22);
    camera.up.set(0, 1, 0);
    camera.lookAt(_look);
    const fovT = (mode === 'hood' ? 66 : 72) + sf * 9;
    camRig.fov += (fovT - camRig.fov) * Math.min(1, dt * 6);
    camRig.ly = _look.y;
    if (Math.abs(camera.fov - camRig.fov) > 0.03) {
      camera.fov = camRig.fov;
      camera.updateProjectionMatrix();
    }
    applyCameraShake();
    camRig.ready = true;
    return;
  }

  // Chase / far rigs follow the nose blended toward the velocity direction.
  let velYaw = cp.yaw;
  if (speed > 3.5 && cp.telemetry.vLong > -0.5) velYaw = Math.atan2(-cp.vx, -cp.vz);
  let target = cp.yaw + wrapAngle(velYaw - cp.yaw) * 0.55;
  if (cp.telemetry.reversing) target = cp.yaw;
  const far = mode === 'far';
  const cfg = far
    ? { dist: 11.6, height: 4.15, ahead: 5.0, lookY: 1.1, fov: 60, yawRate: 3.4, posRate: 6.2 }
    : { dist: 7.7, height: 2.72, ahead: 4.4, lookY: 1.0, fov: 57, yawRate: 4.7, posRate: 8.6 };
  const dist = cfg.dist + sf * 1.5;
  const height = cfg.height + sf * 0.32;
  if (!camRig.ready) {
    camRig.yaw = target;
    camRig.x = cp.x + Math.sin(target) * dist;
    camRig.z = cp.z + Math.cos(target) * dist;
    camRig.y = baseY + height;
    camRig.lx = cp.x - Math.sin(target) * cfg.ahead;
    camRig.lz = cp.z - Math.cos(target) * cfg.ahead;
    camRig.ly = baseY + cfg.lookY;
    camRig.fov = cfg.fov;
  }
  camRig.yaw += wrapAngle(target - camRig.yaw) * Math.min(1, dt * cfg.yawRate);
  const tx = cp.x + Math.sin(camRig.yaw) * dist;
  const tz = cp.z + Math.cos(camRig.yaw) * dist;
  const ty = baseY + height;
  const k = 1 - Math.exp(-dt * cfg.posRate);
  camRig.x += (tx - camRig.x) * k;
  camRig.y += (ty - camRig.y) * k;
  camRig.z += (tz - camRig.z) * k;
  const ahead = cfg.ahead + sf * 2.0;
  const lx = cp.x - Math.sin(camRig.yaw) * ahead;
  const lz = cp.z - Math.cos(camRig.yaw) * ahead;
  const ly = baseY + cfg.lookY;
  const lk = 1 - Math.exp(-dt * 10);
  camRig.lx += (lx - camRig.lx) * lk;
  camRig.ly += (ly - camRig.ly) * lk;
  camRig.lz += (lz - camRig.lz) * lk;
  camera.position.set(camRig.x, camRig.y, camRig.z);
  _look.set(camRig.lx, camRig.ly, camRig.lz);
  camera.lookAt(_look);
  const fovT = cfg.fov + sf * 13;
  camRig.fov += (fovT - camRig.fov) * Math.min(1, dt * 4);
  if (Math.abs(camera.fov - camRig.fov) > 0.03) {
    camera.fov = camRig.fov;
    camera.updateProjectionMatrix();
  }
  applyCameraShake();
  camRig.ready = true;
}

function syncRaceCars(dt) {
  if (!session) return;
  const tr = session.track;
  for (const rc of raceCars) {
    const e = rc.entry;
    const p = e.physics;
    const tp = p.telemetry;
    const idx = tr.wrapIndex(e.index);
    const targetY = tr.y[idx] ?? rc.y;
    rc.y += (targetY - rc.y) * Math.min(1, dt * 16);
    e._visY = rc.y;
    rc.model.group.position.set(p.x, rc.y, p.z);
    rc.model.group.rotation.y = p.yaw;
    rc.model.update(dt, {
      speed: tp.speed,
      steerAngle: tp.steerAngle,
      drs: tp.drsActive,
      brake: tp.brake,
      reversing: tp.reversing,
    });
  }
}

function updateRaceVfx(dt) {
  if (!raceVfx || !session) return;
  const e = session.player;
  const p = e.physics;
  const t = p.telemetry;
  const g = settings.graphics;
  const y = e._visY ?? session.track.y[session.track.wrapIndex(e.index)] ?? 0;
  raceVfx.update(
    dt,
    {
      x: p.x,
      y,
      z: p.z,
      yaw: p.yaw,
      vx: p.vx,
      vz: p.vz,
      speed: t.speed,
      slipDeg: t.slipDeg,
      lockup: t.lockup ? 1 : 0,
      wheelspin: t.wheelspin ? 1 : 0,
      throttle: t.throttle,
      boostActive: t.boostActive,
      boost: p.ers,
      offTrack: e.offTrack,
      onKerb: e.onKerb,
      surface: e.surface,
      lateral: e.lateral,
      braking: t.brake,
      wallScrape: scrape,
      wallSide: scrapeSide,
      cameraShake: g.cameraShake,
      speedFx: g.speedFx,
    },
    camera,
  );
}

function updateRaceAudio(dt) {
  if (!session) return;
  const e = session.player;
  const t = e.physics.telemetry;
  audio.update(
    dt,
    {
      rpm: t.rpm,
      throttle: t.throttle,
      speed: t.speed,
      gear: t.reversing ? 0 : t.gear,
      boostActive: t.boostActive,
      slipDeg: t.slipDeg,
      lockup: t.lockup ? 1 : 0,
      wheelspin: t.wheelspin ? 1 : 0,
      onKerb: e.onKerb,
      offTrack: e.offTrack,
      brake: t.brake,
      reversing: t.reversing,
    },
    true,
  );
}

// ------------------------------------------------------------------ minimap --
let mmCanvas = null;
let mmCtx = null;
const turnCanvas = document.getElementById('turn-icon');
const turnCtx = turnCanvas ? turnCanvas.getContext('2d') : null;

function updateMinimap(turn) {
  if (!mmCanvas) {
    mmCanvas = document.getElementById('minimap');
    mmCtx = mmCanvas ? mmCanvas.getContext('2d') : null;
  }
  if (!mmCanvas || !mmCtx) return;
  const e = session.player;
  const p = e.physics;
  const rect = mmCanvas.getBoundingClientRect();
  if (rect.width < 8) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cw = Math.round(rect.width * dpr);
  const ch = Math.round(rect.width * 0.86 * dpr);
  if (mmCanvas.width !== cw || mmCanvas.height !== ch) {
    mmCanvas.width = cw;
    mmCanvas.height = ch;
  }
  mmCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawRadar(mmCtx, rect.width, {
    track: session.track,
    px: p.x,
    pz: p.z,
    yaw: p.yaw,
    index: e.index,
    speed: p.telemetry.speed,
    entries: session.entries,
    turn,
    dpr,
  });
}

function buildTower() {
  const tower = [];
  const solo = session.mode !== 'gp';
  const timer = session.timer;
  if (solo) {
    const laps = timer.laps || [];
    const recent = laps.slice(-5);
    const base = laps.length - recent.length;
    for (let i = 0; i < recent.length; i++) {
      const lt = recent[i];
      tower.push({
        place: base + i + 1,
        code: `LAP ${base + i + 1}`,
        color: lt === timer.bestLap ? '#ffd166' : '#3a465c',
        gapText: formatLap(lt),
        isPlayer: false,
        finished: false,
      });
    }
    return tower;
  }
  const order = [...session.entries].sort((a, b) => a.place - b.place);
  const leader = order[0];
  for (const en of order) {
    let gapText;
    if (en.place === 1) {
      gapText = en.finished ? 'WINNER' : 'LEADER';
    } else if (en.finished) {
      const lt = leader.finishTime ?? en.finishTime ?? 0;
      gapText = `+${Math.max(0, en.finishTime - lt).toFixed(1)}`;
    } else {
      const dProg = Math.max(0, leader.progress - en.progress);
      const vRef = Math.max(18, en.physics.telemetry.speed, 24);
      gapText = `+${(dProg / vRef).toFixed(1)}`;
    }
    tower.push({
      place: en.place,
      code: en.driver.code,
      color: en.car.colors.primary,
      isPlayer: en.isPlayer,
      gapText,
      finished: en.finished,
    });
  }
  return tower;
}

function updateHud() {
  const e = session.player;
  const p = e.physics;
  const t = p.telemetry;
  const timer = session.timer;
  const total = session.totalLaps;
  const solo = session.mode !== 'gp';
  const track = session.track;
  const turn = track.upcomingTurn(e.index, t.speed);
  const ind = upcomingIndicator(turn);
  updateMinimap(turn);

  const finished = session.phase === 'finished';
  const lapsDone = finished ? e.lapsDone : timer.lapsDone;
  const lap = total === Infinity ? lapsDone + 1 : Math.min(total, lapsDone + 1);
  const curLap = finished ? e.lastLap ?? 0 : timer.curLapTime;
  const idle = p.idleRpm || 3800;
  const maxRpm = p.maxRpm || 15000;
  const rpmPct = clamp((t.rpm - idle) / (maxRpm - idle), 0, 1) * 100;

  ui.updateHud({
    mode: session.mode,
    solo,
    position: e.place,
    gridSize: session.entries.length,
    lap,
    totalLaps: total,
    lapsDone,
    time: timer.time,
    curLap,
    bestLap: timer.bestLap ?? e.bestLap,
    lastLap: timer.lastLap,
    speedKmh: t.speed * 3.6,
    gear: t.reversing ? -1 : t.gear,
    rpmPct,
    ersPct: p.ers,
    drsAvailable: e.drsAvailable,
    drsActive: t.drsActive,
    boostActive: t.boostActive,
    surface: e.surface,
    onKerb: e.onKerb,
    offTrack: e.offTrack,
    wrongWay: e.wrongWay,
    tower: buildTower(),
    turn: ind,
    steer: controls.steer,
  });
}

// ============================================================== UI + FLOW ===
let ui = null;
let touchLayer = null;
const controls = new Controls();
let loadingDone = false;

function persistProfile() {
  profile.firstRun = false;
  saveProfile(profile);
}

function toggleMute() {
  settings.audio.muted = !settings.audio.muted;
  saveSettings(settings);
  ui.setMuted(settings.audio.muted);
  audio.applySettings(settings.audio);
  ui.sound(settings.audio.muted ? 'back' : 'toggle', 0.7);
  if (state === 'race') ui.showToast(settings.audio.muted ? 'Sound off' : 'Sound on', 1100);
}

function cycleCamera(announce = true) {
  const i = CAMERA_MODES.indexOf(cameraMode);
  cameraMode = CAMERA_MODES[(i + 1) % CAMERA_MODES.length];
  settings.gameplay.camera = cameraMode;
  saveSettings(settings);
  camRig.ready = false;
  if (announce && ui) ui.showToast(CAMERA_LABELS[cameraMode], 1100);
  audio.play('toggle', 0.6);
}

function rebuildWorldForQuality() {
  if (!session) return;
  const track = session.track;
  if (world) {
    raceScene.remove(world.group);
    world.dispose();
    world = null;
  }
  world = new TrackWorld(track, { quality: currentQuality(), weather: session.weather });
  raceScene.add(world.group);
  const look = world.look;
  raceScene.fog = new THREE.Fog(look.fogColor, look.fogNear, look.fogFar);
  renderer.toneMappingExposure = look.exposure;
  world.setStartLights(session.lights || 0);
  world.setRacingLine(!!settings.gameplay.racingLine);
  world.update(1 / 60, camera.position);
  if (raceVfx) raceVfx.setQuality(particleAmount());
}

/** Apply a settings object coming from the UI (change, reset or close). */
function applySettingsFromUi(next, info = {}) {
  const prevQuality = quality;
  settings = next;
  if (ui) ui.settings = settings;
  saveSettings(settings);
  controls.setWheelMode(settings.controls?.steering === 'wheel');
  if (info.tab === 'controls' && info.key === 'steering') {
    controls.steer = 0;
  }
  audio.applySettings(settings.audio);
  quality = currentQuality();
  if (raceVfx) raceVfx.setQuality(particleAmount());
  if (info.tab === 'gameplay' && info.key === 'camera') {
    cameraMode = CAMERA_MODES.includes(settings.gameplay.camera) ? settings.gameplay.camera : 'chase';
    camRig.ready = false;
  } else if (info.reset || (info.tab === 'gameplay' && info.key === 'camera')) {
    cameraMode = CAMERA_MODES.includes(settings.gameplay.camera) ? settings.gameplay.camera : 'chase';
  }
  if (quality !== prevQuality) {
    resize();
    if (session && (state === 'race' || state === 'paused')) rebuildWorldForQuality();
  }
  if (world) world.setRacingLine(!!settings.gameplay.racingLine);
  if (ui) {
    ui.applyHudSettings();
    ui.applyLayout(settings.layout);
  }
}

/** Persist race results into the profile and show the results overlay. */
function showResults(res, ctx) {
  state = 'results';
  ui.setState('results');
  controls.setEnabled(false);
  audio.setActive(false);
  audio.setPaused(false);
  ui.openResults(res, ctx);
}

function handleRaceEvents(evs) {
  for (const ev of evs) {
    switch (ev.type) {
      case 'light': {
        const n = ev.count || 0;
        ui.setHudLights(n, n > 0);
        if (world) world.setStartLights(n);
        if (n > 0) audio.play('countdown', 0.65, 0.92 + n * 0.025);
        break;
      }
      case 'go': {
        ui.setHudLights(0, false);
        if (world) world.setStartLights(0);
        ui.showBigCount('GO!', 'go');
        audio.play('go', 0.95);
        audio.resetTelemetry();
        if (raceVfx) raceVfx.addShake(0.08);
        break;
      }
      case 'bump': {
        const k = clamp(ev.impact / 14, 0.2, 0.8);
        audio.play('crashSoft', 0.35 + k * 0.5, 0.95 + Math.random() * 0.12);
        if (raceVfx) raceVfx.addShake(clamp(ev.impact * 0.05, 0.08, 0.7));
        ui.flashImpact();
        break;
      }
      case 'wall': {
        const impact = ev.impact || 0;
        if (impact > 1.0) {
          audio.crash(impact);
          if (raceVfx) raceVfx.addShake(clamp(impact * 0.055, 0.1, 0.95));
          ui.flashImpact();
          if (impact < 8) {
            scrape = clamp(0.35 + impact * 0.07, 0.35, 1);
            scrapeSide = ev.side || Math.sign(session.player.lateral) || 1;
            audio.play('scrape', 0.4, 0.9 + Math.random() * 0.2);
          }
        }
        break;
      }
      case 'lap': {
        if (!session) break;
        const cid = session.circuit.id;
        if (ev.lapTime != null) {
          const prev = profile.bestLaps[cid];
          if (prev == null || ev.lapTime < prev) profile.bestLaps[cid] = ev.lapTime;
        }
        if (session.mode === 'cruise') {
          profile.bestCruise[cid] = Math.max(Number(profile.bestCruise[cid] || 0), ev.lapNumber);
        }
        saveProfile(profile);
        if (ev.final) break;
        const total = session.totalLaps;
        if (total !== Infinity && ev.lapNumber === total - 1) {
          ui.showBanner('FINAL LAP', formatLap(ev.lapTime), ev.isBest ? 'Personal best lap' : 'One lap to go', 'gold', 2200);
          audio.play('finalLap', 0.85);
        } else if (ev.isBest && ev.lapNumber > 1) {
          ui.showBanner('PERSONAL BEST', formatLap(ev.lapTime), `Lap ${ev.lapNumber}`, 'teal', 1900);
          audio.play('bestLap', 0.85);
        } else {
          ui.showBanner(`LAP ${ev.lapNumber} COMPLETE`, formatLap(ev.lapTime), '', ev.isBest ? 'teal' : '', 1800);
          audio.play(ev.isBest ? 'bestLap' : 'lap', 0.8);
        }
        break;
      }
      case 'place': {
        if (ev.place < ev.previous) {
          ui.showToast(`Position gained — P${ev.place}`, 1400);
          audio.play('toggle', 0.6, 1.08);
        } else if (ev.place > ev.previous) {
          ui.showToast(`Dropped to P${ev.place}`, 1300);
        }
        break;
      }
      case 'wrongway': {
        if (ev.on) audio.play('wrongWay', 0.75);
        break;
      }
      case 'finish': {
        if (!ev.results) break;
        const res = ev.results;
        const cid = res.circuitId;
        const prevBest = racePrevBest;
        const newBest = res.bestLap != null && (prevBest == null || res.bestLap < prevBest - 1e-9);
        if (newBest) profile.bestLaps[cid] = res.bestLap;
        if (res.mode === 'timeattack') {
          profile.timeAttacks = Number(profile.timeAttacks || 0) + 1;
          if (res.medal === 'gold') profile.golds = Number(profile.golds || 0) + 1;
        } else if (res.mode === 'gp') {
          profile.gpRaces = Number(profile.gpRaces || 0) + 1;
          if (res.position === 1) profile.gpWins = Number(profile.gpWins || 0) + 1;
        }
        saveProfile(profile);
        pendingResults = res;
        resultsCtx = { newBest, prevBest };
        finishTimer = 2.0;
        // Freeze the player's throttle/steer input while coasting to the line.
        controls.setEnabled(false);
        if (res.mode === 'gp') {
          ui.showBanner(
            'CHEQUERED FLAG',
            res.position === 1 ? 'Grand Prix victory!' : `Finished P${res.position}`,
            formatLap(res.bestLap),
            res.position === 1 ? 'gold' : '',
            1900,
          );
        } else {
          const medalTxt = res.medal ? `${res.medal[0].toUpperCase() + res.medal.slice(1)} medal` : 'Session complete';
          ui.showBanner('CHEQUERED FLAG', medalTxt, formatLap(res.bestLap), res.medal === 'gold' ? 'gold' : res.medal ? 'teal' : '', 1900);
          if (res.medal) audio.play('medal', 0.85);
        }
        audio.play('finish', 0.9);
        break;
      }
      case 'drs':
      case 'boost':
        break;
      default:
        break;
    }
  }
}

// --------------------------------------------------------------- race lifecycle
let racePrevBest = null;
let renderW = 0;
let renderH = 0;

function clearRaceOverlays() {
  ui.hidePause();
  ui.hideResults();
  ui.closeOverlay('overlay-settings');
  ui.closeOverlay('overlay-layout');
}

function startRace(mode = 'gp') {
  if (!loadingDone) return;
  const entry = circuitById(profile.circuitId) || null;
  if (!entry) {
    ui.showToast('Pick a circuit first');
    ui.showScreen('circuits');
    return;
  }
  const modeId = MODE_META[mode] ? mode : 'gp';
  clearRaceOverlays();
  disposeRace();
  unlockAudio();
  audio.applySettings(settings.audio);

  // Build the whole race before switching the UI into race state. If anything
  // throws (missing circuit, WebGL resource failure, DOM mismatch) we land on
  // the visible error screen instead of a half-started garage + dead HUD.
  try {
    const track = getTrack(entry);
    if (!track) throw new Error(`Unknown circuit: ${entry.id}`);
    lastResults = null;
    finishTimer = 0;
    pendingResults = null;
    resultsCtx = null;
    scrape = 0;
    scrapeSide = 1;
    racePrevBest = profile.bestLaps[entry.id] ?? null;
    cameraMode = CAMERA_MODES.includes(settings.gameplay.camera) ? settings.gameplay.camera : 'chase';

    quality = currentQuality();
    session = new RaceSession({
      mode: modeId,
      circuit: entry,
      playerCar: carById(profile.carId),
      settings,
      seed: 1 + Math.floor(Math.random() * 100000),
    });
    session.timer.resync(session.player.index);
    world = new TrackWorld(track, { quality, weather: session.weather });
    raceScene.add(world.group);
    const look = world.look;
    raceScene.fog = new THREE.Fog(look.fogColor, look.fogNear, look.fogFar);
    raceScene.background = new THREE.Color(look.fogColor);
    renderer.toneMappingExposure = look.exposure;
    world.setRacingLine(!!settings.gameplay.racingLine);

    raceVfx = new VFX(raceScene, { particles: particleAmount() });
    raceVfx.attachCamera(camera);
    resize();
    raceVfx.setQuality(particleAmount());
    raceVfx.setViewportHeight(canvas.height);
    raceVfx.setWeather(session.weather);
    audio.setWeather(session.weather);

    raceCars = session.entries.map((e) => makeRaceCar(e, track));
    raceStarting = true;
    accumulator = 0;
    controls.steer = 0;
    controls.setWheelMode(settings.controls?.steering === 'wheel');
    controls.attach(touchLayer);
    controls.setEnabled(true);
    ui.prepareRace(session);
    ui.setHudLights(0, false);

    state = 'race';
    ui.setState('race');

    audio.setActive(true);
    audio.setPaused(false);
    audio.resetTelemetry();
    audio.setMusic(musicForCircuit(entry));
    camRig.ready = false;
    snapRaceCamera();
    updateHud();
    lastFrame = performance.now();
    lastRenderAt = 0;
    perfAccum = 0;
    perfFrames = 0;
    perfWindows = 0;
    perfGoodWindows = 0;
    perfAccum = 0;
    renderer.toneMappingExposure = look.exposure;
  } catch (err) {
    console.error('Apex GP failed to start the race:', err);
    disposeRace();
    raceStarting = false;
    state = 'error';
    ui.setState('error');
    controls.setEnabled(false);
    audio.setActive(false);
    audio.setPaused(false);
    const msg = document.getElementById('error-text');
    if (msg) {
      msg.textContent = `Apex GP could not start the race (${err && err.message ? err.message : 'unknown error'}). Please reopen the app and try again.`;
    }
  }
}

function pauseRace() {
  if (state !== 'race' || !session) return;
  state = 'paused';
  ui.setState('paused');
  controls.setEnabled(false);
  audio.setPaused(true);
  ui.openPause({
    circuitLabel: `${session.circuit.flag} ${session.circuit.name}`,
    modeLabel: MODE_META[session.mode].label,
  });
}

function resumeRace() {
  if (state !== 'paused' || !session) return;
  if (ui.isOverlayOpen('overlay-settings') || ui.isOverlayOpen('overlay-layout')) return;
  ui.hidePause();
  state = 'race';
  ui.setState('race');
  controls.setEnabled(true);
  audio.setPaused(false);
  accumulator = 0;
  lastFrame = performance.now();
  lastRenderAt = 0;
  perfAccum = 0;
  perfFrames = 0;
  perfGoodWindows = 0;
}

function restartRace() {
  if (!session) return;
  const mode = session.mode;
  const entry = session.circuit;
  profile.circuitId = entry.id;
  saveProfile(profile);
  disposeRace();
  startRace(mode);
}

function quitToMenu(screen = 'home') {
  disposeRace();
  state = 'menu';
  ui.setState('menu');
  clearRaceOverlays();
  controls.setEnabled(false);
  audio.setActive(false);
  audio.setPaused(false);
  audio.setMusic('paddock');
  renderer.toneMappingExposure = 1.08;
  ui.refreshProfile();
  ui.showScreen(screen);
  loadShowroomCar(profile.carId);
  showroom.pop = 0.5;
  menuCam.ready = false;
  lastFrame = performance.now();
  lastRenderAt = 0;
  adaptScale = Math.min(1, Math.max(adaptScale, 0.85));
}

function recoverPlayer() {
  if (state !== 'race' || !session || session.phase === 'finished') return;
  session.resetPlayer();
  scrape = 0;
  camRig.ready = false;
  if (raceVfx) raceVfx.clear();
  ui.showToast('Car recovered', 1200);
  audio.play('recover', 0.8);
}

// ------------------------------------------------------------------ game loop
function handleControlsFrames(dt) {
  const input = controls.read(dt);
  if (state !== 'race' || !session) return;
  if (session.phase === 'finished') return;
  accumulator += dt;
  let steps = 0;
  while (accumulator >= FIXED_DT && steps < 4) {
    const evs = session.update(FIXED_DT, input);
    if (evs.length) handleRaceEvents(evs);
    accumulator -= FIXED_DT;
    steps += 1;
    if (session.phase === 'finished') break;
  }
  if (steps === 4) accumulator = 0;
}

function updateRaceFrame(dt) {
  if (!session) return;
  // Post-finish coasting so the car rolls to a stop before the results panel.
  if (state === 'results') {
    const p = session.player.physics;
    p.step({ throttle: 0, brake: 0.6, steer: 0, boost: 0, drs: 0 }, dt);
    const loc = session.track.locate(p.x, p.z, session.player.index, 6, 20);
    session.player.index = loc.index;
    session.player.lateral = loc.lateral;
    session.player.s = loc.s;
  }
  syncRaceCars(dt);
  camRig.ready = true;
  updateRaceCamera(dt);
  const ct = session.track;
  world?.update(dt, camera.position);
  if (state === 'race' || state === 'results') updateRaceVfx(dt);

  if (state === 'race' || state === 'results') {
    updateRaceAudio(dt);
    updateHud();
  }
  scrape = Math.max(0, scrape - dt * 1.8);
}

function handleAdaptiveQuality(dt) {
  if (state !== 'race') return;
  perfAccum += dt;
  perfFrames += 1;
  if (perfAccum < 2.5) return;
  const avg = perfFrames / perfAccum;
  perfAccum = 0;
  perfFrames = 0;
  perfWindows += 1;
  if (avg < 47) {
    perfGoodWindows = 0;
    // Quick drop: high refresh phones that miss the 60 fps target are told
    // to cut resolution immediately so the GPU can downclock sooner.
    if (adaptScale > MIN_RENDER_SCALE) {
      const step = avg < 38 ? 0.16 : 0.1;
      adaptScale = Math.max(MIN_RENDER_SCALE, adaptScale - step);
      resize();
    }
  } else if (avg > 58) {
    perfGoodWindows += 1;
    // Slow, cautious recovery: one step up only after ~10 s of headroom.
    if (adaptScale < MAX_RENDER_SCALE && perfGoodWindows >= 4) {
      perfGoodWindows = 0;
      adaptScale = Math.min(MAX_RENDER_SCALE, adaptScale + 0.05);
      resize();
    }
  } else {
    perfGoodWindows = 0;
  }
}

function frame(now) {
  requestAnimationFrame(frame);
  // Nothing to draw while paused, on the results screen, hidden or failed.
  // Skipping the WebGL submit entirely lets the GPU idle and the phone cool.
  if (document.hidden || state === 'loading' || state === 'error' || state === 'paused' || state === 'results') {
    lastRenderAt = now;
    lastFrame = now;
    return;
  }
  if (state !== 'menu' && state !== 'race') {
    lastRenderAt = now;
    lastFrame = now;
    return;
  }
  if (state === 'menu' && ui && (ui.isOverlayOpen('overlay-settings') || ui.isOverlayOpen('overlay-layout'))) {
    lastRenderAt = now;
    lastFrame = now;
    return;
  }
  const minInterval = 1000 / (state === 'menu' ? MENU_FPS : RACE_FPS);
  // Small tolerance keeps a locked 60 Hz / 120 Hz vsync from skipping every
  // other frame when the display refreshes slightly off the cap.
  if (lastRenderAt && now - lastRenderAt < minInterval - 1.5) return;

  const rawDt = Math.max(0, (now - lastFrame) / 1000);
  lastFrame = now;
  lastRenderAt = now;
  const dt = Math.min(rawDt, MAX_FRAME_DT);
  elapsedTime += dt;

  // FPS meter (rendered frames, HUD + adaptive quality).
  fpsFrames += 1;
  fpsAccum += rawDt;
  if (fpsAccum >= 0.5) {
    fpsValue = fpsFrames / fpsAccum;
    fpsFrames = 0;
    fpsAccum = 0;
    if (ui) ui.setFps(fpsValue, !!settings.graphics.showFps);
  }

  if (state === 'menu') {
    updateShowroom(dt);
    updateMenuCamera(dt);
    menuScene.updateMatrixWorld();
    renderer.render(menuScene, camera);
    return;
  }

  // state === 'race'
  handleControlsFrames(dt);
  handleAdaptiveQuality(dt);
  if (finishTimer > 0) {
    finishTimer -= dt;
    if (finishTimer <= 0 && pendingResults && state === 'race') {
      const res = pendingResults;
      const ctx = resultsCtx || { newBest: false, prevBest: null };
      pendingResults = null;
      showResults(res, ctx);
      return;
    }
  }
  if (session) {
    updateRaceFrame(dt);
    renderer.render(raceScene, camera);
  } else {
    renderer.render(menuScene, camera);
  }
}

// ----------------------------------------------- renderer sizing / adaptation
function resize() {
  const w = Math.max(1, window.innerWidth);
  const h = Math.max(1, window.innerHeight);
  renderW = w;
  renderH = h;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  const q = quality;
  // Conservative pixel budgets tuned for sustained 60 fps racing without the
  // S25 having to throttle: high ~1.9 MP, medium ~1.15 MP, low ~0.6 MP.
  const base = Math.min(window.devicePixelRatio || 1, q === 'high' ? 1.75 : q === 'medium' ? 1.35 : 1.0);
  const maxPix = q === 'high' ? 1.9e6 : q === 'medium' ? 1.15e6 : 0.62e6;
  let dpr = base * adaptScale;
  const pix = w * h * dpr * dpr;
  if (pix > maxPix) dpr *= Math.sqrt(maxPix / pix);
  dpr = Math.max(0.45, dpr);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h, false);
  if (raceVfx) raceVfx.setViewportHeight(canvas.height);
}
window.addEventListener('resize', () => {
  resize();
});
window.visualViewport?.addEventListener('resize', () => {
  resize();
});
window.addEventListener('orientationchange', () => {
  setTimeout(resize, 300);
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    if (state === 'race') pauseRace();
    audio.setPaused(true);
  } else {
    lastFrame = performance.now();
    lastRenderAt = 0;
    fpsAccum = 0;
    fpsFrames = 0;
    audio.setPaused(state === 'paused');
  }
});
window.addEventListener('focus', () => {
  lastFrame = performance.now();
  lastRenderAt = 0;
});
window.addEventListener('pagehide', () => {
  saveSettings(settings);
  saveProfile(profile);
});
document.addEventListener('contextmenu', (e) => {
  if (state !== 'menu') e.preventDefault();
});

// ------------------------------------------------------------- UI handlers ---
function togglePauseKey() {
  if (ui.isOverlayOpen('overlay-layout')) {
    ui.closeLayoutEditor();
    return;
  }
  if (ui.isOverlayOpen('overlay-settings')) {
    ui.closeSettings();
    return;
  }
  if (state === 'race') pauseRace();
  else if (state === 'paused') resumeRace();
}

function createUi() {
  ui = new UI({
    settings,
    profile,
    handlers: {
      uiSound: (name, vol) => {
        audio.play(name === 'open' ? 'open' : name, vol ?? 0.8);
      },
      onStart: (mode) => {
        unlockAudio();
        startRace(mode);
      },
      onToggleMute: () => toggleMute(),
      onPause: () => pauseRace(),
      onRecover: () => recoverPlayer(),
      onCamera: () => cycleCamera(),
      onScreenChange: (name) => {
        if (ui && ui.isOverlayOpen('overlay-settings')) return;
        if (name === 'garage') loadShowroomCar(profile.carId);
      },
      onCarSelect: (car, dir) => {
        persistProfile();
        loadShowroomCar(car.id, dir);
        ui.refreshHome();
      },
      onCircuitSelect: (entry) => {
        persistProfile();
        audio.setMusic(musicForCircuit(entry));
      },
      onSettingsReset: (next) => {
        applySettingsFromUi(next, { reset: true });
      },
      onSettingsClose: () => {
        saveSettings(settings);
        if (state === 'paused' && !ui.isPaused()) resumeRace();
      },
      onSettingsChange: (tab, key, value) => {
        applySettingsFromUi(settings, { tab, key, value });
      },
      onLayoutChange: (layout) => {
        settings.layout = layout;
        saveSettings(settings);
        if (ui) ui.applyLayout(settings.layout);
      },
      onLayoutEditorClosed: () => {
        if (ui) ui.applyLayout(settings.layout);
      },
      onResume: () => resumeRace(),
      onRestart: () => restartRace(),
      onQuit: () => quitToMenu('home'),
      onResultsAgain: () => restartRace(),
      onResultsGarage: () => quitToMenu('garage'),
      onResultsHome: () => quitToMenu('home'),
      onResultsShown: () => {},
    },
  });
  controls.attach(touchLayer);
  controls.setWheelMode(settings.controls?.steering === 'wheel');
  controls.on('press', () => unlockAudio());
  controls.on('pause', () => togglePauseKey());
  controls.on('recover', () => {
    if (state === 'race') recoverPlayer();
  });
  controls.on('camera', () => {
    if (state === 'race' || state === 'paused') cycleCamera();
  });
  controls.on('mute', () => toggleMute());
  controls.on('confirm', () => {
    if (state !== 'menu') return;
    if (ui.isOverlayOpen('overlay-settings')) return;
    if (ui.isOverlayOpen('overlay-layout')) return;
    ui.sound('open', 0.8);
    startRace(ui.mode);
  });
}

function showFatalError(err, message = '') {
  console.error(err);
  const app = document.getElementById('app');
  if (app) app.dataset.state = 'error';
  const msg = document.getElementById('error-text');
  if (msg) {
    msg.textContent =
      message ||
      `Apex GP could not start its 3D renderer on this device (${err && err.message ? err.message : 'unknown error'}). Please make sure hardware acceleration is enabled and relaunch.`;
  }
}

// ------------------------------------------------------------------- boot ----
async function boot() {
  touchLayer = document.getElementById('touch-layer');
  ui = null;
  // UI needs the DOM ready; scripts load at the end of <body> via Vite.
  createUi();
  ui.setState('loading');
  ui.setLoading(6, 'Warming up the pit lane…');
  await paint();
  try {
    renderer.toneMappingExposure = 1.08;
    initShowroom();
    loadShowroomCar(profile.carId);
    showroom.spin = 0.45;
    resize();
    updateMenuCamera(0, true);
    renderer.render(menuScene, camera);
    ui.setLoading(40, 'Mounting slicks…');
    await paint();
    ui.setLoading(72, 'Unveiling the garage…');
    await paint();
    // Let the browser settle layout/fonts before the menu appears.
    await paint();
    ui.setLoading(100, 'Lights out!');
    await paint();
  } catch (err) {
    showFatalError(err);
    return;
  }
  loadingDone = true;
  state = 'menu';
  ui.setState('menu');
  ui.refreshProfile();
  ui.showScreen('home');
  audio.setMusic('paddock');
  lastFrame = performance.now();
  lastRenderAt = 0;
  fpsAccum = 0;
  fpsFrames = 0;
  requestAnimationFrame(frame);
}

// Expose a tiny debug handle for manual testing from devtools.
window.__apex = {
  get state() {
    return state;
  },
  get session() {
    return session;
  },
  get settings() {
    return settings;
  },
  get profile() {
    return profile;
  },
};

boot().catch((err) => showFatalError(err));

