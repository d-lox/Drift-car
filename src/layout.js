// Customisable touch control layout (battle-royale style HUD editor).
//
// Every on-screen driving button has a position (x, y as % of the viewport,
// the button's centre), a size (diameter in vmin) and a visibility flag. The
// minimap and the optional F1 steering wheel are layout items too, so they can
// be moved and resized anywhere.

export const LAYOUT_ACTIONS = ['steerLeft', 'steerRight', 'throttle', 'brake', 'boost', 'drs'];

export const ACTION_META = {
  steerLeft: { label: 'Steer Left', icon: 'steer-left', group: 'steer' },
  steerRight: { label: 'Steer Right', icon: 'steer-right', group: 'steer' },
  throttle: { label: 'Throttle', icon: 'throttle', group: 'drive' },
  brake: { label: 'Brake', icon: 'brake', group: 'drive' },
  boost: { label: 'ERS Boost', icon: 'bolt', group: 'ers' },
  drs: { label: 'DRS', icon: 'wing', group: 'ers' },
};

export const MINIMAP_META = { label: 'Minimap', icon: 'map' };
export const WHEEL_META = { label: 'Steering wheel', icon: 'wheel' };

const PRESETS = {
  2: {
    steerLeft: { x: 9, y: 72, size: 20, visible: true },
    steerRight: { x: 28, y: 72, size: 20, visible: true },
    throttle: { x: 89, y: 70, size: 22, visible: true },
    brake: { x: 70, y: 76, size: 18, visible: true },
    boost: { x: 86, y: 45, size: 13, visible: false },
    drs: { x: 70, y: 45, size: 11, visible: false },
  },
  3: {
    steerLeft: { x: 9, y: 74, size: 19, visible: true },
    steerRight: { x: 27, y: 74, size: 19, visible: true },
    throttle: { x: 90, y: 72, size: 21, visible: true },
    brake: { x: 71, y: 78, size: 17, visible: true },
    boost: { x: 86, y: 46, size: 13, visible: true },
    drs: { x: 71, y: 46, size: 10, visible: false },
  },
  4: {
    steerLeft: { x: 8, y: 74, size: 18, visible: true },
    steerRight: { x: 25, y: 74, size: 18, visible: true },
    throttle: { x: 92, y: 76, size: 19, visible: true },
    brake: { x: 75, y: 82, size: 16, visible: true },
    boost: { x: 88, y: 50, size: 13, visible: true },
    drs: { x: 73, y: 52, size: 11, visible: true },
  },
};

export const MINIMAP_DEFAULT = { x: 91, y: 27, size: 17, visible: true };
export const WHEEL_DEFAULT = { x: 20, y: 68, size: 46, visible: true };

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

