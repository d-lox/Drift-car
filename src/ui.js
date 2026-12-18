// DOM user interface for Apex GP: menu screens (Home / Garage / Circuits),
// settings, the battle-royale style control layout editor, HUD updates, pause
// and results overlays. All game logic lives elsewhere; this module only
// reads/writes the DOM and reports user intent through `handlers`.

import { CARS, carById, carIndex, carStats, carRating } from './cars.js';
import { CIRCUITS, circuitById, Track } from './track.js';
import {
  LAYOUT_ACTIONS,
  ACTION_META,
  MINIMAP_META,
  WHEEL_META,
  clampButton,
  cloneLayout,
  presetLayout,
  normalizeLayout,
  applyFingerPreset,
  setItemPosition,
  setItemSize,
  setItemVisible,
} from './layout.js';
import { formatTime, formatLap, formatGap, medalTargets, MEDAL_META } from './timing.js';
import { DEFAULT_SETTINGS, normalizeSettings, saveSettings } from './settings.js';
import { drawCircuitPreview, drawTurnIcon, upcomingIndicator } from './minimap.js';
import { MODE_META } from './race.js';
import { WEATHER_SETTINGS, TYRE_SETTINGS, weatherLabel, tyreLabel, TYRES } from './weather.js';

const $ = (id) => document.getElementById(id);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const pad2 = (n) => String(n).padStart(2, '0');

function icon(name, cls = 'ic') {
  return `<svg class="${cls}"><use href="#i-${name}"/></svg>`;
}

function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Settings screen schema -----------------------------------------------------
const SETTINGS_SCHEMA = {
  audio: [
    {
      title: 'Mixer',
      rows: [
        { key: 'master', label: 'Master volume', hint: 'Overall loudness of the game', type: 'range', min: 0, max: 1, step: 0.01, pct: true },
        { key: 'music', label: 'Music', hint: 'Paddock lounge, drive and night loops', type: 'range', min: 0, max: 1, step: 0.01, pct: true },
        { key: 'sfx', label: 'Sound effects', hint: 'Crashes, shifts, countdown, UI taps', type: 'range', min: 0, max: 1, step: 0.01, pct: true },
        { key: 'engine', label: 'Engine & tyres', hint: 'Live-synthesised engine, wind and tyre scrub', type: 'range', min: 0, max: 1, step: 0.01, pct: true },
        { key: 'muted', label: 'Mute all audio', hint: 'Quick silence switch', type: 'toggle' },
      ],
    },
  ],
  graphics: [
    {
      title: 'Rendering',
      rows: [
        {
          key: 'quality',
          label: 'Quality preset',
          hint: 'Auto picks the best look for this device. Lower presets run cooler.',
          type: 'segment',
          options: [
            ['auto', 'Auto'],
            ['low', 'Low'],
            ['medium', 'Medium'],
            ['high', 'High'],
          ],
        },
        { key: 'particles', label: 'Particle density', hint: 'Tyre smoke, dust, sparks and boost plume', type: 'range', min: 0.2, max: 1.5, step: 0.1, pct: true },
        { key: 'speedFx', label: 'Speed streaks', hint: 'Camera streaks at high speed', type: 'toggle' },
        { key: 'cameraShake', label: 'Camera shake', hint: 'Impact and kerb vibration intensity', type: 'range', min: 0, max: 1.2, step: 0.05, pct: true },
        { key: 'showFps', label: 'Show frame rate', hint: 'Small FPS counter in the corner', type: 'toggle' },
      ],
    },
  ],
  gameplay: [
    {
      title: 'Driving',
      rows: [
        {
          key: 'camera',
          label: 'Default camera',
          hint: 'Switch any time in the race with the camera button',
          type: 'segment',
          options: [
            ['chase', 'Chase'],
            ['far', 'Far'],
            ['hood', 'Hood'],
            ['cockpit', 'Cockpit'],
          ],
        },
        { key: 'autoDrs', label: 'Automatic DRS', hint: 'Opens the rear wing in DRS zones without a button press', type: 'toggle' },
        { key: 'racingLine', label: 'Racing line guide', hint: 'Shows a subtle suggested line on track', type: 'toggle' },
      ],
    },
    {
      title: 'Weather & tyres',
      rows: [
        {
          key: 'weather',
          label: 'Weather',
          hint: 'Auto varies by venue. Pick a condition to force rain, fog or sunshine.',
          type: 'segment',
          options: WEATHER_SETTINGS.map((id) => [id, weatherLabel(id)]),
        },
        {
          key: 'tyre',
          label: 'Starting tyres',
          hint: 'Auto fits the best compound for the weather. Soft is quick in the dry, wet tyres are essential in heavy rain.',
          type: 'segment',
          options: TYRE_SETTINGS.map((id) => [id, tyreLabel(id)]),
        },
      ],
    },
  ],
  assists: [
    {
      title: 'Driving assists',
      rows: [
        {
          key: 'steering',
          label: 'Steering assist',
          hint: 'Nudges your steering toward the racing line — 0% is pure manual, 100% is full help',
          type: 'range',
          min: 0,
          max: 1,
          step: 0.05,
          pct: true,
        },
        { key: 'autoBrake', label: 'Auto braking', hint: 'Brakes automatically for corners when you are carrying too much speed', type: 'toggle' },
        { key: 'stability', label: 'Stability control', hint: 'Eases throttle and steering when the car slides or locks up', type: 'toggle' },
      ],
    },
    {
      title: 'Tips',
      rows: [
        {
          key: '_assistPreset',
          label: 'Quick setup',
          hint: 'Pick a starting point, then fine-tune the sliders and switches above',
          type: 'actions',
          actions: [
            ['beginner', 'Beginner'],
            ['balanced', 'Balanced'],
            ['pro', 'Pro (off)'],
          ],
        },
      ],
    },
  ],
  hud: [
    {
      title: 'On-screen displays',
      rows: [
        { key: 'showSpeed', label: 'Speedometer & gear', hint: 'Speed, gear and RPM bar', type: 'toggle' },
        { key: 'showLapTimes', label: 'Lap times', hint: 'Current lap and best lap readouts', type: 'toggle' },
        { key: 'showTower', label: 'Live standings tower', hint: 'Positions and gaps during Grand Prix', type: 'toggle' },
        { key: 'showPrediction', label: 'Upcoming corner cue', hint: 'Left / right arrow and distance under the minimap', type: 'toggle' },
      ],
    },
    {
      title: 'Layout',
      rows: [],
    },
  ],
  controls: [
    {
      title: 'Steering',
      rows: [
        {
          key: 'steering',
          label: 'Steering style',
          hint: 'Arrow buttons or a detailed Formula 1 steering wheel you drag left and right',
          type: 'segment',
          options: [
            ['buttons', 'Arrow buttons'],
            ['wheel', 'F1 wheel'],
          ],
        },
      ],
    },
    {
      title: 'Touch controls',
      rows: [],
    },
  ],
};

const QUICK_TIPS = `<div class="set-tips">
  <b>Keyboard:</b> <kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> or arrows drive · <kbd>Space</kbd> ERS boost ·
  <kbd>E</kbd> DRS · <kbd>R</kbd> recover car · <kbd>C</kbd> camera · <kbd>P</kbd> pause.<br />
  <b>Touch:</b> steer with the left-hand arrows or drag the optional F1 steering wheel, gas and brake with the
  right-hand pedals. ERS and DRS can be switched on or off in the layout editor. New to racing? Try the
  <b>Assists</b> tab — auto braking, steering assist and stability control make the car much easier to drive.
</div>`;

export class UI {
  /**
   * @param {object} opts
   * @param {object} opts.settings
   * @param {object} opts.profile
   * @param {object} opts.handlers  callbacks into main.js
   */
  constructor({ settings, profile, handlers = {} }) {
    this.settings = settings;
    this.profile = profile;
    this.handlers = handlers;
    this.screen = 'home';
    this.settingsTab = 'audio';
    this.mode = 'gp';
    this.selectedCircuit = profile.circuitId || 'it-1922';
    this.trackCache = new Map();
    this.dom = {};
    this.cards = new Map(); // circuitId -> { card, entry }
    this.carDots = [];
    this.turnState = { dir: 0, side: 'none', dist: -1, label: '' };
    this.lastTowerSig = '';
    this._hudCache = {};
    this._bannerTimer = null;
    this._toastTimer = null;
    this._layout = null;
    this.editLayout = null;
    this.selectedItem = null;
    this.drag = null;
    this._build();
  }

