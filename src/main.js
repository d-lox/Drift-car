// Drift Car - endless 3D drift game.
// Wires the physics, procedural city, car visuals, VFX, audio, controls and HUD
// into a single fixed-timestep game loop.

import * as THREE from 'three';
import './style.css';
import { Capacitor } from '@capacitor/core';
import { StatusBar, Style } from '@capacitor/status-bar';
import { VehiclePhysics } from './physics.js';
import { World, ROAD } from './world.js';
import { CarModel } from './car.js';
import { VFX } from './vfx.js';
import { AudioManager } from './audio.js';
import { Controls } from './controls.js';
import { HUD } from './hud.js';
import { resolveCorridor } from './collision.js';
import { DriftScorer, BANK_STEP } from './scoring.js';

const FIXED_DT = 1 / 120;
const MAX_FRAME_DT = 1 / 20;
const BEST_KEY = 'driftcar.best.v1';
const START_S = 36;

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a, b, t) => a + (b - a) * t;
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const fmt = new Intl.NumberFormat('en-US');

const isTouch =
  (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) ||
  ('ontouchstart' in window && navigator.maxTouchPoints > 0);
document.body.classList.toggle('touch-device', !!isTouch);

const hud = new HUD();
hud.setState('menu');

function loadBest() {
  try {
    const v = Number(localStorage.getItem(BEST_KEY));
    return Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
  } catch {
    return 0;
  }
}

function saveBest(value) {
  try {
    localStorage.setItem(BEST_KEY, String(Math.round(value)));
  } catch {
    /* storage unavailable (private mode) - keep in memory */
  }
}

// ------------------------------------------------------------ native shell ---
async function configureNative() {
  if (!Capacitor.isNativePlatform()) return;
  try {
    await StatusBar.setStyle({ style: Style.Dark });
    await StatusBar.setOverlaysWebView({ overlay: true });
    await StatusBar.hide();
  } catch {
    /* status bar plugin is optional */
  }
}
configureNative();

// -------------------------------------------------------------- renderer ----
const canvas = document.getElementById('game');
let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: (window.devicePixelRatio || 1) < 1.6,
    powerPreference: 'high-performance',
    alpha: false,
  });
} catch (err) {
  console.error('WebGL unavailable', err);
  hud.setState('error');
  throw err;
}
let pixelCap = Math.min(window.devicePixelRatio || 1, 2);
renderer.setPixelRatio(pixelCap);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xcfe6ee, 95, 430);

const camera = new THREE.PerspectiveCamera(62, 1, 0.1, 1600);

// -------------------------------------------------------------------- sky ---
const SUN_DIR = new THREE.Vector3(0.5, 0.44, 0.74).normalize();
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(760, 32, 16),
  new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      topColor: { value: new THREE.Color('#2c79c4') },
      horizonColor: { value: new THREE.Color('#d7ecf2') },
      sunColor: { value: new THREE.Color('#ffd9a0') },
      sunDir: { value: SUN_DIR.clone() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 sunColor;
      uniform vec3 sunDir;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.52));
        float s = max(dot(d, normalize(sunDir)), 0.0);
        col += sunColor * (pow(s, 320.0) * 1.4 + pow(s, 14.0) * 0.24 + pow(s, 3.0) * 0.06);
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  }),
);
sky.frustumCulled = false;
sky.renderOrder = -5;
scene.add(sky);

// ---------------------------------------------------------------- lights ----
const hemi = new THREE.HemisphereLight(0xdcefff, 0x8f8470, 1.35);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xfff0d6, 2.7);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.left = -62;
sun.shadow.camera.right = 62;
sun.shadow.camera.top = 62;
sun.shadow.camera.bottom = -62;
sun.shadow.camera.near = 10;
sun.shadow.camera.far = 200;
sun.shadow.bias = -0.0006;
sun.shadow.normalBias = 0.04;
scene.add(sun);
scene.add(sun.target);

// ------------------------------------------------------------- game state ---
const physics = new VehiclePhysics();
let world = null;
let carModel = null;
let vfx = null;

const nav = {
  hint: 0,
  near: null,
  s: 0,
  startS: 0,
  lateral: 0,
  scraping: false,
  scrapeSide: 1,
};
let crashCooldown = 0;
const events = [];

const scoring = new DriftScorer(loadBest(), BANK_STEP);

let state = 'menu';
let accumulator = 0;
let elapsed = 0;