const num = (v, fallback) => {
  if (v === null || v === undefined || v === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const flag = (v, fallback = true) => {
  if (v === undefined) return fallback;
  return v !== false && v !== 0 && v !== 'false';
};

export function clampButton(btn, fallback = { x: 50, y: 75, size: 16 }) {
  const b = btn || {};
  return {
    x: clamp(num(b.x, fallback.x), 5, 95),
    y: clamp(num(b.y, fallback.y), 8, 95),
    size: clamp(num(b.size, fallback.size), 8, 30),
    visible: flag(b.visible, true),
  };
}

export function clampWheel(btn, fallback = WHEEL_DEFAULT) {
  const b = btn || {};
  return {
    x: clamp(num(b.x, fallback.x), 10, 90),
    y: clamp(num(b.y, fallback.y), 24, 92),
    size: clamp(num(b.size, fallback.size), 26, 70),
    visible: flag(b.visible, true),
  };
}

export function presetLayout(fingers = 3) {
  const n = PRESETS[fingers] ? Number(fingers) : 3;
  const base = PRESETS[n];
  const buttons = {};
  for (const id of LAYOUT_ACTIONS) buttons[id] = { ...base[id] };
  return {
    fingers: n,
    opacity: 0.82,
    buttons,
    minimap: { ...MINIMAP_DEFAULT },
    wheel: { ...WHEEL_DEFAULT },
  };
}

export function defaultLayout() {
  return presetLayout(3);
}

/** Merge a stored layout over defaults so older saves keep working. */
export function normalizeLayout(saved) {
  const base = presetLayout(saved && saved.fingers ? saved.fingers : 3);
  if (!saved || typeof saved !== 'object') return base;
  const out = {
    fingers: [2, 3, 4].includes(Number(saved.fingers)) ? Number(saved.fingers) : base.fingers,
    opacity: clamp(num(saved.opacity, base.opacity), 0.25, 1),
    buttons: {},
    minimap: { ...MINIMAP_DEFAULT },
    wheel: { ...WHEEL_DEFAULT },
  };
  for (const id of LAYOUT_ACTIONS) {
    const s = saved.buttons && saved.buttons[id];
    const fallback = base.buttons[id];
    if (!s || typeof s !== 'object') {
      out.buttons[id] = { ...fallback };
      continue;
    }
    const merged = {
      x: num(s.x, fallback.x),
      y: num(s.y, fallback.y),
      size: num(s.size, fallback.size),
      visible: s.visible === undefined ? fallback.visible : flag(s.visible, fallback.visible),
    };
    out.buttons[id] = clampButton(merged, fallback);
  }
  if (saved.minimap && typeof saved.minimap === 'object') {
    const m = saved.minimap;
    out.minimap = {
      x: clamp(num(m.x, MINIMAP_DEFAULT.x), 6, 94),
      y: clamp(num(m.y, MINIMAP_DEFAULT.y), 10, 92),
      size: clamp(num(m.size, MINIMAP_DEFAULT.size), 10, 34),
      visible: flag(m.visible, true),
    };
  }
  if (saved.wheel && typeof saved.wheel === 'object') {
    out.wheel = clampWheel(saved.wheel, WHEEL_DEFAULT);
  }
  return out;
}

export function cloneLayout(layout) {
  return JSON.parse(JSON.stringify(layout));
}

/** Position (in px) of a layout item on a viewport of vw x vh CSS pixels. */
export function itemRect(item, vmin, kind, scale = 1) {
  const size = item.size * scale;
  if (kind === 'minimap') {
    const w = (size * vmin) / 100;
    const h = w * 0.82;
    return { x: item.x, y: item.y, w, h, size };
  }
  if (kind === 'wheel') {
    const w = (size * vmin) / 100;
    return { x: item.x, y: item.y, w, h: w * 0.74, size };
  }
  const d = (size * vmin) / 100;
  return { x: item.x, y: item.y, w: d, h: d, size };
}

export function setItemPosition(layout, id, xPct, yPct) {
  if (id === 'minimap') {
    layout.minimap.x = clamp(xPct, 6, 94);
    layout.minimap.y = clamp(yPct, 10, 92);
  } else if (id === 'wheel') {
    layout.wheel.x = clamp(xPct, 10, 90);
    layout.wheel.y = clamp(yPct, 24, 92);
  } else if (layout.buttons[id]) {
    layout.buttons[id].x = clamp(xPct, 5, 95);
    layout.buttons[id].y = clamp(yPct, 8, 95);
  }
  return layout;
}

export function setItemSize(layout, id, size) {
  if (id === 'minimap') layout.minimap.size = clamp(size, 10, 34);
  else if (id === 'wheel') layout.wheel.size = clamp(size, 26, 70);
  else if (layout.buttons[id]) layout.buttons[id].size = clamp(size, 8, 30);
  return layout;
}

export function setItemVisible(layout, id, visible) {
  if (id === 'minimap') layout.minimap.visible = !!visible;
  else if (id === 'wheel') layout.wheel.visible = !!visible;
  else if (layout.buttons[id]) layout.buttons[id].visible = !!visible;
  return layout;
}

/** Apply a finger-count preset to the buttons while keeping opacity/minimap. */
export function applyFingerPreset(layout, fingers) {
  const preset = presetLayout(fingers);
  layout.fingers = preset.fingers;
  layout.buttons = preset.buttons;
  return layout;
}