  // ---------------------------------------------------------------- helpers
  h(name, ...args) {
    const fn = this.handlers[name];
    return fn ? fn(...args) : undefined;
  }

  sound(name, vol = 1) {
    this.h('uiSound', name, vol);
  }

  persistSettings() {
    saveSettings(this.settings);
  }

  setOverlayOpenClass() {
    const any = ['overlay-pause', 'overlay-results', 'overlay-settings', 'overlay-layout'].some((id) =>
      $(id).classList.contains('open'),
    );
    $('app').classList.toggle('overlay-open', any);
  }

  openOverlay(id) {
    $(id).classList.add('open');
    this.setOverlayOpenClass();
  }

  closeOverlay(id) {
    $(id).classList.remove('open');
    this.setOverlayOpenClass();
  }

  isOverlayOpen(id) {
    return $(id).classList.contains('open');
  }

  setState(state) {
    $('app').dataset.state = state;
  }

  /** Apply the selected touch steering style (arrow buttons or F1 wheel). */
  applySteeringMode() {
    const mode = this.settings?.controls?.steering === 'wheel' ? 'wheel' : 'buttons';
    const app = $('app');
    if (app) app.dataset.steering = mode;
  }

  setMuted(muted) {
    this.settings.audio.muted = !!muted;
    const use = muted ? 'mute' : 'sound';
    for (const id of ['home-mute', 'hud-mute']) {
      const b = $(id);
      if (!b) continue;
      b.querySelector('use')?.setAttribute('href', `#i-${use}`);
      b.classList.toggle('off', muted);
    }
  }

  setLoading(pct, text) {
    const fill = $('loading-fill');
    if (fill) fill.style.width = `${clamp(pct, 0, 100)}%`;
    if (text) $('loading-text').textContent = text;
  }

  // ------------------------------------------------------------------ build
  _build() {
    this.screens = ['home', 'garage', 'circuits'].map((n) => $('screen-' + n));
    this._buildModes();
    this._buildNav();
    this._buildGarage();
    this._buildCircuits();
    this._buildSettings();
    this._buildPauseAndResults();
    this._buildLayoutEditor();
    this._bindButtons();
    this.applySteeringMode();
    this.applyLayout(this.settings.layout);
    this.refreshProfile();
    this.applyHudSettings();
    this.setMuted(this.settings.audio.muted);
  }

  _buildModes() {
    const grid = $('mode-grid');
    const select = (mode) => {
      if (!MODE_META[mode]) return;
      this.mode = mode;
      for (const b of grid.querySelectorAll('.mode-card')) b.classList.toggle('active', b.dataset.mode === mode);
      $('start-mode-label').textContent = MODE_META[mode].label.toUpperCase();
      this.sound('click', 0.7);
    };
    grid.addEventListener('click', (e) => {
      const b = e.target.closest('.mode-card');
      if (b) select(b.dataset.mode);
    });
    this.selectMode = select;
  }

  _buildNav() {
    $('nav-bar').addEventListener('click', (e) => {
      const b = e.target.closest('[data-nav]');
      if (!b) return;
      const target = b.dataset.nav;
      this.sound('click', 0.7);
      if (target === 'settings') {
        this.openSettings();
      } else {
        this.showScreen(target);
      }
    });
  }

