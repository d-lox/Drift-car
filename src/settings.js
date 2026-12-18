// Persistent settings + player profile (selected car/circuit, best laps).

import { loadJSON, saveJSON } from './storage.js';
import { defaultLayout, normalizeLayout } from './layout.js';
import { WEATHER_SETTINGS, TYRE_SETTINGS } from './weather.js';

const SETTINGS_KEY = 'apexgp.v2.settings';
const PROFILE_KEY = 'apexgp.v2.profile';

export const DEFAULT_SETTINGS = {
  audio: { master: 0.9, music: 0.5, sfx: 0.85, engine: 0.8, muted: false },
  graphics: { quality: 'auto', particles: 1.0, cameraShake: 0.85, speedFx: true, showFps: false },
  gameplay: { camera: 'chase', autoDrs: true, racingLine: false, weather: 'auto', tyre: 'auto', gridSize: 20 },
  assists: { steering: 0.4, autoBrake: true, stability: true },
  controls: { steering: 'buttons' },
  hud: { showSpeed: true, showLapTimes: true, showTower: true, showPrediction: true },
  layout: defaultLayout(),
};

function clone(o) {
  return JSON.parse(JSON.stringify(o));
}

function mergeSection(defaults, saved) {
  const out = { ...defaults };
  if (saved && typeof saved === 'object') {
    for (const key of Object.keys(defaults)) {
      if (saved[key] !== undefined) {
        const dv = defaults[key];
        const sv = saved[key];
        if (typeof dv === 'number' && Number.isFinite(Number(sv))) out[key] = Number(sv);
        else if (typeof dv === 'boolean') out[key] = !!sv;
        else if (typeof dv === 'string') out[key] = String(sv);
        else out[key] = sv;
      }
    }
  }
  return out;
}

export function normalizeSettings(saved) {
  const d = DEFAULT_SETTINGS;
  const out = {
    audio: mergeSection(d.audio, saved && saved.audio),
    graphics: mergeSection(d.graphics, saved && saved.graphics),
    gameplay: mergeSection(d.gameplay, saved && saved.gameplay),
    assists: mergeSection(d.assists, saved && saved.assists),
    controls: mergeSection(d.controls, saved && saved.controls),
    hud: mergeSection(d.hud, saved && saved.hud),
    layout: normalizeLayout(saved && saved.layout),
  };
  out.audio.master = Math.min(1, Math.max(0, out.audio.master));
  out.audio.music = Math.min(1, Math.max(0, out.audio.music));
  out.audio.sfx = Math.min(1, Math.max(0, out.audio.sfx));
  out.audio.engine = Math.min(1, Math.max(0, out.audio.engine));
  out.graphics.particles = Math.min(1.5, Math.max(0.2, out.graphics.particles));
  out.graphics.cameraShake = Math.min(1.2, Math.max(0, out.graphics.cameraShake));
  if (!['auto', 'low', 'medium', 'high'].includes(out.graphics.quality)) out.graphics.quality = 'auto';
  if (!['chase', 'far', 'hood', 'cockpit'].includes(out.gameplay.camera)) out.gameplay.camera = 'chase';
  out.gameplay.gridSize = 20;
  if (!WEATHER_SETTINGS.includes(out.gameplay.weather)) out.gameplay.weather = 'auto';
  if (!TYRE_SETTINGS.includes(out.gameplay.tyre)) out.gameplay.tyre = 'auto';
  out.assists.steering = Math.min(1, Math.max(0, out.assists.steering));
  if (!['buttons', 'wheel'].includes(out.controls.steering)) out.controls.steering = 'buttons';
  return out;
}

export function loadSettings() {
  return normalizeSettings(loadJSON(SETTINGS_KEY, null));
}

export function saveSettings(settings) {
  return saveJSON(SETTINGS_KEY, normalizeSettings(settings));
}

export const DEFAULT_PROFILE = {
  carId: 'vulcano',
  circuitId: 'it-1922',
  bestLaps: {},
  bestCruise: {},
  gpWins: 0,
  gpRaces: 0,
  timeAttacks: 0,
  golds: 0,
  firstRun: true,
};

export function normalizeProfile(saved) {
  const out = clone(DEFAULT_PROFILE);
  if (saved && typeof saved === 'object') {
    for (const key of Object.keys(DEFAULT_PROFILE)) {
      if (saved[key] !== undefined) {
        if (key === 'bestLaps' || key === 'bestCruise') {
          out[key] = saved[key] && typeof saved[key] === 'object' ? { ...saved[key] } : {};
        } else if (typeof DEFAULT_PROFILE[key] === 'number') {
          out[key] = Number.isFinite(Number(saved[key])) ? Number(saved[key]) : DEFAULT_PROFILE[key];
        } else {
          out[key] = saved[key];
        }
      }
    }
  }
  return out;
}

export function loadProfile() {
  return normalizeProfile(loadJSON(PROFILE_KEY, null));
}

export function saveProfile(profile) {
  return saveJSON(PROFILE_KEY, normalizeProfile(profile));
}

/** Resolve 'auto' quality from the device (coarse but reliable). */
export function resolveQuality(setting) {
  if (setting !== 'auto') return setting;
  try {
    const mem = navigator.deviceMemory || 4;
    const cores = navigator.hardwareConcurrency || 4;
    if (mem >= 6 && cores >= 8) return 'high';
    if (mem <= 3 || cores <= 4) return 'medium';
    return 'high';
  } catch {
    return 'high';
  }
}
