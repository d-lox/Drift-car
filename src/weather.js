// Weather and tyre compounds for Apex GP.
//
// Pure game logic (no DOM / Three.js) so both the headless race simulation and
// the renderer/audio layers can share the exact same numbers.
//
//  * Weather changes how much grip the track offers, how fast the AI dares to
//    drive, how heavy the rain looks and how dark/foggy the sky becomes.
//  * Tyres are a trade-off: softs are quick in the dry but poor in the wet,
//    wets are the opposite, and the "auto" option picks the sensible compound
//    for the current conditions.

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashString(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** All supported weather conditions. `wetness` is 0 (dry) .. 1 (standing water). */
export const WEATHERS = {
  clear: {
    id: 'clear',
    label: 'Clear',
    short: 'DRY',
    icon: '☀',
    wetness: 0,
    trackGrip: 1.0,
    aiPace: 1.0,
    rain: 0,
    fog: 0,
    cloud: 0,
    wind: 0.2,
    desc: 'Dry track, full grip and maximum visibility.',
  },
  cloudy: {
    id: 'cloudy',
    label: 'Cloudy',
    short: 'CLOUDY',
    icon: '☁',
    wetness: 0,
    trackGrip: 0.995,
    aiPace: 0.995,
    rain: 0,
    fog: 0.06,
    cloud: 0.55,
    wind: 0.35,
    desc: 'Overcast and cooler — dry grip with a grey sky.',
  },
  fog: {
    id: 'fog',
    label: 'Foggy',
    short: 'FOG',
    icon: '🌫',
    wetness: 0.16,
    trackGrip: 0.95,
    aiPace: 0.92,
    rain: 0,
    fog: 0.8,
    cloud: 0.7,
    wind: 0.1,
    desc: 'Thick mist cuts visibility and leaves a damp track.',
  },
  light_rain: {
    id: 'light_rain',
    label: 'Light rain',
    short: 'LIGHT RAIN',
    icon: '🌦',
    wetness: 0.55,
    trackGrip: 0.88,
    aiPace: 0.94,
    rain: 0.45,
    fog: 0.35,
    cloud: 0.75,
    wind: 0.4,
    desc: 'A damp, greasy track — wets or intermediates are ideal.',
  },
  heavy_rain: {
    id: 'heavy_rain',
    label: 'Heavy rain',
    short: 'HEAVY RAIN',
    icon: '🌧',
    wetness: 0.85,
    trackGrip: 0.79,
    aiPace: 0.86,
    rain: 0.82,
    fog: 0.5,
    cloud: 0.92,
    wind: 0.6,
    desc: 'Standing water, long braking zones and big sprays. Full wets.',
  },
  storm: {
    id: 'storm',
    label: 'Thunderstorm',
    short: 'STORM',
    icon: '⛈',
    wetness: 1.0,
    trackGrip: 0.72,
    aiPace: 0.79,
    rain: 1.0,
    fog: 0.66,
    cloud: 1.0,
    wind: 0.9,
    desc: 'Torrential rain and poor visibility. Survival mode on full wets.',
  },
};

export const WEATHER_ORDER = ['clear', 'cloudy', 'fog', 'light_rain', 'heavy_rain', 'storm'];
export const WEATHER_SETTINGS = ['auto', ...WEATHER_ORDER];

/** Tyre compounds. Grip values are relative multipliers on top of track grip. */
export const TYRES = {
  soft: {
    id: 'soft',
    label: 'Soft',
    short: 'S',
    color: '#ff2d3f',
    dryGrip: 1.045,
    wetGrip: 0.68,
    wear: 1.6,
    paceDry: 1.012,
    paceWet: 0.87,
    desc: 'Quickest in the dry, wears fastest and struggles in rain.',
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    short: 'M',
    color: '#ffd400',
    dryGrip: 1.0,
    wetGrip: 0.72,
    wear: 1.0,
    paceDry: 1.0,
    paceWet: 0.9,
    desc: 'The balanced all-rounder for dry races.',
  },
  hard: {
    id: 'hard',
    label: 'Hard',
    short: 'H',
    color: '#e9edf2',
    dryGrip: 0.968,
    wetGrip: 0.64,
    wear: 0.55,
    paceDry: 0.988,
    paceWet: 0.86,
    desc: 'A touch slower in the dry, but durable and predictable. Very slippery in rain.',
  },
  intermediate: {
    id: 'intermediate',
    label: 'Intermediate',
    short: 'I',
    color: '#35d07f',
    dryGrip: 0.9,
    wetGrip: 1.03,
    wear: 0.9,
    paceDry: 0.93,
    paceWet: 1.0,
    desc: 'Damp-track specialist — good in light rain, overheats on a dry track.',
  },
  wet: {
    id: 'wet',
    label: 'Wet',
    short: 'W',
    color: '#3b9cff',
    dryGrip: 0.78,
    wetGrip: 1.06,
    wear: 0.8,
    paceDry: 0.84,
    paceWet: 1.015,
    desc: 'Treaded full wet — essential in heavy rain and storms.',
  },
};

export const TYRE_ORDER = ['soft', 'medium', 'hard', 'intermediate', 'wet'];
export const TYRE_SETTINGS = ['auto', ...TYRE_ORDER];

/** Circuits where changeable weather is part of the character of the venue. */
export const WET_PRONE = new Set([
  'be-1925', // Spa
  'gb-1948', // Silverstone
  'jp-1962', // Suzuka
  'nl-1948', // Zandvoort
  'br-1940', // Interlagos
  'my-1999', // Sepang
  'de-1927', // Nürburgring
  'de-1932', // Hockenheim
  'fr-1960', // Magny-Cours
  'us-1956', // Watkins Glen
  'ca-1978', // Montreal
  'pt-1972', // Estoril
  'pt-2008', // Algarve
  'fr-1969', // Paul Ricard
  'it-1914', // Mugello
  'cn-2004', // Shanghai
]);

/** Deterministic weather for a circuit when the player leaves it on "auto". */
export function resolveWeather(circuit, setting = 'auto', seed = 1) {
  if (WEATHERS[setting]) return WEATHERS[setting];
  const id = circuit && circuit.id ? circuit.id : 'unknown';
  const rng = mulberry32(hashString(`${id}|${seed}|weather`));
  const r = rng();
  const wetProne = WET_PRONE.has(id);
  if (wetProne) {
    if (r < 0.28) return WEATHERS.clear;
    if (r < 0.5) return WEATHERS.cloudy;
    if (r < 0.56) return WEATHERS.fog;
    if (r < 0.78) return WEATHERS.light_rain;
    if (r < 0.95) return WEATHERS.heavy_rain;
    return WEATHERS.storm;
  }
  if (r < 0.58) return WEATHERS.clear;
  if (r < 0.85) return WEATHERS.cloudy;
  if (r < 0.9) return WEATHERS.fog;
  if (r < 0.965) return WEATHERS.light_rain;
  if (r < 0.995) return WEATHERS.heavy_rain;
  return WEATHERS.storm;
}

/** The compound the team would fit automatically for the given weather. */
export function bestTyre(weather) {
  const wet = weather ? weather.wetness : 0;
  if (wet >= 0.72) return 'wet';
  if (wet >= 0.22) return 'intermediate';
  return 'medium';
}

/** Resolve the player's tyre setting ('auto' or a compound id) for the weather. */
export function resolveTyre(setting, weather) {
  if (TYRES[setting]) return TYRES[setting];
  return TYRES[bestTyre(weather)];
}

/** Grip multiplier passed to the physics step: weather x compound x wear. */
export function tyreGrip(weather, compound, ageKm = 0) {
  const wet = clamp(Number(weather?.wetness ?? 0), 0, 1);
  const comp = typeof compound === 'string' ? TYRES[compound] || TYRES.medium : compound || TYRES.medium;
  const compGrip = comp.dryGrip + (comp.wetGrip - comp.dryGrip) * wet;
  // Gentle stint wear: softs lose a few percent over a long run, hards barely move.
  const wearLoss = Math.min(0.035, Math.max(0, ageKm) * comp.wear * 0.0005);
  return Math.max(0.35, Number(weather?.trackGrip ?? 1) * compGrip * (1 - wearLoss));
}

/** Relative pace multiplier for an AI driver on this compound in this weather. */
export function compoundPace(compound, weather) {
  const wet = clamp(Number(weather?.wetness ?? 0), 0, 1);
  const comp = typeof compound === 'string' ? TYRES[compound] || TYRES.medium : compound || TYRES.medium;
  return comp.paceDry + (comp.paceWet - comp.paceDry) * wet;
}

/** Labels + metadata for the UI (settings rows, home chips, results). */
export function weatherLabel(setting) {
  if (setting === 'auto') return 'Auto';
  return WEATHERS[setting]?.label || 'Auto';
}

export function tyreLabel(setting) {
  if (setting === 'auto') return 'Auto';
  return TYRES[setting]?.label || 'Auto';
}