const cam = {
  x: 0,
  y: 3.5,
  z: 0,
  yaw: 0,
  lookX: 0,
  lookY: 1.05,
  lookZ: 0,
  fov: 62,
  ready: false,
};
const menuCam = { x: 0, y: 2.2, z: 0, ready: false };
const lookTarget = new THREE.Vector3();

const audio = new AudioManager();
audio.load();

// ------------------------------------------------------------------ input ---
let controls;
controls = new Controls({
  onPause: () => togglePause(),
  onReset: () => resetToRoad(),
  onFirstGesture: () => audio.unlock(),
  onAnyKey: (action) => {
    if (action === 'mute') toggleSound();
    else if (action === 'enter') {
      if (state === 'menu') startGame(true);
      else if (state === 'paused') resumeGame();
    }
  },
});

// ------------------------------------------------------------------ setup ---
function createRunWorld(freshRoad) {
  if (world && freshRoad) {
    world.dispose();
    world = null;
  }
  if (!world) world = new World(scene);
}

function placeCarAtStart() {
  const pose = world.poseAtS(START_S, 0);
  physics.reset(pose.x, pose.z, pose.yaw);
  nav.hint = Math.round(START_S / ROAD.sampleStep);
  nav.near = world.nearest(physics.x, physics.z, nav.hint);
  nav.hint = nav.near.index;
  nav.s = nav.near.s;
  nav.startS = nav.near.s;
  nav.scraping = false;
  nav.scrapeSide = 1;
}

createRunWorld(true);
placeCarAtStart();
carModel = new CarModel(scene);
carModel.snap(0, physics);
vfx = new VFX(scene);
hud.setBest(scoring.best);

// ---------------------------------------------------------------- scoring ---
function handleBank(ev) {
  if (!ev) return;
  if (ev.bestImproved) {
    saveBest(scoring.best);
    hud.setBest(scoring.best);
  }
  hud.toast(`BANKED +${fmt.format(ev.amount)}`, 'good');
  audio.bank(Math.min(4, ev.driftTime));
}

function loseDrift() {
  if (scoring.crash()) hud.toast('DRIFT LOST', 'bad');
}

function updateScoring(dt) {
  const events = scoring.update(dt, {
    speed: physics.speed,
    slipDeg: physics.slipDeg,
    slipRad: physics.slipAngle,
    vLong: physics.vLong,
  });
  for (let i = 0; i < events.length; i++) handleBank(events[i]);
}

// ---------------------------------------------------------------- physics ---
function stepPhysics(dt) {
  physics.step(controls, dt);

  const near = world.nearest(physics.x, physics.z, nav.hint);
  nav.hint = near.index;
  nav.near = near;
  nav.s = near.s;
  crashCooldown = Math.max(0, crashCooldown - dt);

  const res = resolveCorridor(physics, near, dt);
  nav.scraping = res.scraping;
  nav.scrapeSide = res.side;
  nav.lateral = res.lateral;
  if (res.crash && crashCooldown <= 0) {
    crashCooldown = 0.28;
    events.push({ type: 'crash', ...res.crash });
  }
}

function processEvents() {
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    if (ev.type === 'crash') {
      const strength = clamp(ev.impact / 20, 0.1, 1.3);
      vfx.emitSparks(ev.x, 0.42, ev.z, ev.vL * 0.4, 0, Math.round(8 + strength * 16), 0.8 + strength * 0.5);
      vfx.addShake(0.25 + strength * 0.6);
      audio.crash(ev.impact);
      hud.flashCrash(strength);
      if (ev.impact > 3.2) loseDrift();
    }
  }
  events.length = 0;
}

// ---------------------------------------------------------------- camera ----
function desiredCamYaw() {
  const speed = physics.speed;
  const velYaw = speed > 3.5 ? Math.atan2(physics.vx, physics.vz) : physics.yaw;
  // Follow the velocity direction a little during drifts so the slide reads well.
  if (physics.vLong < -1.0) return physics.yaw;
  return physics.yaw + wrapAngle(velYaw - physics.yaw) * 0.5;
}

// Keep the chase camera over the asphalt even when the car is pinned sideways
// against a kerb; otherwise it would swing inside the buildings.
const CAM_LATERAL_LIMIT = 8.9;
function clampCameraToRoad(x, z, hint) {
  const n = world.nearest(x, z, hint);
  const over = Math.abs(n.lateral) - CAM_LATERAL_LIMIT;
  if (over > 0) {
    const s = Math.sign(n.lateral);
    return [x - n.rx * over * s, z - n.rz * over * s];
  }
  return [x, z];
}