  _bindButtons() {
    $('btn-start').addEventListener('click', () => {
      this.sound('open', 0.7);
      this.h('onStart', this.mode);
    });
    $('home-mute').addEventListener('click', () => this.h('onToggleMute'));
    for (const id of ['home-weather-chip', 'home-tyre-chip']) {
      const el = $(id);
      if (el) {
        el.addEventListener('click', () => {
          this.sound('click', 0.7);
          this.openSettings('gameplay');
        });
      }
    }
    for (const el of document.querySelectorAll('[data-open-settings]')) {
      el.addEventListener('click', () => {
        this.sound('click', 0.7);
        this.openSettings();
      });
    }
    for (const el of document.querySelectorAll('[data-goto]')) {
      el.addEventListener('click', () => {
        this.sound('click', 0.7);
        this.showScreen(el.dataset.goto);
      });
    }
    $('hud-pause').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.h('onPause');
    });
    $('hud-recover').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.h('onRecover');
    });
    $('hud-camera').addEventListener('click', () => {
      this.sound('toggle', 0.7);
      this.h('onCamera');
    });
  }

  // ---------------------------------------------------------------- screens
  showScreen(name) {
    if (!['home', 'garage', 'circuits'].includes(name)) return;
    this.screen = name;
    for (const s of this.screens) s.classList.toggle('active', s.id === 'screen-' + name);
    for (const b of $('nav-bar').querySelectorAll('.nav-btn')) {
      b.classList.toggle('active', b.dataset.nav === name);
    }
    if (name === 'circuits') {
      const card = this.cards.get(this.selectedCircuit)?.card;
      if (card) card.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
    this.h('onScreenChange', name);
  }

  // ---------------------------------------------------------------- garage
  _buildGarage() {
    const dots = $('garage-dots');
    dots.innerHTML = '';
    this.carDots = CARS.map((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', c.team);
      b.style.background = c.colors.primary;
      b.addEventListener('click', () => this.selectCarByIndex(i, 0));
      dots.appendChild(b);
      return b;
    });
    $('car-prev').addEventListener('click', () => this.selectCarByIndex(carIndex(this.profile.carId) - 1, -1));
    $('car-next').addEventListener('click', () => this.selectCarByIndex(carIndex(this.profile.carId) + 1, 1));
  }

  selectCarByIndex(index, dir = 0) {
    const n = CARS.length;
    const i = ((index % n) + n) % n;
    const car = CARS[i];
    const changed = car.id !== this.profile.carId;
    this.profile.carId = car.id;
    this.sound('click', 0.8);
    this.renderCar(car, i);
    this.refreshHome();
    if (changed || dir !== 0) this.h('onCarSelect', car, dir);
  }

  renderCar(car, index = carIndex(car.id)) {
    const info = document.querySelector('.garage-info');
    if (!info) return;
    info.style.setProperty('--car-primary', car.colors.primary);
    info.style.setProperty('--car-accent', car.colors.accent);
    $('garage-index').textContent = pad2(index + 1);
    $('car-swatch').style.background = car.colors.primary;
    $('car-swatch').style.color = car.colors.primary;
    $('car-team').textContent = `${car.country} · ${car.hq}`;
    $('car-name').textContent = car.team;
    $('driver-number').textContent = car.driver.number;
    $('driver-name').textContent = car.driver.name;
    $('driver-line').textContent = `${car.driver.code} · ${car.driver.country} · Rating ${carRating(car)}`;
    $('driver-flag').textContent = car.driver.flag;
    $('car-blurb').textContent = `“${car.tagline}” — original livery in ${car.country}, built at ${car.hq}.`;
    const stats = carStats(car);
    $('car-stats').innerHTML = stats
      .map((s) => {
        const pct = Math.round(s.value * 100);
        return `<div class="stat-bar"><span>${s.label}</span><div class="track"><i style="width:${pct}%"></i></div><em>${pct}</em></div>`;
      })
      .join('');
    this.carDots.forEach((b, i) => b.classList.toggle('active', i === index));
    const eq = $('garage-equipped');
    if (eq) eq.style.display = 'inline-flex';
  }

  // --------------------------------------------------------------- circuits
  _buildCircuits() {
    const grid = $('circuit-grid');
    grid.innerHTML = '';
    // Calendar rounds first, then classics (already ordered in the dataset).
    for (const entry of CIRCUITS) {
      const track = new Track(entry);
      this.trackCache.set(entry.id, track);
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'circuit-card';
      card.dataset.id = entry.id;
      card.dataset.set = entry.round ? 'calendar' : 'classics';
      const roundBadge = entry.round ? `ROUND ${entry.round}` : entry.street ? 'STREET' : 'CLASSIC';
      const target = track.targetLapS;
      const best = this.profile.bestLaps?.[entry.id];
      card.innerHTML = `
        <span class="cc-check">${icon('check')}</span>
        <div class="cc-top">
          <span class="cc-flag">${entry.flag}</span>
          <span>${escapeHtml(entry.region)}</span>
          <span class="cc-round${entry.street && !entry.round ? ' drs' : ''}">${roundBadge}</span>
        </div>
        <canvas class="cc-canvas" width="320" height="180"></canvas>
        <div class="cc-body">
          <div class="cc-name">${escapeHtml(entry.name)}</div>
          <div class="cc-sub">${escapeHtml(entry.country)} · ${entry.theme} · ${entry.time === 'golden' ? 'golden hour' : entry.time}</div>
          <div class="cc-meta">
            <span class="cc-len">${(track.length / 1000).toFixed(2)} km</span>
            <span>${entry.turns} turns</span>
            <span>${formatTime(target).replace(/^0:/, '')} target</span>
            ${best ? `<span class="cc-best">${formatLap(best).replace(/^0:/, '')} best</span>` : ''}
          </div>
        </div>`;
      const canvas = card.querySelector('canvas');
      const g = canvas.getContext('2d');
      if (g) {
        drawCircuitPreview(g, track, canvas.width, canvas.height, {
          color: '#e9eef7',
          accent: '#ff2d3f',
          lineWidth: 3.2,
          padding: 18,
          fill: true,
        });
      }
      card.addEventListener('click', () => this.selectCircuit(entry.id, true));
      grid.appendChild(card);
      this.cards.set(entry.id, { card, entry });
    }
    $('circuit-filter').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-filter]');
      if (!b) return;
      this.sound('click', 0.7);
      const f = b.dataset.filter;
      for (const x of $('circuit-filter').querySelectorAll('button')) x.classList.toggle('active', x === b);
      for (const { card } of this.cards.values()) {
        card.style.display = f === 'all' || card.dataset.set === f ? '' : 'none';
      }
    });
  }

  refreshCircuitCards() {
    for (const [id, { card, entry }] of this.cards) {
      const track = this.trackCache.get(id);
      const best = this.profile.bestLaps?.[id];
      const bestEl = card.querySelector('.cc-best');
      const meta = card.querySelector('.cc-meta');
      if (best && !bestEl && meta) {
        const span = document.createElement('span');
        span.className = 'cc-best';
        span.textContent = `${formatLap(best).replace(/^0:/, '')} best`;
        meta.appendChild(span);
      } else if (best && bestEl) {
        bestEl.textContent = `${formatLap(best).replace(/^0:/, '')} best`;
      }
      card.classList.toggle('selected', id === this.selectedCircuit);
      card.setAttribute('aria-pressed', id === this.selectedCircuit ? 'true' : 'false');
      if (track) {
        // nothing dynamic on the preview itself
      }
    }
  }

  selectCircuit(id, fromUser = false) {
    const entry = circuitById(id);
    if (!entry) return;
    this.selectedCircuit = id;
    this.profile.circuitId = id;
    for (const [cid, { card }] of this.cards) card.classList.toggle('selected', cid === id);
    this.refreshHome();
    if (fromUser) {
      this.sound('click', 0.85);
      this.h('onCircuitSelect', entry);
    }
  }

  // ---------------------------------------------------------------- profile
  refreshHome() {
    const car = carById(this.profile.carId);
    const entry = circuitById(this.profile.circuitId) || CIRCUITS[0];
    $('home-car-name').textContent = car.team;
    $('home-circuit-name').textContent = `${entry.flag} ${entry.name}`;
    const g = this.settings.gameplay || {};
    const wSel = g.weather || 'auto';
    const tSel = g.tyre || 'auto';
    const wn = $('home-weather-name');
    if (wn) wn.textContent = wSel === 'auto' ? 'Auto (venue)' : weatherLabel(wSel);
    const tn = $('home-tyre-name');
    if (tn) {
      tn.textContent = tSel === 'auto' ? 'Auto (weather)' : tyreLabel(tSel);
      tn.style.color = tSel === 'auto' ? '' : TYRES[tSel]?.color || '';
    }
    $('stat-wins').textContent = this.profile.gpWins || 0;
    $('stat-golds').textContent = this.profile.golds || 0;
    const bestMap = this.profile.bestLaps || {};
    let bestT = Infinity;
    let bestId = null;
    for (const c of CIRCUITS) {
      const t = bestMap[c.id];
      if (t != null && t < bestT) {
        bestT = t;
        bestId = c.id;
      }
    }
    if (bestId) {
      $('stat-best').textContent = formatLap(bestT);
      $('stat-best-label').textContent = `BEST LAP · ${circuitById(bestId).country.toUpperCase()}`;
    } else {
      $('stat-best').textContent = '--:--.---';
      $('stat-best-label').textContent = 'BEST LAP';
    }
  }

  refreshProfile() {
    this.setMuted(this.settings.audio.muted);
    this.refreshHome();
    this.renderCar(carById(this.profile.carId));
    this.selectedCircuit = this.profile.circuitId || CIRCUITS[0].id;
    this.refreshCircuitCards();
    this.applyLayout(this.settings.layout);
    this.renderSettingsBody();
  }

  // --------------------------------------------------------------- settings
  _buildSettings() {
    $('settings-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-tab]');
      if (!b) return;
      this.sound('click', 0.6);
      this.settingsTab = b.dataset.tab;
      for (const x of $('settings-tabs').querySelectorAll('button')) x.classList.toggle('active', x === b);
      this.renderSettingsBody();
    });
    $('settings-close').addEventListener('click', () => this.closeSettings());
    $('settings-done').addEventListener('click', () => this.closeSettings());
    $('overlay-settings').addEventListener('pointerdown', (e) => {
      if (e.target === $('overlay-settings')) this.closeSettings();
    });
    $('settings-reset').addEventListener('click', () => {
      const audioMuted = this.settings.audio.muted;
      this.settings = normalizeSettings(JSON.parse(JSON.stringify(DEFAULT_SETTINGS)));
      // Keep the layout reset too; the whole settings object is replaced by main via callback.
      this.persistSettings();
      this.h('onSettingsReset', this.settings);
      this.applyHudSettings();
      this.setMuted(audioMuted);
      this.applyLayout(this.settings.layout);
      this.renderSettingsBody();
      this.sound('toggle', 0.8);
    });
  }

  openSettings(tab = null) {
    if (tab && ['audio', 'graphics', 'gameplay', 'assists', 'hud', 'controls'].includes(tab)) {
      this.settingsTab = tab;
      for (const x of $('settings-tabs').querySelectorAll('button')) x.classList.toggle('active', x.dataset.tab === tab);
    }
    this.renderSettingsBody();
    this.openOverlay('overlay-settings');
  }

  closeSettings() {
    this.closeOverlay('overlay-settings');
    this.h('onSettingsClose');
  }

  _controlValueText(row, value) {
    if (row.pct) return `${Math.round(value * 100)}%`;
    return String(value);
  }

  /** Infer which assist quick preset the current values correspond to. */
  _assistPresetName() {
    const a = this.settings.assists || {};
    const st = Number(a.steering ?? 0);
    if (a.autoBrake && a.stability && st >= 0.65) return 'beginner';
    if (a.autoBrake && a.stability && st > 0.05) return 'balanced';
    if (!a.autoBrake && !a.stability && st <= 0.05) return 'pro';
    return 'custom';
  }

  _refreshAssistPresetButtons() {
    const seg = $('settings-body')?.querySelector('[data-assist-preset]');
    if (!seg) return;
    const current = this._assistPresetName();
    for (const b of seg.querySelectorAll('button')) b.classList.toggle('active', b.dataset.preset === current);
  }

  _applyAssistPreset(name) {
    const a = this.settings.assists;
    if (!a) return;
    if (name === 'beginner') {
      a.steering = 0.8;
      a.autoBrake = true;
      a.stability = true;
    } else if (name === 'balanced') {
      a.steering = 0.4;
      a.autoBrake = true;
      a.stability = true;
    } else if (name === 'pro') {
      a.steering = 0;
      a.autoBrake = false;
      a.stability = false;
    }
  }

  _rowHtml(tab, row) {
    const val = this.settings[tab][row.key];
    let control = '';
    if (row.type === 'toggle') {
      control = `<button class="switch${val ? ' on' : ''}" type="button" role="switch" aria-checked="${val ? 'true' : 'false'}" data-key="${row.key}"></button>`;
    } else if (row.type === 'range') {
      const pct = Math.round(((val - row.min) / (row.max - row.min)) * 100);
      control = `<div class="set-control"><input type="range" data-key="${row.key}" min="${row.min}" max="${row.max}" step="${row.step}" value="${val}" style="--fill:${pct}%" aria-label="${escapeHtml(row.label)}" /><span class="val">${this._controlValueText(row, val)}</span></div>`;
    } else if (row.type === 'segment') {
      control = `<div class="seg-control" data-key="${row.key}">${row.options
        .map(([v, label]) => `<button type="button" data-value="${v}" class="${val === v ? 'active' : ''}">${label}</button>`)
        .join('')}</div>`;
    } else if (row.type === 'actions') {
      const opts = row.actions || [];
      const current = this._assistPresetName();
      control = `<div class="seg-control" data-assist-preset>${opts
        .map(([v, label]) => `<button type="button" data-preset="${v}" class="${current === v ? 'active' : ''}">${label}</button>`)
        .join('')}</div>`;
    }
    return `<div class="set-row" data-row="${row.key}">
      <div class="set-copy"><b>${escapeHtml(row.label)}</b>${row.hint ? `<small>${escapeHtml(row.hint)}</small>` : ''}</div>
      ${control}
    </div>`;
  }

  renderSettingsBody() {
    const body = $('settings-body');
    if (!body) return;
    const tab = this.settingsTab;
    const groups = SETTINGS_SCHEMA[tab] || [];
    let html = '';
    for (const g of groups) {
      html += `<div class="set-group"><div class="set-group-title">${escapeHtml(g.title)}</div>`;
      for (const row of g.rows) html += this._rowHtml(tab, row);
      if (g.rows.length === 0) {
        if (tab === 'hud') {
          html += `<button class="set-link" type="button" data-action="open-layout">${icon('move')}<span>Control layout editor<small>Move, resize or hide every button and the minimap</small></span>${icon('chevron-right')}</button><div style="height:8px"></div>`;
        } else if (tab === 'controls') {
          const fingers = this.settings.layout.fingers;
          html += `<div class="set-row"><div class="set-copy"><b>Quick presets</b><small>Replaces positions with a preset for your grip style</small></div><div class="seg-control" data-preset>${[2, 3, 4]
            .map((n) => `<button type="button" data-fingers="${n}" class="${fingers === n ? 'active' : ''}">${n} Finger</button>`)
            .join('')}</div></div>`;
          html += `<button class="set-link" type="button" data-action="open-layout">${icon('move')}<span>Open layout editor<small>Drag, resize, show or hide buttons and the minimap</small></span>${icon('chevron-right')}</button><div style="height:8px"></div>`;
        }
      }
      html += '</div>';
    }
    if (tab === 'controls') html += QUICK_TIPS;
    if (tab === 'audio') {
      html += `<div class="set-tips">All music and sound effects are original and generated procedurally — no third-party samples. Changes apply immediately.</div>`;
    }
    body.innerHTML = html;

    body.onclick = (e) => {
      const t = e.target;
      const sw = t.closest('.switch');
      if (sw) {
        const key = sw.dataset.key;
        const next = !this.settings[tab][key];
        this.settings[tab][key] = next;
        sw.classList.toggle('on', next);
        sw.setAttribute('aria-checked', next ? 'true' : 'false');
        this.sound('toggle', 0.8);
        this._settingChanged(tab, key, next);
        if (tab === 'assists') this._refreshAssistPresetButtons();
        return;
      }
      const segBtn = t.closest('.seg-control button');
      if (segBtn) {
        const seg = segBtn.closest('.seg-control');
        if (seg.dataset.assistPreset != null) {
          this._applyAssistPreset(segBtn.dataset.preset || segBtn.dataset.value);
          this.persistSettings();
          this.renderSettingsBody();
          this.sound('toggle', 0.8);
          this.h('onSettingsChange', 'assists', 'preset', segBtn.dataset.preset || '', this.settings);
          return;
        }
        if (seg.dataset.preset != null) {
          const n = Number(segBtn.dataset.fingers);
          applyFingerPreset(this.settings.layout, n);
          for (const b of seg.querySelectorAll('button')) b.classList.toggle('active', b === segBtn);
          this.persistSettings();
          this.applyLayout(this.settings.layout);
          this.h('onLayoutChange', this.settings.layout);
          this.sound('toggle', 0.8);
          return;
        }
        const key = seg.dataset.key;
        const value = segBtn.dataset.value;
        this.settings[tab][key] = value;
        for (const b of seg.querySelectorAll('button')) b.classList.toggle('active', b === segBtn);
        this.sound('click', 0.7);
        this._settingChanged(tab, key, value);
        return;
      }
      const layoutBtn = t.closest('[data-action="open-layout"]');
      if (layoutBtn) {
        this.sound('click', 0.7);
        this.openLayoutEditor();
      }
    };
    body.oninput = (e) => {
      const inp = e.target;
      if (inp.tagName !== 'INPUT' || inp.type !== 'range') return;
      const key = inp.dataset.key;
      const value = Number(inp.value);
      this.settings[tab][key] = value;
      const row = groups.flatMap((g) => g.rows).find((r) => r.key === key);
      const fill = row ? Math.round(((value - row.min) / (row.max - row.min)) * 100) : 50;
      inp.style.setProperty('--fill', `${fill}%`);
      const valEl = inp.parentElement.querySelector('.val');
      if (valEl && row) valEl.textContent = this._controlValueText(row, value);
      this._settingChanged(tab, key, value);
      if (tab === 'assists') this._refreshAssistPresetButtons();
    };
    body.onchange = (e) => {
      if (e.target && e.target.type === 'range') this.persistSettings();
    };
  }

  _settingChanged(tab, key, value) {
    this.persistSettings();
    if (tab === 'hud') this.applyHudSettings();
    if (tab === 'audio' && key === 'muted') this.setMuted(!!value);
    if (tab === 'controls' && key === 'steering') {
      this.applySteeringMode();
      if (this.editLayout) this.renderLayoutEditor();
    }
    this.h('onSettingsChange', tab, key, value, this.settings);
  }

  applyHudSettings() {
    const h = this.settings.hud;
    const speedo = $('hud-speedo');
    if (speedo) speedo.classList.toggle('hidden', !h.showSpeed);
    const time = document.querySelector('.hud-time');
    if (time) time.classList.toggle('hide-laps', !h.showLapTimes);
    // Keep the rule textually present for the CSS below.
    const tower = $('hud-tower');
    if (tower) tower.classList.toggle('hidden', !h.showTower);
    if (!h.showPrediction) $('mm-turn').classList.add('hidden');
  }

  // ------------------------------------------------------------ layout apply
  applyLayout(layout) {
    this._layout = layout;
    const hud = $('hud');
    if (!hud) return;
    const op = clamp(Number(layout.opacity ?? 0.82), 0.25, 1);
    for (const el of document.querySelectorAll('#touch-layer .ctrl-btn')) {
      const id = el.dataset.item;
      const b = layout.buttons[id];
      if (!b) continue;
      el.style.left = `${b.x}%`;
      el.style.top = `${b.y}%`;
      el.style.width = `${b.size}vmin`;
      el.style.height = `${b.size}vmin`;
      el.style.opacity = String(clamp(op + 0.08, 0.3, 1));
      el.classList.toggle('hidden-item', b.visible === false);
    }
    const mm = layout.minimap;
    const mmEl = $('mm-item');
    if (mm && mmEl) {
      mmEl.style.left = `${mm.x}%`;
      mmEl.style.top = `${mm.y}%`;
      mmEl.style.width = `${mm.size}vmin`;
      mmEl.style.opacity = String(clamp(op + 0.12, 0.4, 1));
      mmEl.classList.toggle('hidden-item', mm.visible === false);
    }
    const wheel = layout.wheel;
    const wheelEl = $('steer-wheel');
    if (wheel && wheelEl) {
      wheelEl.style.left = `${wheel.x}%`;
      wheelEl.style.top = `${wheel.y}%`;
      wheelEl.style.width = `${wheel.size}vmin`;
      wheelEl.style.fontSize = `${clamp(wheel.size * 0.085, 2.2, 6)}vmin`;
      wheelEl.style.opacity = String(clamp(op + 0.06, 0.3, 1));
      wheelEl.classList.toggle('hidden-item', wheel.visible === false);
    }
    this.applySteeringMode();
    this.syncLayoutEditorLive();
  }

  /** While the editor is open, mirror the edit layout on the real HUD too. */
  syncLayoutEditorLive() {
    if (!this.editLayout) return;
    const op = clamp(Number(this.editLayout.opacity ?? 0.82), 0.25, 1);
    for (const el of document.querySelectorAll('#touch-layer .ctrl-btn')) {
      const b = this.editLayout.buttons[el.dataset.item];
      if (!b) continue;
      el.style.left = `${b.x}%`;
      el.style.top = `${b.y}%`;
      el.style.width = `${b.size}vmin`;
      el.style.height = `${b.size}vmin`;
      el.style.opacity = String(clamp(op + 0.08, 0.3, 1));
      el.classList.toggle('hidden-item', b.visible === false);
    }
    const mm = this.editLayout.minimap;
    const mmEl = $('mm-item');
    if (mm && mmEl) {
      mmEl.style.left = `${mm.x}%`;
      mmEl.style.top = `${mm.y}%`;
      mmEl.style.width = `${mm.size}vmin`;
      mmEl.style.opacity = String(clamp(op + 0.12, 0.4, 1));
      mmEl.classList.toggle('hidden-item', mm.visible === false);
    }
    const wheel = this.editLayout.wheel;
    const wheelEl = $('steer-wheel');
    if (wheel && wheelEl) {
      wheelEl.style.left = `${wheel.x}%`;
      wheelEl.style.top = `${wheel.y}%`;
      wheelEl.style.width = `${wheel.size}vmin`;
      wheelEl.style.fontSize = `${clamp(wheel.size * 0.085, 2.2, 6)}vmin`;
      wheelEl.style.opacity = String(clamp(op + 0.06, 0.3, 1));
      wheelEl.classList.toggle('hidden-item', wheel.visible === false);
    }
  }

  // ------------------------------------------------------------ layout editor
  _buildLayoutEditor() {
    this.stage = $('layout-stage');
    this.stageTip = this.stage.querySelector('.stage-tip');
    $('layout-close').addEventListener('click', () => this.closeLayoutEditor());
    $('layout-save').addEventListener('click', () => this.saveLayoutEditor());

    $('layout-reset').addEventListener('click', () => {
      const fingers = this.editLayout?.fingers || 3;
      const opacity = this.editLayout?.opacity ?? 0.82;
      this.editLayout = presetLayout(fingers);
      this.editLayout.opacity = opacity;
      this.selectedItem = null;
      this.sound('toggle', 0.7);
      this.renderLayoutEditor();
      this.syncLayoutEditorLive();
    });

    $('finger-preset').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-fingers]');
      if (!b || !this.editLayout) return;
      applyFingerPreset(this.editLayout, Number(b.dataset.fingers));
      this.selectedItem = null;
      this.sound('click', 0.7);
      this.renderLayoutEditor();
      this.syncLayoutEditorLive();
    });

    $('layout-visible').addEventListener('click', () => {
      if (!this.editLayout || !this.selectedItem) return;
      const id = this.selectedItem;
      const item = this._layoutItem(id);
      if (!item) return;
      setItemVisible(this.editLayout, id, item.visible === false);
      this.sound('toggle', 0.7);
      const el = this.stage.querySelector(`.le-item[data-item="${id}"]`);
      if (el) el.classList.toggle('hidden-item', item.visible === false);
      this._updateEditorFooter();
      this.syncLayoutEditorLive();
    });

    $('layout-size').addEventListener('input', (e) => {
      if (!this.editLayout || !this.selectedItem) return;
      const id = this.selectedItem;
      setItemSize(this.editLayout, id, Number(e.target.value));
      this._sizeEditorItem(id);
      this._updateEditorFooter(true);
      this.syncLayoutEditorLive();
    });

    $('layout-opacity').addEventListener('input', (e) => {
      if (!this.editLayout) return;
      this.editLayout.opacity = clamp(Number(e.target.value), 0.25, 1);
      this.syncLayoutEditorLive();
    });

    this.stage.addEventListener('pointerdown', (e) => this._onStageDown(e));
    window.addEventListener('pointermove', (e) => this._onStageMove(e));
    window.addEventListener('pointerup', (e) => this._onStageUp(e));
    window.addEventListener('pointercancel', (e) => this._onStageUp(e));
    window.addEventListener('resize', () => {
      if (this.isOverlayOpen('overlay-layout')) this.renderLayoutEditor();
    });
  }

  openLayoutEditor() {
    this.editLayout = cloneLayout(this.settings.layout);
    this.selectedItem = null;
    this.drag = null;
    this.openOverlay('overlay-layout');
    this.renderLayoutEditor();
    this.syncLayoutEditorLive();
  }

  closeLayoutEditor() {
    const wasOpen = this.isOverlayOpen('overlay-layout');
    if (!wasOpen) return;
    this.editLayout = null;
    this.selectedItem = null;
    this.drag = null;
    this.closeOverlay('overlay-layout');
    this.applyLayout(this.settings.layout);
    this.sound('back', 0.7);
    this.h('onLayoutEditorClosed');
  }

  saveLayoutEditor() {
    if (!this.editLayout) return;
    const next = normalizeLayout(cloneLayout(this.editLayout));
    this.settings.layout = next;
    this.editLayout = null;
    this.selectedItem = null;
    this.drag = null;
    this.persistSettings();
    this.closeOverlay('overlay-layout');
    this.applyLayout(next);
    this.sound('open', 0.8);
    this.h('onLayoutChange', next);
  }

  _vmin() {
    return Math.min(window.innerWidth, window.innerHeight);
  }

  _itemMeta(id) {
    if (id === 'minimap') return { label: MINIMAP_META.label, icon: MINIMAP_META.icon, kind: 'minimap' };
    if (id === 'wheel') return { label: WHEEL_META.label, icon: WHEEL_META.icon, kind: 'wheel' };
    const m = ACTION_META[id];
    return { label: m.label, icon: m.icon, kind: 'button' };
  }

  _layoutItemHtml(id, item, selected) {
    const meta = this._itemMeta(id);
    const vmin = this._vmin();
    const wPx = (item.size / 100) * vmin;
    const isMap = meta.kind === 'minimap';
    const isWheel = meta.kind === 'wheel';
    const hPx = isMap ? wPx * 0.86 : isWheel ? wPx * 0.74 : wPx;
    const font = isMap || isWheel ? Math.max(8, wPx * 0.5) : Math.max(9, wPx * 0.3);
    const hidden = item.visible === false;
    return `<div class="le-item${isMap ? ' le-minimap' : ''}${isWheel ? ' le-wheel' : ''}${selected ? ' selected' : ''}${hidden ? ' hidden-item' : ''}" data-item="${id}"
      style="left:${item.x}%;top:${item.y}%;width:${wPx}px;height:${hPx}px;font-size:${font}px">
      ${icon(meta.icon)}
      <span class="le-name">${escapeHtml(meta.label)}</span>
      <span class="le-handle" data-handle="1">${icon('resize')}</span>
    </div>`;
  }

  renderLayoutEditor() {
    if (!this.editLayout) return;
    const L = this.editLayout;
    const wheelMode = this.settings?.controls?.steering === 'wheel';
    let html = `<div class="stage-tip">Drag any item to move it. Tap to select, then drag the corner handle to resize${wheelMode ? '. The steering wheel replaces the left / right arrow buttons.' : '.'}</div>`;
    for (const id of LAYOUT_ACTIONS) {
      if (wheelMode && (id === 'steerLeft' || id === 'steerRight')) continue;
      html += this._layoutItemHtml(id, L.buttons[id], this.selectedItem === id);
    }
    if (wheelMode) html += this._layoutItemHtml('wheel', L.wheel, this.selectedItem === 'wheel');
    html += this._layoutItemHtml('minimap', L.minimap, this.selectedItem === 'minimap');
    this.stage.innerHTML = html;
    // Finger preset buttons
    for (const b of $('finger-preset').querySelectorAll('button')) {
      b.classList.toggle('active', Number(b.dataset.fingers) === L.fingers);
    }
    $('layout-opacity').value = String(L.opacity);
    const op = Math.round((L.opacity - 0.25) / 0.75 * 100);
    $('layout-opacity').style.setProperty('--fill', `${clamp(op, 0, 100)}%`);
    this._updateEditorFooter();
  }

  _layoutItem(id) {
    if (!this.editLayout) return null;
    if (id === 'minimap') return this.editLayout.minimap;
    if (id === 'wheel') return this.editLayout.wheel;
    return this.editLayout.buttons[id];
  }

  _sizeEditorItem(id) {
    const L = this.editLayout;
    if (!L) return;
    const item = this._layoutItem(id);
    const el = this.stage.querySelector(`.le-item[data-item="${id}"]`);
    if (!el || !item) return;
    const vmin = this._vmin();
    const wPx = (item.size / 100) * vmin;
    const kind = this._itemMeta(id).kind;
    const isMap = kind === 'minimap';
    const isWheel = kind === 'wheel';
    el.style.width = `${wPx}px`;
    el.style.height = `${isMap ? wPx * 0.86 : isWheel ? wPx * 0.74 : wPx}px`;
    el.style.fontSize = `${isMap || isWheel ? Math.max(8, wPx * 0.5) : Math.max(9, wPx * 0.3)}px`;
  }

  _updateEditorFooter(skipSizeSlider = false) {
    if (!this.editLayout) return;
    const L = this.editLayout;
    const id = this.selectedItem;
    const selEl = $('layout-sel');
    const visBtn = $('layout-visible');
    const size = $('layout-size');
    if (!id) {
      selEl.innerHTML = 'Tap an item to edit it';
      visBtn.disabled = true;
      size.disabled = true;
      visBtn.querySelector('use')?.setAttribute('href', '#i-eye');
      visBtn.querySelector('span').textContent = 'Hide';
      return;
    }
    const meta = this._itemMeta(id);
    const item = this._layoutItem(id);
    if (!item) return;
    const hidden = item.visible === false;
    selEl.innerHTML = `Selected: <b>${escapeHtml(meta.label)}</b> · ${Math.round(item.x)}%, ${Math.round(item.y)}% · ${hidden ? 'hidden' : 'visible'}`;
    visBtn.disabled = false;
    visBtn.querySelector('use')?.setAttribute('href', hidden ? '#i-eye' : '#i-eye-off');
    visBtn.querySelector('span').textContent = hidden ? 'Show' : 'Hide';
    size.disabled = false;
    const min = meta.kind === 'minimap' ? 10 : meta.kind === 'wheel' ? 26 : 8;
    const max = meta.kind === 'minimap' ? 34 : meta.kind === 'wheel' ? 70 : 30;
    size.min = String(min);
    size.max = String(max);
    if (!skipSizeSlider) size.value = String(item.size);
    else if (Number(size.value) !== item.size) size.value = String(item.size);
    const f = clamp(((Number(size.value) - min) / (max - min)) * 100, 0, 100);
    size.style.setProperty('--fill', `${f}%`);
  }

  _selectLayoutItem(id) {
    if (this.selectedItem === id) return;
    this.selectedItem = id;
    for (const el of this.stage.querySelectorAll('.le-item')) {
      el.classList.toggle('selected', el.dataset.item === id);
    }
    this._updateEditorFooter();
    this.sound('click', 0.5);
  }

  _onStageDown(e) {
    if (!this.editLayout) return;
    const itemEl = e.target.closest ? e.target.closest('.le-item') : null;
    if (!itemEl) {
      // Tapping empty space clears the selection.
      if (this.selectedItem) {
        this.selectedItem = null;
        for (const el of this.stage.querySelectorAll('.le-item')) el.classList.remove('selected');
        this._updateEditorFooter();
      }
      return;
    }
    e.preventDefault();
    const id = itemEl.dataset.item;
    this._selectLayoutItem(id);
    const item = this._layoutItem(id);
    if (!item) return;
    const rect = this.stage.getBoundingClientRect();
    const isResize = !!(e.target.closest && e.target.closest('[data-handle]'));
    this.drag = {
      id,
      pointerId: e.pointerId,
      mode: isResize ? 'resize' : 'move',
      startX: e.clientX,
      startY: e.clientY,
      x0: item.x,
      y0: item.y,
      size0: item.size,
      rect,
      vmin: this._vmin(),
      el: itemEl,
      moved: false,
    };
    try {
      this.stage.setPointerCapture?.(e.pointerId);
    } catch {
      /* ignore */
    }
  }

  _onStageMove(e) {
    const d = this.drag;
    if (!d || e.pointerId !== d.pointerId || !this.editLayout) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) < 3) return;
    d.moved = true;
    e.preventDefault();
    if (d.mode === 'move') {
      const xPct = d.x0 + (dx / d.rect.width) * 100;
      const yPct = d.y0 + (dy / d.rect.height) * 100;
      setItemPosition(this.editLayout, d.id, xPct, yPct);
      const item = this._layoutItem(d.id);
      if (!item) return;
      d.el.style.left = `${item.x}%`;
      d.el.style.top = `${item.y}%`;
    } else {
      const newSize = d.size0 + ((dx * 0.7 + dy * 0.7) / d.vmin) * 100;
      setItemSize(this.editLayout, d.id, newSize);
      this._sizeEditorItem(d.id);
      this._updateEditorFooter();
    }
    this.syncLayoutEditorLive();
    this._updateEditorFooter();
  }

  _onStageUp(e) {
    if (this.drag && e.pointerId === this.drag.pointerId) this.drag = null;
  }

  // ------------------------------------------------------------- pause/result
  _buildPauseAndResults() {
    $('btn-resume').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.closeOverlay('overlay-pause');
      this.h('onResume');
    });
    $('btn-restart').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.h('onRestart');
    });
    $('btn-recover-pause').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.closeOverlay('overlay-pause');
      this.h('onResume');
      this.h('onRecover');
    });
    $('btn-pause-layout').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.openLayoutEditor();
    });
    $('btn-pause-settings').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.openSettings();
    });
    $('btn-quit').addEventListener('click', () => {
      this.sound('back', 0.7);
      this.closeOverlay('overlay-pause');
      this.h('onQuit');
    });
    $('res-again').addEventListener('click', () => {
      this.sound('open', 0.7);
      this.h('onResultsAgain');
    });
    $('res-garage').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.h('onResultsGarage');
    });
    $('res-home').addEventListener('click', () => {
      this.sound('click', 0.7);
      this.h('onResultsHome');
    });
  }

  openPause(info = {}) {
    if (info.circuitLabel) $('pause-circuit').textContent = info.circuitLabel;
    if (info.modeLabel) $('pause-mode').textContent = info.modeLabel;
    this.closeOverlay('overlay-settings');
    this.openOverlay('overlay-pause');
  }

  isPaused() {
    return this.isOverlayOpen('overlay-pause');
  }

  hidePause() {
    this.closeOverlay('overlay-pause');
  }

  hideResults() {
    this.closeOverlay('overlay-results');
  }

  // ----------------------------------------------------------------- HUD API
  prepareRace(session) {
    const mode = session.mode;
    const meta = MODE_META[mode];
    const solo = mode !== 'gp';
    const posCard = document.querySelector('.hud-pos');
    if (posCard) posCard.classList.toggle('hidden', solo);
    $('hud-mode-tag').textContent = meta.label.toUpperCase();
    $('hud-pos-total').textContent = '/ ' + session.entries.length;
    const total = session.totalLaps;
    $('hud-lap-total').textContent = total === Infinity ? '/ ∞' : '/ ' + total;
    $('hud-target').textContent = mode === 'timeattack' ? `GOLD ${formatTime(session.track.targetLapS)}` : '';
    $('hud-code').textContent = session.player.driver.code;
    const wx = session.weather || { icon: '', short: '', label: '' };
    const ty = (session.player && TYRES[session.player.compound]) || { short: '', color: '' };
    const hw = $('hud-weather');
    if (hw) {
      hw.textContent = `${wx.icon} ${wx.short}`;
      hw.classList.toggle('wet', (wx.wetness || 0) > 0.25);
    }
    const ht = $('hud-tyre');
    if (ht) {
      ht.textContent = `TYRE ${ty.short}`;
      ht.style.setProperty('--tyre-col', ty.color || '#ffd400');
    }
    $('hud-last-lap').textContent = '';
    $('hud-banner').className = 'hud-banner';
    $('hud-toast').className = 'hud-toast';
    $('hud-wrong').classList.remove('show');
    $('hud-bigcount').className = 'hud-bigcount';
    $('hud-flash').classList.remove('hit');
    $('hud-tower').innerHTML = '';
    this.lastTowerSig = '';
    this._hudCache = {};
    this.turnState = { dir: 0, side: 'none', dist: -1, label: '' };
    this.setHudLights(0, false);
    $('mm-turn').classList.add('hidden');
    clearTimeout(this._bannerTimer);
    clearTimeout(this._toastTimer);
    this.applyHudSettings();
  }

  _txt(id, value) {
    if (this._hudCache[id] === value) return;
    this._hudCache[id] = value;
    const el = $(id);
    if (el) el.textContent = value;
  }

  _style(id, prop, value) {
    const key = `style:${id}:${prop}`;
    if (this._hudCache[key] === value) return;
    this._hudCache[key] = value;
    const el = $(id);
    if (el) el.style[prop] = value;
  }

  _cls(id, cls, on) {
    const key = `cls:${id}:${cls}`;
    const v = !!on;
    if (this._hudCache[key] === v) return;
    this._hudCache[key] = v;
    $(id)?.classList.toggle(cls, v);
  }

  /**
   * @param {object} d
   *   { mode, solo, position, gridSize, lap, totalLaps, lapsDone, time, curLap,
   *     bestLap, lastLap, targetLap, speedKmh, gear, rpmPct, ersPct, drsAvailable,
   *     drsActive, boostActive, surface, onKerb, offTrack, wrongWay, lapsFinished,
   *     tower: [{place, code, color, isPlayer, gapText, finished}], turn }
   */
  updateHud(d) {
    this._txt('hud-pos', d.solo ? '1' : String(d.position));
    this._cls('hud-pos', 'p1', !d.solo && d.position === 1);
    this._txt('hud-lap', String(d.lap));
    this._txt('hud-time', formatTime(d.time));
    this._txt('hud-lap-time', formatTime(d.curLap));
    this._txt('hud-best', d.bestLap != null ? formatTime(d.bestLap) : '--:--.---');
    this._txt('hud-last-lap', d.lastLap != null ? `LAST ${formatTime(d.lastLap)}` : '');

    if (d.solo) {
      this._txt('hud-lap-total', d.totalLaps === Infinity ? '/ ∞' : '/ ' + d.totalLaps);
    }

    const ers = clamp(Math.round((d.ersPct ?? 0) * 100), 0, 100);
    this._txt('hud-ers-pct', `${ers}%`);
    this._style('hud-ers-fill', 'width', `${ers}%`);
    this._cls('hud-ers-fill', 'low', false);
    const ersBar = $('hud-ers-fill')?.parentElement;
    if (ersBar) ersBar.classList.toggle('low', ers < 20);

    const drs = $('hud-drs');
    if (drs) {
      drs.classList.toggle('on', !!d.drsActive);
      drs.classList.toggle('avail', !d.drsActive && !!d.drsAvailable);
    }
    this._cls('hud-boost', 'on', !!d.boostActive);

    const surf = d.offTrack ? (d.surface ? d.surface.toUpperCase() : 'OFF TRACK') : d.onKerb ? 'KERB' : 'TRACK';
    this._txt('hud-surface', surf);
    this._cls('hud-surface', 'warn', !!d.offTrack || !!d.onKerb);

    this._txt('hud-speed', String(Math.round(d.speedKmh)));
    const gearEl = $('hud-gear');
    if (gearEl) {
      const g = d.gear === 0 ? 'N' : d.gear === -1 ? 'R' : String(d.gear);
      if (this._hudCache.gear !== g) {
        this._hudCache.gear = g;
        gearEl.textContent = g;
        gearEl.classList.toggle('rev', g === 'R');
      }
    }
    this._style('hud-rpm-fill', 'width', `${clamp(Math.round(d.rpmPct), 0, 100)}%`);

    // Standings tower (only rebuilt when something changes).
    const tower = d.tower || [];
    const parts = [d.mode, d.lapsFinished ?? 0, d.lap ?? 0];
    for (const r of tower) parts.push(`${r.place}|${r.code}|${r.gapText || ''}|${r.finished ? 1 : 0}`);
    const sig = parts.join(';');
    if (sig !== this.lastTowerSig) {
      this.lastTowerSig = sig;
      const towerEl = $('hud-tower');
      if (towerEl) {
        if (!tower.length) towerEl.innerHTML = '';
        else {
          towerEl.innerHTML =
            `<div class="tower-head">${d.solo ? 'LAPS' : 'LIVE ORDER'}</div>` +
            tower
              .map(
                (r) =>
                  `<div class="tower-row${r.isPlayer ? ' player' : ''}${r.finished ? ' finished' : ''}"><span class="t-pos">${r.place}</span><i class="t-bar" style="background:${r.color}"></i><span>${escapeHtml(r.code)}</span><span class="t-gap">${escapeHtml(r.gapText || '')}</span></div>`,
              )
              .join('');
        }
      }
    }

    // Wrong-way warning.
    this._cls('hud-wrong', 'show', !!d.wrongWay);

    // Detailed F1 steering wheel readouts (rotation, gear, speed, shift LEDs).
    this.updateWheelHud(d.steer ?? 0, d.gear, d.speedKmh, d.rpmPct);

    // Upcoming turn cue under the minimap.
    this._updateTurnCue(d.turn, this.settings.hud.showPrediction);
  }

  updateWheelHud(steer = 0, gear = 0, speedKmh = 0, rpmPct = 0) {
    const rot = $('wheel-rot');
    if (rot) {
      const angle = Math.round(clamp(Number(steer) || 0, -1, 1) * 78 * 10) / 10;
      if (this._hudCache.wheelAngle !== angle) {
        this._hudCache.wheelAngle = angle;
        rot.style.transform = `rotate(${angle}deg)`;
      }
    }
    const g = gear === 0 ? 'N' : gear === -1 ? 'R' : String(gear ?? 'N');
    this._txt('wheel-gear', g);
    this._txt('wheel-speed', String(Math.round(Number(speedKmh) || 0)));
    const leds = $('wheel-leds');
    if (leds) {
      const lit = Math.round(clamp(Number(rpmPct) || 0, 0, 100) / 10);
      if (this._hudCache.wheelLeds !== lit) {
        this._hudCache.wheelLeds = lit;
        leds.querySelectorAll('i').forEach((el, i) => {
          el.classList.toggle('on', i < lit);
          el.classList.toggle('red', i >= 7);
        });
      }
    }
    const wheelEl = $('steer-wheel');
    if (wheelEl) {
      const v = String(Math.round(clamp(Number(steer) || 0, -1, 1) * 100) / 100);
      if (this._hudCache.wheelNow !== v) {
        this._hudCache.wheelNow = v;
        wheelEl.setAttribute('aria-valuenow', v);
      }
    }
  }

  _updateTurnCue(ind, show) {
    const wrap = $('mm-turn');
    if (!wrap) return;
    if (!ind || !ind.show || !show) {
      if (!wrap.classList.contains('hidden')) wrap.classList.add('hidden');
      this.turnState = { dir: 0, side: 'none', dist: -1, label: '' };
      return;
    }
    wrap.classList.remove('hidden');
    wrap.classList.toggle('right', ind.side === 'right');
    wrap.classList.toggle('left', ind.side === 'left');
    const distTxt = ind.inCorner ? `${ind.strength}` : ind.dist >= 20 ? `${Math.round(ind.dist / 5) * 5} m` : 'NOW';
    const labelTxt = ind.inCorner ? ind.label : ind.strength.toUpperCase();
    const ts = this.turnState;
    const dirApprox = ind.dir;
    if (ts.dir !== dirApprox || Math.abs(ts.severity - ind.severity) > 0.12) {
      const canvas = $('turn-icon');
      const g = canvas?.getContext('2d');
      if (g) drawTurnIcon(g, canvas.width, canvas.height, ind.side, ind.dir, ind.severity);
      ts.dir = dirApprox;
      ts.severity = ind.severity;
    }
    if (ts.label !== labelTxt) {
      ts.label = labelTxt;
      $('turn-label').textContent = labelTxt;
    }
    if (ts.distTxt !== distTxt) {
      ts.distTxt = distTxt;
      $('turn-dist').textContent = distTxt;
    }
  }

  setHudLights(count, show) {
    const wrap = $('hud-lights');
    if (!wrap) return;
    wrap.classList.toggle('show', !!show);
    wrap.querySelectorAll('i').forEach((el, i) => el.classList.toggle('on', i < count));
  }

  showBigCount(text, tone = '') {
    const el = $('hud-bigcount');
    if (!el) return;
    el.textContent = text;
    el.className = 'hud-bigcount';
    // Force reflow so the animation restarts every time.
    void el.offsetWidth;
    el.className = `hud-bigcount show${tone ? ' ' + tone : ''}`;
  }

  showBanner(kicker, text, sub = '', tone = '', duration = 2300) {
    const el = $('hud-banner');
    if (!el) return;
    $('hud-banner-kicker').textContent = kicker || '';
    $('hud-banner-text').textContent = text || '';
    $('hud-banner-sub').textContent = sub || '';
    el.className = `hud-banner show${tone ? ' ' + tone : ''}`;
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => el.classList.remove('show'), duration);
  }

  showToast(text, duration = 1700) {
    const el = $('hud-toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), duration);
  }

  flashImpact() {
    const el = $('hud-flash');
    if (!el) return;
    el.classList.add('hit');
    setTimeout(() => el.classList.remove('hit'), 70);
  }

  setFps(fps, show) {
    if (!this.fpsEl) {
      this.fpsEl = document.createElement('div');
      this.fpsEl.className = 'hud-fps';
      $('hud')?.appendChild(this.fpsEl);
    }
    this.fpsEl.classList.toggle('hidden', !show);
    if (show) this.fpsEl.textContent = `${Math.round(fps)} FPS`;
  }

  // ---------------------------------------------------------------- results
  openResults(res, ctx = {}) {
    const mode = res.mode;
    const meta = MODE_META[mode];
    const isGP = mode === 'gp';
    $('res-eyebrow').textContent = `${meta.label.toUpperCase()} · ${res.totalLaps} LAP${res.totalLaps > 1 ? 'S' : ''}`;
    $('res-flag').textContent = res.circuitFlag || '🏁';
    $('res-venue-name').textContent = res.circuitName;

    let title;
    if (isGP) {
      title = res.position === 1 ? 'Grand Prix victory!' : res.position <= 3 ? 'On the podium!' : 'Chequered flag';
    } else {
      title = res.medal === 'gold' ? 'Gold medal pace!' : res.medal === 'silver' ? 'Silver medal run' : res.medal === 'bronze' ? 'Bronze medal run' : 'So close — no medal';
    }
    $('res-title').textContent = title;

    // Hero stat cards
    const hero = [];
    if (isGP) {
      hero.push(`<div class="res-card hero-main"><small>FINISHING POSITION</small><b>P${res.position} <span style="font-size:.5em;opacity:.7">/ ${res.gridSize}</span></b></div>`);
      hero.push(`<div class="res-card"><small>TOTAL TIME</small><b>${formatTime(res.totalTime)}</b></div>`);
      hero.push(`<div class="res-card"><small>BEST LAP</small><b>${formatLap(res.bestLap)}</b></div>`);
      hero.push(`<div class="res-card"><small>TOP SPEED</small><b>${res.topSpeedKmh} <span style="font-size:.5em;opacity:.7">KM/H</span></b></div>`);
    } else {
      const m = res.medal ? MEDAL_META[res.medal] : { label: 'No medal', color: '#8e9aaf' };
      hero.push(`<div class="res-card hero-main${res.medal ? ' medal-' + res.medal : ''}"><small>TIME ATTACK MEDAL</small><b>${res.medal ? icon(m.icon, 'ic') + ' ' : ''}${m.label}</b></div>`);
      hero.push(`<div class="res-card"><small>BEST LAP</small><b>${formatLap(res.bestLap)}</b></div>`);
      hero.push(`<div class="res-card"><small>GOLD TARGET</small><b>${formatTime(res.targetLap).replace(/^0:/, '')}</b></div>`);
      hero.push(`<div class="res-card"><small>TOP SPEED</small><b>${res.topSpeedKmh} <span style="font-size:.5em;opacity:.7">KM/H</span></b></div>`);
    }
    $('res-hero').innerHTML = hero.join('');

    // Table
    const tableWrap = document.querySelector('.results-table-wrap');
    const body = document.querySelector('.results-body');
    if (isGP) {
      tableWrap.style.display = '';
      body.classList.remove('single');
      const rows = res.standings
        .map((r) => {
          const timeTxt = r.place === 1 ? formatTime(r.time) : formatGap(r.gapToWinner);
          return `<tr class="${r.isPlayer ? 'player' : ''}${r.isTeammate ? ' teammate' : ''}">
            <td class="r-pos${r.place === 1 ? ' p1' : ''}">${r.place}</td>
            <td><span class="r-driver"><i class="r-bar" style="background:${r.color}"></i><span class="r-code">${escapeHtml(r.code)}</span> ${escapeHtml(r.name)}${r.isTeammate ? ' <span class="r-mate">TEAM-MATE</span>' : ''}</span></td>
            <td>${escapeHtml(r.team)}</td>
            <td>${r.finished ? timeTxt : `${formatTime(r.time)}*`}</td>
            <td>${r.bestLap != null ? formatLap(r.bestLap) : '—'}</td>
          </tr>`;
        })
        .join('');
      $('res-table').innerHTML = `<thead><tr><th>Pos</th><th>Driver</th><th>Team</th><th>Time</th><th>Best lap</th></tr></thead><tbody>${rows}</tbody>`;
    } else {
      tableWrap.style.display = 'none';
      body.classList.add('single');
      $('res-table').innerHTML = '';
    }

    // Side: lap list + medal targets / PB chips
    const bestLap = res.bestLap;
    const lapsHtml = res.laps
      .map((t, i) => `<div class="res-lap-row${t === bestLap ? ' best' : ''}"><span>Lap ${i + 1}</span><b>${formatLap(t)}</b></div>`)
      .join('');
    let sideHtml = `<div class="res-laps"><h4>YOUR LAPS</h4>${lapsHtml || '<div class="res-lap-row"><span>—</span><b>—</b></div>'}</div>`;
    const chips = [];
    if (!isGP) {
      const tg = medalTargets({ targetLapS: res.targetLap });
      const got = bestLap;
      const med = [
        ['gold', 'Gold', tg.gold],
        ['silver', 'Silver', tg.silver],
        ['bronze', 'Bronze', tg.bronze],
      ];
      const rows = med
        .map(([k, label, t]) => `<div class="res-lap-row${got != null && got <= t ? ' best' : ''}"><span>${label}${got != null && got <= t ? ' ✓' : ''}</span><b>${formatTime(t)}</b></div>`)
        .join('');
      sideHtml += `<div class="res-laps"><h4>MEDAL TARGETS</h4>${rows}</div>`;
    }
    if (ctx.newBest) chips.push(`<span class="medal-chip gold">${icon('sparkles')} New personal best</span>`);
    if (ctx.prevBest != null && !ctx.newBest) chips.push(`<span class="medal-chip">Previous best ${formatLap(ctx.prevBest)}</span>`);
    chips.push(`<span class="medal-chip">${icon('gauge')} Top ${res.topSpeedKmh} km/h</span>`);
    if (res.weatherLabel) {
      chips.push(`<span class="medal-chip">${res.weatherIcon || ''} ${escapeHtml(res.weatherLabel)}${res.wetness > 0.2 ? ' · wet track' : ''}</span>`);
    }
    if (res.tyreLabel) {
      chips.push(`<span class="medal-chip"><i class="tyre-dot" style="background:${res.tyreColor || '#ffd400'}"></i> ${escapeHtml(res.tyreLabel)} tyres</span>`);
    }
    if (res.teammate) {
      const tm = res.teammate;
      chips.push(`<span class="medal-chip teammate-chip">${icon('trophy')} Team-mate ${escapeHtml(tm.code)}: P${tm.place}${tm.bestLap != null ? ' · ' + formatLap(tm.bestLap) : ''}</span>`);
    }
    if (res.medal) chips.push(`<span class="medal-chip ${res.medal}">${icon(MEDAL_META[res.medal].icon)} ${MEDAL_META[res.medal].label} medal</span>`);
    sideHtml += `<div class="res-extra">${chips.join('')}</div>`;
    $('res-side').innerHTML = sideHtml;
    this.hidePause();
    this.openOverlay('overlay-results');
    this.h('onResultsShown', res);
  }
}