function snapCamera() {
  const yaw = desiredCamYaw();
  const sf = clamp(physics.speed / 55, 0, 1);
  const dist = 8.4 + sf * 1.7;
  cam.ready = true;
  cam.yaw = yaw;
  const [cx, cz] = clampCameraToRoad(physics.x - Math.sin(yaw) * dist, physics.z - Math.cos(yaw) * dist, nav.hint);
  cam.x = cx;
  cam.y = 3.45 + sf * 0.35;
  cam.z = cz;
  cam.lookX = physics.x + Math.sin(yaw) * 4.2;
  cam.lookY = 1.05;
  cam.lookZ = physics.z + Math.cos(yaw) * 4.2;
  cam.fov = 60 + sf * 14;
  camera.fov = cam.fov;
  camera.updateProjectionMatrix();
}

function updateChaseCamera(dt) {
  const speed = physics.speed;
  const sf = clamp(speed / 55, 0, 1);
  const targetYaw = desiredCamYaw();
  if (!cam.ready) {
    snapCamera();
  }
  const yawK = 1 - Math.exp(-dt * 4.4);
  cam.yaw += wrapAngle(targetYaw - cam.yaw) * yawK;

  const dist = 8.4 + sf * 1.7;
  const height = 3.45 + sf * 0.35;
  const [rawTx, rawTz] = clampCameraToRoad(
    physics.x - Math.sin(cam.yaw) * dist,
    physics.z - Math.cos(cam.yaw) * dist,
    nav.hint,
  );
  const tx = rawTx;
  const tz = rawTz;
  const k = 1 - Math.exp(-dt * 8.5);
  cam.x += (tx - cam.x) * k;
  cam.y += (height - cam.y) * k;
  cam.z += (tz - cam.z) * k;

  // Look slightly ahead, biased toward the direction the car is travelling.
  const ahead = 4.4 + sf * 1.6;
  const lx = physics.x + Math.sin(cam.yaw) * ahead;
  const lz = physics.z + Math.cos(cam.yaw) * ahead;
  const lk = 1 - Math.exp(-dt * 9.5);
  cam.lookX += (lx - cam.lookX) * lk;
  cam.lookY += (1.05 - cam.lookY) * lk;
  cam.lookZ += (lz - cam.lookZ) * lk;

  camera.position.set(cam.x, cam.y, cam.z);
  lookTarget.set(cam.lookX, cam.lookY, cam.lookZ);
  camera.lookAt(lookTarget);
  camera.translateX(vfx.shakeOffset.x);
  camera.translateY(vfx.shakeOffset.y);

  const driftPush = scoring.drifting ? clamp(Math.abs(physics.slipDeg) * 0.07, 0, 3.5) : 0;
  const targetFov = 60 + sf * 14 + driftPush;
  cam.fov += (targetFov - cam.fov) * (1 - Math.exp(-dt * 3.5));
  if (Math.abs(camera.fov - cam.fov) > 0.02) {
    camera.fov = cam.fov;
    camera.updateProjectionMatrix();
  }
}

function updateMenuCamera(dt) {
  const t = elapsed * 0.24;
  const ang = physics.yaw + Math.PI + Math.sin(t) * 0.9;
  const r = 7.2;
  const tx = physics.x + Math.sin(ang) * r;
  const tz = physics.z + Math.cos(ang) * r;
  const ty = 2.05 + Math.sin(t * 0.7 + 0.6) * 0.3;
  if (!menuCam.ready) {
    menuCam.x = tx;
    menuCam.y = ty;
    menuCam.z = tz;
    menuCam.ready = true;
  }
  const k = 1 - Math.exp(-dt * 2.6);
  menuCam.x += (tx - menuCam.x) * k;
  menuCam.y += (ty - menuCam.y) * k;
  menuCam.z += (tz - menuCam.z) * k;
  camera.position.set(menuCam.x, menuCam.y, menuCam.z);
  camera.lookAt(physics.x, 0.72, physics.z);
  if (Math.abs(camera.fov - 54) > 0.05) {
    camera.fov = 54;
    camera.updateProjectionMatrix();
  }
}

// ------------------------------------------------------------- game flow ----
function resetRunState() {
  scoring.reset();
  accumulator = 0;
  crashCooldown = 0;
  events.length = 0;
  nav.scraping = false;
  controls.releaseAll();
  controls.steer = 0;
  controls.throttle = 0;
  controls.brake = 0;
  controls.handbrake = 0;
}

function startGame(freshRoad) {
  audio.unlock();
  createRunWorld(freshRoad);
  placeCarAtStart();
  resetRunState();
  vfx.clear();
  world.update(nav.s);
  carModel.snap(0, physics);
  snapCamera();
  hud.update({ score: 0, speedKmh: 0, gear: 'N', rpm: 0.16, distance: 0 });
  hud.updateDrift({ pending: 0, mult: 1, active: false, hint: '' });
  hud.setBest(scoring.best);
  state = 'playing';
  hud.setState('playing');
  controls.enabled = true;
  audio.whoosh();
  elapsed = 0;
  lastFrame = performance.now();
}

function pauseGame() {
  if (state !== 'playing') return;
  state = 'paused';
  hud.setState('paused');
  controls.enabled = false;
  controls.releaseAll();
  document.getElementById('pause-score').textContent = fmt.format(Math.round(scoring.score));
  const pausedDist = Math.max(0, nav.s - nav.startS);
  document.getElementById('pause-distance').textContent =
    pausedDist >= 1000 ? `${(pausedDist / 1000).toFixed(2)} km` : `${Math.round(pausedDist)} m`;
  audio.update({ active: false, speed: 0, throttle: 0, drifting: 0, slip: 0 });
}

function resumeGame() {
  if (state !== 'paused') return;
  state = 'playing';
  hud.setState('playing');
  controls.enabled = true;
  accumulator = 0;
  lastFrame = performance.now();
  audio.unlock();
}

function togglePause() {
  if (state === 'playing') pauseGame();
  else if (state === 'paused') resumeGame();
}

function resetToRoad() {
  if (state !== 'playing') return;
  const near = world.nearest(physics.x, physics.z, nav.hint);
  const pose = world.poseAtS(near.s, 0);
  physics.reset(pose.x, pose.z, pose.yaw);
  nav.hint = Math.round(near.s / ROAD.sampleStep);
  nav.near = world.nearest(physics.x, physics.z, nav.hint);
  nav.hint = nav.near.index;
  nav.scraping = false;
  scoring.crash();
  vfx.clear();
  carModel.snap(0, physics);
  snapCamera();
  audio.whoosh();
  hud.toast('BACK ON THE ROAD', 'info');
}

function toggleSound() {
  audio.unlock();
  const muted = audio.toggleMuted();
  hud.setMuted(muted);
}

function gearInfo() {
  const kmh = physics.speed * 3.6;
  let gear = 'N';
  let rpm = 0.16;
  if (physics.vLong < -0.6) {
    gear = 'R';
    rpm = clamp(0.3 + Math.abs(physics.vLong) / 14, 0, 1);
  } else if (kmh > 1.5 || controls.throttle > 0.05) {
    const g = Math.min(5, Math.floor(kmh / 42));
    gear = String(g + 1);
    const inGear = (kmh - g * 42) / 42;
    rpm = clamp(0.2 + inGear * 0.68 + controls.throttle * 0.12, 0, 1);
  }
  return { gear, rpm };
}

// ------------------------------------------------------------------ resize --
function applySize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  renderer.setPixelRatio(pixelCap);
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
  vfx.setViewportHeight(renderer.domElement.height);
  hud.showCameraNotice(!!isTouch && state === 'playing' && h > w * 1.05);
}
window.addEventListener('resize', applySize);
window.addEventListener('orientationchange', () => setTimeout(applySize, 120));

// Adaptive resolution: if the phone struggles, quietly drop pixel ratio.
let perfFrames = 0;
let perfAccum = 0;
function trackPerformance(dt) {
  perfFrames += 1;
  perfAccum += dt;
  if (perfFrames >= 100) {
    const avg = perfAccum / perfFrames;
    perfFrames = 0;
    perfAccum = 0;
    if (avg > 0.031 && pixelCap > 1.05) {
      pixelCap = Math.max(1.0, pixelCap - 0.3);
      applySize();
    }
  }
}

// -------------------------------------------------------------- UI wiring ---
document.getElementById('btn-play').addEventListener('click', () => startGame(false));
document.getElementById('btn-pause').addEventListener('click', () => {
  if (state === 'playing') pauseGame();
});
document.getElementById('btn-resume').addEventListener('click', () => resumeGame());
document.getElementById('btn-restart').addEventListener('click', () => startGame(true));
document.getElementById('btn-pause-sound').addEventListener('click', () => toggleSound());
document.getElementById('btn-sound').addEventListener('click', () => toggleSound());
document.getElementById('btn-reset').addEventListener('click', () => resetToRoad());

document.querySelectorAll('button').forEach((btn) => {
  btn.addEventListener('click', () => {
    audio.unlock().then(() => audio.click());
  });
  btn.addEventListener('pointerdown', (e) => {
    // Stop touch pedals from stealing focus/hover states.
    if (btn.classList.contains('touch-btn')) e.preventDefault();
  });
});

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state === 'playing') pauseGame();
});
window.addEventListener('blur', () => {
  // If the app loses focus unexpectedly while playing, pause so the run is not lost.
  if (state === 'playing' && !document.hidden && !isTouch) pauseGame();
});

// ------------------------------------------------------------------- loop ---
let lastFrame = performance.now();
const _fx = { skidding: false, intensity: 0, scraping: false, scrapeSide: 1 };

function frame(now) {
  requestAnimationFrame(frame);
  const rawDt = Math.min(MAX_FRAME_DT, Math.max(0.0005, (now - lastFrame) / 1000));
  lastFrame = now;
  elapsed += rawDt;

  if (state === 'playing') {
    trackPerformance(rawDt);
    controls.sample(rawDt);
    accumulator += rawDt;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < 8) {
      stepPhysics(FIXED_DT);
      accumulator -= FIXED_DT;
      steps += 1;
    }
    if (steps >= 8) accumulator = 0;
    processEvents();

    updateScoring(rawDt);
    world.update(nav.s);

    // Effects state from the latest physics telemetry.
    const slipAbs = Math.abs(physics.slipDeg);
    const handbrakeSlide = physics.handbrake > 0.25 && physics.speed > 2.5;
    const spinSlide = (slipAbs > 11 || physics.lockedRear) && physics.speed > 4.0 && physics.vLong > 0.5;
    _fx.skidding = handbrakeSlide || spinSlide;
    _fx.intensity = clamp(slipAbs / 34 + (physics.handbrake > 0.3 ? 0.55 : 0), 0, 2);
    _fx.scraping = nav.scraping;
    _fx.scrapeSide = nav.scrapeSide;
    vfx.update(rawDt, physics, _fx);
    carModel.update(rawDt, physics, controls.brake > 0.1 && physics.vLong > 0.3);
    updateChaseCamera(rawDt);

    // HUD.
    const { gear, rpm } = gearInfo();
    const kmh = physics.speed * 3.6;
    const distance = Math.max(0, nav.s - nav.startS);
    hud.update({ score: scoring.score, speedKmh: kmh, gear, rpm, distance });

    const nearWall = nav.near ? ROAD.corridorHalf - Math.abs(nav.lateral) < 1.7 : false;
    const needMore = scoring.pending >= BANK_STEP * 0.55;
    hud.updateDrift({
      pending: scoring.pending,
      mult: scoring.mult,
      active: scoring.drifting,
      danger: nearWall,
      hint: needMore ? 'KEEP IT GOING — FILL THE BAR!' : 'LINK ANOTHER DRIFT TO BANK',
    });

    // Audio.
    const slipNorm = clamp((slipAbs - 8) / 30, 0, 1);
    const screechAmt =
      physics.speed > 4 && (physics.handbrake > 0.2 || slipAbs > 11)
        ? clamp(0.3 + slipNorm * 0.6 + (physics.handbrake > 0.2 ? 0.2 : 0), 0, 1)
        : 0;
    audio.update({
      speed: physics.speed,
      throttle: physics.reversing ? 0 : controls.throttle,
      drifting: screechAmt,
      slip: slipNorm,
      active: true,
    });
  } else if (state === 'menu') {
    updateMenuCamera(rawDt);
    vfx.update(rawDt, physics, { skidding: false, intensity: 0 });
    carModel.update(rawDt, physics, false);
    world.update(nav.s);
    audio.update({ active: false, speed: 0, throttle: 0, drifting: 0, slip: 0 });
  }

  // Keep the sky dome and shadow frustum centred on the action.
  sky.position.copy(camera.position);
  sun.target.position.set(physics.x, 0, physics.z);
  sun.position.copy(sun.target.position).addScaledVector(SUN_DIR, 95);
  sun.target.updateMatrixWorld();

  renderer.render(scene, camera);
}

hud.setMuted(false);
hud.setBest(scoring.best);
applySize();
// Put the menu camera in place immediately so the first frame is framed nicely.
updateMenuCamera(1 / 60);
requestAnimationFrame((t) => {
  lastFrame = t;
  requestAnimationFrame(frame);
});
