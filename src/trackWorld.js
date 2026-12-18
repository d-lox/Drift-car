// Procedural 3D world for any Apex GP circuit: sculpted track ribbon with
// kerbs, runoffs and barriers, terrain skirt, themed scenery (trees, rocks,
// grandstands, pit building, city blocks), start gantry with working lights
// and a day / golden hour / night sky. Built with THREE + MeshBuilder.

import * as THREE from 'three';
import { MeshBuilder, composeMatrix } from './meshBuilder.js';
import { buildLandmarks, LANDMARK_CYL, LANDMARK_SPH } from './landmarks.js';

const ICO = new THREE.IcosahedronGeometry(1, 0);
const CONE = new THREE.ConeGeometry(1, 1, 6);
const TYRE_CYL = new THREE.CylinderGeometry(0.42, 0.42, 0.26, 10);
const TOWER_WHEEL = new THREE.TorusGeometry(1, 0.06, 6, 28);
const UNIT_CYL = new THREE.CylinderGeometry(1, 1, 1, 12);
const UNIT_SPH = new THREE.SphereGeometry(1, 12, 8);
const FLAG_COLS = ['#ff2d3f', '#1f3fd6', '#ffd400', '#00c2b2', '#ff7a00', '#6b2bd9', '#f4f6f8'];

const PALETTES = {
  park: { skyTop: '#2a78d4', skyHorizon: '#bfe1f3', sun: '#fff2d8', hemiSky: '#e0f0ff', hemiGround: '#6b7c58', sunI: 2.2, hemiI: 1.35, grassA: '#4d9a45', grassB: '#40893d', runoff: 'grass', barrier: '#cbd0d8', stripe: '#e23345', tree: 'oak', density: 0.95, buildings: 0, stand: 1, water: '#1c9cc0' },
  forest: { skyTop: '#2368c2', skyHorizon: '#b6d6ea', sun: '#ffeccf', hemiSky: '#cfe6ff', hemiGround: '#3f4f38', sunI: 2.0, hemiI: 1.3, grassA: '#2f7438', grassB: '#266430', runoff: 'grass', barrier: '#c4c9d1', stripe: '#ffd23f', tree: 'pine', density: 1.45, buildings: 0, stand: 1, water: '#1d7f95' },
  coast: { skyTop: '#1d7ce0', skyHorizon: '#c5ebf8', sun: '#fff4dd', hemiSky: '#e6f6ff', hemiGround: '#8a8f6f', sunI: 2.4, hemiI: 1.4, grassA: '#62a84c', grassB: '#549843', runoff: 'concrete', barrier: '#e0e4e9', stripe: '#0a84ff', tree: 'oak', density: 0.75, buildings: 0, stand: 1, water: '#1aa2c8' },
  alpine: { skyTop: '#2360bb', skyHorizon: '#cfe3f4', sun: '#fff0d0', hemiSky: '#d9ecff', hemiGround: '#5a6a4f', sunI: 2.1, hemiI: 1.3, grassA: '#5f914b', grassB: '#4f8040', runoff: 'grass', barrier: '#c9ced6', stripe: '#e63946', tree: 'pine', density: 1.35, buildings: 0, stand: 1, rocks: true, water: '#1b7c9a' },
  desert: { skyTop: '#2c72c8', skyHorizon: '#f0dfc0', sun: '#fff0c8', hemiSky: '#e9f1ff', hemiGround: '#a68a5d', sunI: 2.3, hemiI: 1.3, grassA: '#cba569', grassB: '#be9659', runoff: 'gravel', barrier: '#e4e6ea', stripe: '#f25c2a', tree: 'palm', density: 0.5, buildings: 0, stand: 1, rocks: true, water: '#1a94b4' },
  modern: { skyTop: '#2a7bdb', skyHorizon: '#c2e1f3', sun: '#fff3dc', hemiSky: '#e2f2ff', hemiGround: '#6c7c5c', sunI: 2.3, hemiI: 1.35, grassA: '#4b9b46', grassB: '#3f893d', runoff: 'concrete', barrier: '#d8dce1', stripe: '#e63946', tree: 'mixed', density: 0.7, buildings: 0, stand: 1, water: '#1c9cc0' },
  city: { skyTop: '#2c75cf', skyHorizon: '#c8e1f1', sun: '#fff1d6', hemiSky: '#e2f1ff', hemiGround: '#6d6f74', sunI: 2.2, hemiI: 1.35, grassA: '#777d86', grassB: '#6a7078', runoff: 'concrete', barrier: '#eef0f3', stripe: '#e63946', tree: 'palm', density: 0.22, buildings: 1, stand: 0, water: '#1a8fb5' },
  urban: { skyTop: '#2c75cf', skyHorizon: '#c8e1f1', sun: '#fff1d6', hemiSky: '#e2f1ff', hemiGround: '#6d6f74', sunI: 2.2, hemiI: 1.35, grassA: '#777d86', grassB: '#6a7078', runoff: 'concrete', barrier: '#eef0f3', stripe: '#e63946', tree: 'palm', density: 0.22, buildings: 1, stand: 0, water: '#1a8fb5' },
};
PALETTES.city = { ...PALETTES.city };
PALETTES.urban = { ...PALETTES.city };

// Per-venue identity: correct vegetation and landmark set for the real
// location, while every model remains original procedural geometry.
const VENUES = {
  'cn-2004': { tree: 'oak', density: 0.9, buildings: 0.42, landmark: 'shanghai', stand: 1 },
  'bh-2002': { tree: 'palm', density: 0.32, buildings: 0, landmark: 'bahrain' },
  'sg-2008': { tree: 'palm', density: 0.35, buildings: 1, landmark: 'singapore' },
  'gb-1948': { tree: 'oak', density: 1.3, buildings: 0.04, landmark: 'silverstone' },
  'be-1925': { tree: 'pine', density: 1.7, buildings: 0.08, landmark: 'spa' },
  'jp-1962': { tree: 'mixed', density: 1.5, buildings: 0.05, landmark: 'suzuka' },
  'it-1922': { tree: 'oak', density: 1.35, buildings: 0.05, landmark: 'monza' },
  'us-2023': { tree: 'palm', density: 0.22, buildings: 1, landmark: 'vegas' },
  'ae-2009': { tree: 'palm', density: 0.36, buildings: 0.8, landmark: 'yas', waterColor: '#168fc0' },
  'mx-1962': { tree: 'oak', density: 0.75, buildings: 0.22, landmark: 'mexico' },
  'au-1953': { tree: 'oak', density: 1.05, buildings: 0.18, landmark: 'albert', waterColor: '#1c9cc4' },
  'ca-1978': { tree: 'oak', density: 1.05, buildings: 0.12, landmark: 'montreal', waterColor: '#1a9cc0' },
  'br-1940': { tree: 'oak', density: 1.1, buildings: 0.32, landmark: 'interlagos' },
  'at-1969': { tree: 'pine', density: 1.5, buildings: 0.04, landmark: 'spielberg' },
  'es-1991': { tree: 'oak', density: 1.0, buildings: 0.04, landmark: 'catalunya' },
  'us-2012': { tree: 'oak', density: 0.95, buildings: 0.08, landmark: 'cota' },
  'nl-1948': { tree: 'dune', density: 0.6, buildings: 0.05, landmark: 'zandvoort' },
  'it-1953': { tree: 'oak', density: 1.15, buildings: 0.12, landmark: 'imola' },
  'it-1914': { tree: 'pine', density: 1.45, buildings: 0.02, landmark: 'mugello' },
  'de-1927': { tree: 'pine', density: 1.6, buildings: 0.05, landmark: 'nurburgring' },
  'de-1932': { tree: 'pine', density: 1.3, buildings: 0.15, landmark: 'hockenheim' },
  'hu-1986': { tree: 'oak', density: 1.0, buildings: 0.04, landmark: 'hungaroring' },
  'es-2026': { tree: 'oak', density: 0.3, landmark: 'madring' },
  'my-1999': { tree: 'palm', density: 0.85, buildings: 0.22, landmark: 'sepang' },
  'br-1977': { tree: 'palm', density: 0.5, buildings: 0.45, landmark: 'jacarepagua', waterColor: '#1aa2c8' },
  'pt-2008': { tree: 'oak', density: 0.9, buildings: 0.08, landmark: 'portimao' },
  'ar-1952': { tree: 'oak', density: 1.0, buildings: 0.3, landmark: 'argentina' },
  'pt-1972': { tree: 'oak', density: 0.85, buildings: 0.35, landmark: 'estoril', waterColor: '#1a94bd' },
  'fr-1969': { tree: 'pine', density: 0.85, buildings: 0.03, landmark: 'ricard' },
  'fr-1960': { tree: 'oak', density: 1.15, buildings: 0.05, landmark: 'reims' },
  'tr-2005': { tree: 'oak', density: 0.95, buildings: 0.18, landmark: 'istanbul' },
  'za-1961': { tree: 'oak', density: 0.85, buildings: 0.12, landmark: 'kyalami' },
  'ru-2014': { tree: 'palm', density: 0.5, buildings: 0.22, landmark: 'sochi' },
  'us-1956': { tree: 'pine', density: 1.25, buildings: 0.08, landmark: 'watkins' },
  'us-1909': { tree: 'oak', density: 0.9, buildings: 0.1, landmark: 'indy' },
  'mc-1929': { tree: 'palm', density: 0.3, buildings: 1, landmark: 'monaco', waterColor: '#168fc0', palette: ['#f2d6b3', '#e9b8a3', '#f4e6cf', '#e7c18e', '#f6ddc9', '#dfb4b0'] },
  'us-2022': { tree: 'palm', density: 0.7, buildings: 0.5, landmark: 'miami', palette: ['#ff9bb5', '#8fe3cf', '#ffe6ad', '#9fd0ff', '#ffb38a', '#f7c6e0'] },
  'sa-2021': { tree: 'palm', density: 0.3, buildings: 0.85, landmark: 'jeddah', waterColor: '#1a94bd', palette: ['#d7dde5', '#e7e2d8', '#bcc7d4', '#cfd8e2', '#f0ede6'] },
  'az-2016': { tree: 'palm', density: 0.26, buildings: 1, landmark: 'baku', palette: ['#cdb58f', '#d9c39c', '#bfa67e', '#c9b28c'] },
  'qa-2004': { tree: 'palm', density: 0.28, buildings: 0.05, landmark: 'lusail', palette: ['#d9c7a6', '#c9b48f', '#e2d3b5', '#b8c2cc'] },
};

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

/** Compose the full colour/mood look for a circuit entry. */
export function lookFor(entry, weather = null) {
  const base = PALETTES[entry.theme] || PALETTES.park;
  const p = { ...base };
  const venue = VENUES[entry.id] || {};
  if (venue.tree) p.tree = venue.tree;
  if (venue.density != null) p.density = venue.density;
  if (venue.buildings != null) p.buildings = venue.buildings;
  if (venue.stand != null) p.stand = venue.stand;
  if (venue.waterColor) p.water = venue.waterColor;
  const runner = entry.ground === 'sand' ? 'gravel' : entry.ground === 'urban' ? 'concrete' : base.runoff;
  const night = entry.time === 'night';
  const golden = entry.time === 'golden';

  let fogColor = p.skyHorizon;
  let fogNear = 140;
  let fogFar = 640;
  let exposure = 1.05;
  let stars = 0;
  let sunDir = [0.45, 0.55, 0.7];
  let sunColor = p.sun;
  let skyTop = p.skyTop;
  let skyHorizon = p.skyHorizon;
  let sunI = p.sunI;
  let hemiI = p.hemiI;
  let hemiSky = p.hemiSky;
  let hemiGround = p.hemiGround;
  let grassA = p.grassA;
  let grassB = p.grassB;
  let road = '#31353c';
  let roadLine = '#eef1f4';
  let kerbA = '#e3263b';
  let kerbB = '#f3f5f7';
  let barrier = p.barrier;
  let stripe = p.stripe;
  let runoffColor = runner === 'grass' ? grassB : runner === 'gravel' ? '#c8a468' : '#868c96';
  let waterColor = p.water;
  let windowLit = false;

  if (golden) {
    skyTop = '#2559b0';
    skyHorizon = '#ffd19a';
    sunColor = '#ffb469';
    sunI = 2.6;
    hemiSky = '#ffe4c4';
    hemiGround = '#5d594c';
    fogColor = '#f3d0a6';
    fogNear = 110;
    fogFar = 580;
    stars = 0.08;
    exposure = 1.06;
    grassA = shiftWarm(grassA);
    grassB = shiftWarm(grassB);
    barrier = '#e9e2d6';
  }
  if (night) {
    skyTop = '#030616';
    skyHorizon = entry.neon ? '#1a2454' : '#14214a';
    sunColor = '#9fbcff';
    sunDir = [0.25, 0.6, 0.4];
    sunI = 1.25;
    hemiSky = '#5a78c8';
    hemiGround = '#12182a';
    hemiI = 1.0;
    fogColor = '#0a1226';
    fogNear = 55;
    fogFar = 470;
    stars = 1;
    exposure = 1.3;
    road = '#232733';
    roadLine = '#c8d2e0';
    grassA = entry.ground === 'sand' ? '#5d5070' : '#1f3a30';
    grassB = entry.ground === 'sand' ? '#544868' : '#183026';
    runoffColor = runner === 'gravel' ? '#6f5c52' : '#343b4d';
    barrier = '#6b7691';
    stripe = entry.neon ? '#20e3ff' : '#ff3b5c';
    kerbA = '#d81f3a';
    kerbB = '#e8ecf2';
    waterColor = '#0c2d4a';
    windowLit = true;
  }
  if (entry.moody) {
    sunI *= 0.82;
    hemiI *= 0.9;
    fogFar *= 0.85;
    grassA = '#396a3c';
    grassB = '#2e5a34';
  }
  // Weather: overcast greys, rain-darkened tarmac and a shorter fog range.
  const wetness = weather ? Math.max(0, Math.min(1, Number(weather.wetness) || 0)) : 0;
  const cloud = weather ? Math.max(0, Math.min(1, Number(weather.cloud) || 0)) : 0;
  const fogAmt = weather ? Math.max(0, Math.min(1, Number(weather.fog) || 0)) : 0;
  const rainAmt = weather ? Math.max(0, Math.min(1, Number(weather.rain) || 0)) : 0;
  if (weather) {
    const grey = cloud * 0.55 + rainAmt * 0.15;
    skyTop = mixHex(skyTop, night ? '#111827' : '#5c6b80', grey);
    skyHorizon = mixHex(skyHorizon, night ? '#1c2740' : '#aab7c8', grey * 0.92);
    sunI *= 1 - cloud * 0.5 - rainAmt * 0.14;
    hemiI *= 1 - cloud * 0.2 - rainAmt * 0.08;
    exposure *= 1 - cloud * 0.1;
    stars *= 1 - cloud;
    fogColor = mixHex(fogColor, skyHorizon, 0.65);
    fogNear = Math.max(28, fogNear * (1 - fogAmt * 0.55));
    fogFar = Math.max(150, fogFar * (1 - fogAmt * 0.55) * (1 - rainAmt * 0.12));
    road = mixHex(road, '#161b23', wetness * 0.55);
    roadLine = mixHex(roadLine, '#b9c4d2', wetness * 0.25);
    runoffColor = mixHex(runoffColor, '#2f3640', wetness * 0.35);
    grassA = mixHex(grassA, night ? '#16221e' : '#36503c', cloud * 0.32);
    grassB = mixHex(grassB, night ? '#111b19' : '#2c4433', cloud * 0.32);
  }
  const defaultPalette = night ? ['#1c2438', '#222c44', '#18203a', '#26304a'] : ['#8e97a6', '#a2aab8', '#7c8696', '#b3b9c4', '#949ca9', '#c3c7ce'];
  const buildingPalette = venue.palette || defaultPalette;
  return {
    theme: entry.theme,
    night,
    golden,
    neon: !!entry.neon,
    wetness,
    rainAmount: rainAmt,
    cloudAmount: cloud,
    fogAmount: fogAmt,
    landmark: venue.landmark || null,
    skyTop,
    skyHorizon,
    sunColor,
    sunDir,
    sunI,
    hemiSky,
    hemiGround,
    hemiI,
    fogColor,
    fogNear,
    fogFar,
    exposure,
    stars,
    grassA,
    grassB,
    road,
    roadLine,
    kerbA,
    kerbB,
    barrier,
    stripe,
    runoffType: runner,
    runoffColor,
    waterColor,
    treeType: p.tree,
    density: p.density,
    buildings: p.buildings,
    stand: p.stand,
    rocks: !!p.rocks,
    windowLit,
    windowPalette: entry.neon ? ['#ffd27a', '#7fe9ff', '#ff8fb3', '#ffe6b0', '#a8ffef'] : ['#ffd27a', '#ffe6b0', '#cfd8ff', '#ffc48f'],
    buildingPalette,
    cityGround: entry.ground === 'urban',
    water: !!entry.water,
    pit: p.stand > 0,
  };
}

function shiftWarm(hex) {
  const c = new THREE.Color(hex);
  c.lerp(new THREE.Color('#c9a84e'), 0.28);
  return `#${c.getHexString()}`;
}

function mixHex(a, b, t) {
  if (t <= 0) return a;
  const c = new THREE.Color(a);
  c.lerp(new THREE.Color(b), Math.max(0, Math.min(1, t)));
  return `#${c.getHexString()}`;
}

const SKY_VERT = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const SKY_FRAG = /* glsl */ `
  uniform vec3 topColor;
  uniform vec3 horizonColor;
  uniform vec3 sunColor;
  uniform vec3 sunDir;
  uniform float starAmount;
  uniform float uTime;
  varying vec3 vDir;
  float hash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  void main() {
    vec3 d = normalize(vDir);
    float h = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(horizonColor, topColor, pow(h, 0.5));
    float s = max(dot(d, normalize(sunDir)), 0.0);
    col += sunColor * (pow(s, 420.0) * 1.6 + pow(s, 18.0) * 0.22 + pow(s, 3.0) * 0.05);
    if (starAmount > 0.001 && d.y > 0.02) {
      vec3 cell = floor(d * 160.0);
      float rnd = hash(cell);
      float star = smoothstep(0.9965, 1.0, rnd);
      float tw = 0.65 + 0.35 * sin(uTime * 2.0 + rnd * 80.0);
      col += vec3(0.85, 0.9, 1.0) * star * tw * starAmount * smoothstep(0.02, 0.25, d.y);
    }
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class TrackWorld {
  constructor(track, { quality = 'high', weather = null } = {}) {
    this.track = track;
    this.entry = track.entry;
    this.quality = quality;
    this.weather = weather;
    this.look = lookFor(track.entry, weather);
    this.group = new THREE.Group();
    this.group.name = `world-${track.id}`;
    this.chunks = [];
    this.time = 0;
    this.lightPods = [];
    this.lightsOn = 0;
    this.baseY = track.minY - 1.3;
    this.CHUNK = 256;
    this.rng = mulberry32(hashString(track.id));

    this._buildSkyAndLights();
    this._buildBase();
    this._buildTrack();
    this._buildScenery();
    buildLandmarks(this, { ICO, CONE, TORUS: TOWER_WHEEL, CYL: LANDMARK_CYL, SPH: LANDMARK_SPH });
    this._buildStartArea();
    for (const ch of this.chunks) this._finaliseChunk(ch);
    this.update(0, new THREE.Vector3(0, 20, 0));
  }

  _buildSkyAndLights() {
    const L = this.look;
    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(2600, 32, 16),
      new THREE.ShaderMaterial({
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
        uniforms: {
          topColor: { value: new THREE.Color(L.skyTop) },
          horizonColor: { value: new THREE.Color(L.skyHorizon) },
          sunColor: { value: new THREE.Color(L.sunColor) },
          sunDir: { value: new THREE.Vector3(...L.sunDir).normalize() },
          starAmount: { value: L.stars },
          uTime: { value: 0 },
        },
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
      }),
    );
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    this.sky = sky;
    this.group.add(sky);

    this.hemi = new THREE.HemisphereLight(new THREE.Color(L.hemiSky), new THREE.Color(L.hemiGround), L.hemiI);
    this.group.add(this.hemi);
    const dir = new THREE.DirectionalLight(new THREE.Color(L.sunColor), L.sunI);
    dir.position.set(L.sunDir[0] * 100, L.sunDir[1] * 100, L.sunDir[2] * 100);
    this.group.add(dir);
    this.group.add(dir.target);
    this.sun = dir;

    // Soft fill light from the opposite side keeps shaded bodywork readable.
    const fill = new THREE.DirectionalLight(new THREE.Color(L.hemiSky), L.night ? 0.45 : 0.55);
    fill.position.set(-L.sunDir[0] * 80, 60, -L.sunDir[2] * 80);
    this.group.add(fill);
  }

  _buildBase() {
    const L = this.look;
    const tr = this.track;
    const b = tr.bounds;
    const size = Math.max(b.size * 2 + 3000, 6000);
    const isWater = L.water;
    const color = isWater ? L.waterColor : L.grassB;
    const geo = new THREE.PlaneGeometry(size, size, 1, 1);
    geo.rotateX(-Math.PI / 2);
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      roughness: isWater ? 0.22 : 0.96,
      metalness: isWater ? 0.25 : 0.0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.set(b.cx, this.baseY - (isWater ? 0.25 : 0.02), b.cz);
    this.group.add(mesh);
    this.baseMesh = mesh;
  }

  _buildTrack() {
    const tr = this.track;
    const L = this.look;
    const n = tr.n;
    const CHUNK = this.CHUNK;
    const hw = tr.halfWidth;
    const kw = tr.kerbWidth;
    const wallInner = tr.barrier - 0.95;
    const wallOuter = wallInner + 0.4;
    const groundOuter = wallOuter + (tr.street ? 26 : 72);
    // Street circuits on water (Monaco, Singapore, Miami, Jeddah, Baku) keep
    // water on the -X side and a built-up land strip on the +X side.
    const extendLand = tr.street && L.water;
    const hwLine = Math.min(hw - 0.18, 6.2);
    const cornerThresh = 0.0085;
    this.wallInner = wallInner;
    this.wallOuter = wallOuter;

    const wet = L.wetness || 0;
    const matteMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 - wet * 0.25, metalness: 0.02 + wet * 0.04, side: THREE.DoubleSide });
    const glossMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.55 - wet * 0.36,
      metalness: 0.12 + wet * 0.3,
      side: THREE.DoubleSide,
    });
    const lightMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, toneMapped: false });
    this.matteMat = matteMat;
    this.glossMat = glossMat;
    this.lightMat = lightMat;

    const nChunks = Math.ceil(n / CHUNK);
    for (let c = 0; c < nChunks; c++) {
      const start = c * CHUNK;
      const end = Math.min((c + 1) * CHUNK, n);
      let cx = 0;
      let cz = 0;
      for (let i = start; i < end; i++) {
        cx += tr.x[i];
        cz += tr.z[i];
      }
      this.chunks.push({
        index: c,
        start,
        end,
        cx: cx / (end - start),
        cz: cz / (end - start),
        radius: ((end - start) * tr.ds) / 2 + 110,
        matte: new MeshBuilder(),
        gloss: new MeshBuilder(),
        lights: new MeshBuilder(),
        meshes: [],
      });
    }
    const chunkOf = (idx) => this.chunks[Math.min(nChunks - 1, Math.floor((((idx % n) + n) % n) / CHUNK))];

    const P = (i, lat, dy = 0) => {
      const k = ((i % n) + n) % n;
      return [tr.x[k] + tr.rx[k] * lat, tr.y[k] + dy, tr.z[k] + tr.rz[k] * lat];
    };
    // Horizontal-ish strip between lateral l0..l1 at height dy0..dy1 (rel. road).
    const stripH = (b, i, j, l0, l1, dy0, dy1, hex) => {
      b.addQuad(P(i, l0, dy0), P(i, l1, dy1), P(j, l1, dy1), P(j, l0, dy0), hex);
    };
    // Vertical wall-like strip at fixed lateral lat between heights ya..yb.
    const stripV = (b, i, j, lat, ya, yb, hex) => {
      b.addQuad(P(i, lat, ya), P(i, lat, yb), P(j, lat, yb), P(j, lat, ya), hex);
    };

    for (let c = 0; c < nChunks; c++) {
      const ch = this.chunks[c];
      const g = ch.gloss;
      const m = ch.matte;
      for (let i = ch.start; i < ch.end; i++) {
        const j = (i + 1) % n;
        // road + centre strip + white edge lines
        stripH(g, i, j, -hw, 0, 0, 0, L.road);
        stripH(g, i, j, 0, hw, 0, 0, L.road);
        stripH(g, i, j, -1.7, 1.7, 0.012, 0.012, shade(L.road, 1.1));
        stripH(g, i, j, -hwLine - 0.16, -hwLine, 0.016, 0.016, L.roadLine);
        stripH(g, i, j, hwLine, hwLine + 0.16, 0.016, 0.016, L.roadLine);

        const corner = Math.abs(tr.curv[i]) > cornerThresh || Math.abs(tr.curv[j]) > cornerThresh;
        for (const sx of [-1, 1]) {
          const sideOuter = extendLand && sx === 1 ? wallOuter + 72 : groundOuter;
          const sideMid = Math.min(sideOuter, wallOuter + 14);
          // kerb (corners only) or runoff right up to the barrier
          if (corner) {
            const kc = ((i >> 1) & 1) === 0 ? L.kerbA : L.kerbB;
            stripH(g, i, j, sx * hw, sx * (hw + kw), 0.038, 0.038, kc);
            stripV(g, i, j, sx * (hw + kw), -0.02, 0.038, kc);
            stripH(g, i, j, sx * (hw + kw), sx * wallInner, -0.02, -0.02, L.runoffColor);
          } else {
            stripH(g, i, j, sx * hw, sx * wallInner, -0.02, -0.02, L.runoffColor);
            stripV(g, i, j, sx * hw, 0.006, -0.02, L.runoffColor);
          }
          // barrier wall: concrete base + coloured top band + top cap
          stripV(g, i, j, sx * wallInner, -0.05, 0.85, L.barrier);
          stripV(g, i, j, sx * wallInner, 0.85, 1.14, L.stripe);
          stripH(g, i, j, sx * wallInner, sx * (wallInner + 0.4), 1.14, 1.14, shade(L.barrier, 0.78));
          stripV(g, i, j, sx * (wallInner + 0.4), 1.14, -0.07, shade(L.barrier, 0.7));

          // terrain skirt: edge -> midLat (part way down) -> outer (base level)
          const yi = tr.y[i] - 0.07;
          const yj = tr.y[j] - 0.07;
          const mi = lerp(yi, this.baseY, 0.45);
          const mj = lerp(yj, this.baseY, 0.45);
          const patch = L.cityGround ? L.grassB : ((i * 2654435761 >>> 0) % 7 < 3 ? L.grassB : L.grassA);
          const patch2 = L.cityGround ? shade(L.grassB, 0.94) : ((i * 40503 >>> 0) % 5 < 2 ? L.grassA : L.grassB);
          const a0 = P(i, sx * wallOuter, 0);
          const a1 = P(j, sx * wallOuter, 0);
          const b0 = P(i, sx * sideMid, 0);
          const b1 = P(j, sx * sideMid, 0);
          m.addQuad([a0[0], yi, a0[2]], [b0[0], mi, b0[2]], [b1[0], mj, b1[2]], [a1[0], yj, a1[2]], patch);
          const c0 = P(i, sx * sideOuter, 0);
          const c1 = P(j, sx * sideOuter, 0);
          m.addQuad([b0[0], mi, b0[2]], [c0[0], this.baseY, c0[2]], [c1[0], this.baseY, c1[2]], [b1[0], mj, b1[2]], patch2);
        }
      }
    }
    this.chunkOf = chunkOf;
  }

  _finaliseChunk(ch) {
    if (ch.gloss.vertexCount > 0) {
      const mesh = new THREE.Mesh(ch.gloss.build(), this.glossMat);
      mesh.frustumCulled = true;
      ch.meshes.push(mesh);
      this.group.add(mesh);
    }
    if (ch.matte.vertexCount > 0) {
      const mesh = new THREE.Mesh(ch.matte.build(), this.matteMat);
      mesh.frustumCulled = true;
      ch.meshes.push(mesh);
      this.group.add(mesh);
    }
    if (ch.lights.vertexCount > 0) {
      const mesh = new THREE.Mesh(ch.lights.build(), this.lightMat);
      mesh.frustumCulled = true;
      ch.meshes.push(mesh);
      this.group.add(mesh);
    }
    ch.centres = this._chunkWorldCentre(ch);
  }

  _chunkWorldCentre(ch) {
    const tr = this.track;
    let x = 0;
    let z = 0;
    for (let i = ch.start; i < ch.end; i++) {
      x += tr.x[i];
      z += tr.z[i];
    }
    return { x: x / (ch.end - ch.start), z: z / (ch.end - ch.start) };
  }

  _groundHeight(px, pz, sx, idx) {
    // Height of the sculpted terrain skirt at a lateral offset from sample idx.
    const tr = this.track;
    const lat = Math.abs(sx);
    const d = Math.max(0, lat - this.wallOuter);
    const midLat = Math.min(this.wallOuter + (tr.street ? 26 : 72), this.wallOuter + 14);
    const yEdge = tr.y[idx] - 0.07;
    if (lat <= this.wallOuter) return yEdge;
    if (lat <= midLat) {
      const f = (lat - this.wallOuter) / Math.max(0.01, midLat - this.wallOuter);
      return lerp(yEdge, this.baseY, 0.45 * f);
    }
    return lerp(lerp(yEdge, this.baseY, 0.45), this.baseY, Math.min(1, (lat - midLat) / 30));
  }

  _sampleHeight(px, pz) {
    const tr = this.track;
    const loc = tr.locate(px, pz, -1, 0, 0);
    const d = Math.hypot(px - tr.x[loc.index], pz - tr.z[loc.index]);
    return this._groundHeight(px, pz, loc.lateral >= 0 ? d : -d, loc.index);
  }

  _buildScenery() {
    const tr = this.track;
    const L = this.look;
    const n = tr.n;
    const rng = this.rng;
    const quality = this.quality === 'low' ? 0.5 : this.quality === 'medium' ? 0.75 : 1;
    const barriers = tr.barrier + 5;

    const placeAt = (px, pz) => {
      const loc = tr.locate(px, pz, -1, 0, 0);
      return loc;
    };

    // ---- determine which side/zone is used by pit + grandstands -----------
    const pitSide = tr.street ? 0 : -1;
    const standSide = tr.street ? 0 : 1;

    // ---- grandstands: EMPTY modern stands with seats, roofs and flags -------
    // No spectators anywhere: tiered concrete bleachers with rows of empty
    // moulded seats, front hoardings, back wall, cantilever roof, pillars and
    // flags on the roof line.
    const seatCols = ['#27406b', '#5b2630', '#2b4a45', '#3d3f52'];
    const roofCol = L.night ? '#1b2232' : '#cdd4de';
    const pillarCol = L.night ? '#2a3348' : '#8e97a6';
    if (L.stand && !tr.street) {
      const zones = [
        { from: n - 44, to: n - 8, side: standSide },
        { from: 10, to: 46, side: standSide },
        { from: 120, to: 156, side: -1 },
        { from: 120, to: 156, side: 1 },
      ];
      for (const z of zones) {
        for (let i = z.from; i < z.to; i += 4) {
          const k = ((i % n) + n) % n;
          const ch = this.chunkOf(k);
          const yBase = tr.y[k];
          const yaw = tr.yaw[k];
          const fx = -Math.sin(yaw);
          const fz = -Math.cos(yaw);
          const at = (lat, along = 0) => {
            const px = tr.x[k] + tr.rx[k] * lat + fx * along;
            const pz = tr.z[k] + tr.rz[k] * lat + fz * along;
            return [px, pz];
          };
          // Front hoarding / advertising boards facing the track.
          {
            const lat = (this.wallOuter + 1.35) * z.side;
            const [px, pz] = at(lat);
            const hc = FLAG_COLS[(Math.floor(i / 4) + (z.side > 0 ? 1 : 0)) % FLAG_COLS.length];
            ch.gloss.addBox(px, yBase + 0.62, pz, 0.22, 1.15, 8.0, L.night ? shade(hc, 0.5) : hc, yaw);
            ch.gloss.addBox(px, yBase + 1.26, pz, 0.3, 0.12, 8.1, '#dfe5ec', yaw);
          }
          // Bleacher tiers: concrete step + row of individual empty seats.
          for (let tier = 0; tier < 5; tier++) {
            const lat = (this.wallOuter + 2.4 + tier * 1.35) * z.side;
            const [px, pz] = at(lat);
            const cy = yBase + 0.36 + tier * 0.72;
            const stepCol = L.night ? shade(tier % 2 ? '#8d95a3' : '#7c8594', 0.52) : tier % 2 ? '#8d95a3' : '#7c8594';
            ch.gloss.addBox(px, cy - 0.26, pz, 1.42, 0.52, 8.15, stepCol, yaw);
            const seatCol = L.night ? shade(seatCols[tier % seatCols.length], 0.6) : seatCols[tier % seatCols.length];
            for (let sr = 0; sr < 5; sr++) {
              const along = -3.05 + sr * 1.52;
              const [sx, sz] = at(lat + 0.12 * z.side, along);
              ch.gloss.addBox(sx, cy + 0.16, sz, 0.5, 0.13, 0.5, seatCol, yaw);
              ch.gloss.addBox(sx - tr.rx[k] * 0.2 * z.side, cy + 0.34, sz - tr.rz[k] * 0.2 * z.side, 0.1, 0.36, 0.5, shade(seatCols[tier % seatCols.length], 0.78), yaw);
            }
          }
          // Back wall.
          const backLat = (this.wallOuter + 2.4 + 5 * 1.35 + 0.55) * z.side;
          {
            const [px, pz] = at(backLat);
            ch.gloss.addBox(px, yBase + 2.6, pz, 0.42, 5.2, 8.2, L.night ? '#232b3c' : '#59616f', yaw);
            ch.gloss.addBox(px, yBase + 5.24, pz, 0.62, 0.18, 8.3, L.stripe, yaw);
          }
          // Roof canopy + support pillars.
          {
            const roofLat = (this.wallOuter + 2.4 + 3.1) * z.side;
            const [px, pz] = at(roofLat);
            ch.gloss.addBox(px, yBase + 5.75, pz, 9.4, 0.28, 8.4, roofCol, yaw, 0, z.side * 0.06);
            const [fxp, fzp] = at((this.wallOuter + 1.3) * z.side);
            ch.gloss.addBox(fxp, yBase + 3.0, fzp, 0.22, 5.5, 0.22, pillarCol, yaw);
            for (const sgn of [-1, 1]) {
              const [plx, plz] = at(backLat + 0.7 * z.side, sgn * 3.6);
              ch.gloss.addBox(plx, yBase + 2.8, plz, 0.24, 5.5, 0.24, pillarCol, yaw);
              // Flags on poles along the roof ridge.
              const [fpx, fpz] = at(roofLat, sgn * 3.9);
              ch.gloss.addBox(fpx, yBase + 7.1, fpz, 0.07, 2.5, 0.07, '#dfe5ec', yaw);
              const fc = FLAG_COLS[(Math.floor(i / 4) + (sgn > 0 ? 2 : 0)) % FLAG_COLS.length];
              ch.gloss.addBox(fpx + fx * 0.55, yBase + 7.85, fpz + fz * 0.55, 0.06, 0.7, 1.1, fc, yaw);
            }
          }
        }
      }
    }

    // ---- pit building (non-street circuits) --------------------------------
    if (L.pit && !tr.street) {
      const segs = 5;
      for (let sg = 0; sg < segs; sg++) {
        const k = (n - 28 + sg * 12 + 6) % n;
        const ch = this.chunkOf(k);
        const lat = -(this.wallOuter + 2.6 + 5.5);
        const px = tr.x[k] + tr.rx[k] * lat;
        const pz = tr.z[k] + tr.rz[k] * lat;
        const y0 = tr.y[k];
        const wall = L.night ? '#2a3348' : '#dfe3e8';
        const glass = L.night ? '#121b30' : '#25344b';
        ch.gloss.addBox(px, y0 + 4.2, pz, 11, 8.4, 23.6, wall, tr.yaw[k]);
        ch.gloss.addBox(px, y0 + 4.6, pz, 11.15, 1.7, 23.7, glass, tr.yaw[k]);
        // garage doors facing the track
        const faceLat = -(this.wallOuter + 2.6);
        const fx = tr.x[k] + tr.rx[k] * faceLat;
        const fz = tr.z[k] + tr.rz[k] * faceLat;
        for (let d = 0; d < 4; d++) {
          const off = -8.5 + d * 5.6;
          const dx = fx - Math.sin(tr.yaw[k]) * off;
          const dz = fz - Math.cos(tr.yaw[k]) * off;
          ch.gloss.addBox(dx + tr.rx[k] * 0.05, y0 + 1.9, dz + tr.rz[k] * 0.05, 0.12, 3.4, 4.6, L.night ? '#0d1526' : '#1b2638', tr.yaw[k]);
          if (L.night) ch.lights.addBox(dx + tr.rx[k] * 0.1, y0 + 3.8, dz + tr.rz[k] * 0.1, 0.12, 0.25, 4.2, d % 2 ? '#7fe9ff' : '#ffd27a', tr.yaw[k]);
        }
        // roof band in race colours + timing tower
        const colours = ['#d90429', '#00c2b2', '#1f3fd6', '#ff7a00', '#ffd400', '#6b2bd9'];
        ch.gloss.addBox(px, y0 + 8.55, pz, 11.4, 0.35, 23.8, colours[sg % colours.length], tr.yaw[k]);
        if (sg === 2) {
          ch.gloss.addBox(px - tr.rx[k] * 2, y0 + 12.5, pz - tr.rz[k] * 2, 6.5, 8.4, 7.5, wall, tr.yaw[k]);
          ch.gloss.addBox(px - tr.rx[k] * 2, y0 + 13, pz - tr.rz[k] * 2, 6.7, 2.0, 7.7, glass, tr.yaw[k]);
          if (L.night) ch.lights.addBox(px - tr.rx[k] * 2, y0 + 13, pz - tr.rz[k] * 2, 6.85, 0.5, 7.85, '#ffd27a', tr.yaw[k]);
        }
        if (L.night) {
          ch.lights.addBox(px, y0 + 8.85, pz, 10.0, 0.2, 23.2, '#bfe6ff', tr.yaw[k]);
        }
      }
    }

    // ---- pit wall, timing stand and debris fencing on the start straight ----
    if (!tr.street && n > 120) {
      const p0 = n - 32;
      const p1 = n - 5;
      for (let i = p0; i < p1; i++) {
        const k = ((i % n) + n) % n;
        const ch = this.chunkOf(k);
        const y = tr.y[k];
        const yaw = tr.yaw[k];
        // Low concrete pit wall with painted top band.
        const wLat = -(this.wallOuter + 0.55);
        const wx = tr.x[k] + tr.rx[k] * wLat;
        const wz = tr.z[k] + tr.rz[k] * wLat;
        ch.gloss.addBox(wx, y + 0.58, wz, 0.34, 1.16, 2.6, L.night ? '#59637a' : '#e2e7ee', yaw);
        ch.gloss.addBox(wx, y + 1.19, wz, 0.38, 0.1, 2.62, (i % 6 < 3) ? L.stripe : '#1f2736', yaw);
        // Debris fence along the pit wall and the opposite barrier.
        for (const sx of [-(this.wallOuter + 0.55), this.wallOuter + 0.55]) {
          const fx0 = tr.x[k] + tr.rx[k] * sx;
          const fz0 = tr.z[k] + tr.rz[k] * sx;
          if (i % 2 === 0) ch.gloss.addBox(fx0, y + 1.9, fz0, 0.08, 2.0, 0.08, '#7f8898', yaw);
          if (i % 3 === 0) {
            ch.gloss.addBox(fx0, y + 2.82, fz0, 0.06, 0.07, 2.6 * 3, '#9aa4b4', yaw);
          }
        }
      }
      // Pit wall timing stand canopy.
      const k = (n - 18) % n;
      const ch = this.chunkOf(k);
      const lat = -(this.wallOuter + 2.4);
      const px = tr.x[k] + tr.rx[k] * lat;
      const pz = tr.z[k] + tr.rz[k] * lat;
      ch.gloss.addBox(px, tr.y[k] + 2.2, pz, 3.2, 0.16, 5.6, '#2b3345', tr.yaw[k]);
      for (const off of [-2.4, 2.4]) {
        ch.gloss.addBox(px - Math.sin(tr.yaw[k]) * off, tr.y[k] + 1.1, pz - Math.cos(tr.yaw[k]) * off, 0.1, 2.2, 0.1, '#8d96a6', tr.yaw[k]);
      }
      ch.gloss.addBox(px - tr.rx[k] * 0.9, tr.y[k] + 3.1, pz - tr.rz[k] * 0.9, 0.14, 1.4, 3.2, '#1a2130', tr.yaw[k]);
      for (let b = -1; b <= 1; b++) {
        ch.lights.addBox(px - tr.rx[k] * 0.98, tr.y[k] + 3.25, pz - tr.rz[k] * 0.98 + b * 0.9, 0.05, 0.32, 0.5, b === 0 ? '#7fe9ff' : '#ffd27a', tr.yaw[k]);
      }
    }

    // ---- buildings (city / urban) ------------------------------------------
    if (L.buildings > 0) {
      const step = tr.street ? 12 : 16;
      const towerBoost = L.night ? 1.25 : 0.8;
      for (let i = 0; i < n; i += step) {
        for (const sx of [-1, 1]) {
          if (rng() < 0.12) continue;
          const k = (i + Math.floor(rng() * 4)) % n;
          // Keep the start straight pit/grandstand area open on one side only
          const nearStart = k < 70 || k > n - 70;
          const depth = 9 + rng() * 9;
          const bw = 9 + rng() * 9;
          const gap = 2.2 + rng() * 4.5;
          const lat = sx * (this.wallOuter + gap + depth / 2);
          const px = tr.x[k] + tr.rx[k] * lat;
          const pz = tr.z[k] + tr.rz[k] * lat;
          if (!tr.isClearOfTrack(px, pz, this.wallOuter + gap + depth * 0.3)) continue;
          const h = (10 + rng() * 24 + (nearStart && sx === -1 ? 12 : 0)) * towerBoost + (rng() < 0.15 ? 20 : 0);
          const ch = this.chunkOf(k);
          const y0 = tr.y[k] - 0.1;
          const col = L.buildingPalette[Math.floor(rng() * L.buildingPalette.length)];
          ch.gloss.addBox(px, y0 + h / 2, pz, depth, h, bw, col, tr.yaw[k]);
          // roof detail + podium
          ch.gloss.addBox(px, y0 + 2.2, pz, depth + 0.5, 4.4, bw + 0.5, shade(col, 0.72), tr.yaw[k]);
          ch.gloss.addBox(px, y0 + h + 0.3, pz, depth * 0.55, 0.6, bw * 0.5, shade(col, 0.85), tr.yaw[k]);
          // window / lit floor bands
          const floors = Math.max(2, Math.min(9, Math.floor(h / 3.4)));
          const wB = L.windowLit ? ch.lights : ch.gloss;
          for (let f = 0; f < floors; f++) {
            const fy = y0 + 4.8 + (f * (h - 4.8)) / floors;
            if (fy > y0 + h - 1.2) break;
            const wc = L.windowLit
              ? L.windowPalette[Math.floor(rng() * L.windowPalette.length)]
              : '#33435a';
            if (!L.windowLit && rng() < 0.25) continue;
            wB.addBox(px, fy, pz, depth + 0.14, 0.55, bw + 0.14, wc, tr.yaw[k]);
          }
          if (L.neon && rng() < 0.55) {
            const nc = rng() < 0.5 ? '#ff2e88' : '#1fe6ff';
            ch.lights.addBox(px, y0 + h - 0.5, pz, depth + 0.2, 0.28, bw * 0.85, nc, tr.yaw[k]);
          }
        }
      }
    }

    // ---- trees, rocks, bushes ----------------------------------------------
    const span = Math.max(tr.bounds.size * 0.5 + 150, 300);
    const attempts = Math.round((tr.length / 1000) * 150 * L.density * quality * (tr.street ? 0.5 : 1));
    let placed = 0;
    for (let a = 0; a < attempts; a++) {
      const px = tr.bounds.cx + (rng() * 2 - 1) * span;
      const pz = tr.bounds.cz + (rng() * 2 - 1) * span;
      const minDist = tr.street ? this.wallOuter + 27 + rng() * 34 : barriers + 4 + rng() * 28;
      if (!tr.isClearOfTrack(px, pz, minDist)) continue;
      const loc = tr.locate(px, pz, -1, 0, 0);
      const dTrack = Math.hypot(px - tr.x[loc.index], pz - tr.z[loc.index]);
      if (dTrack > span * 1.1) continue;
      const side = loc.lateral >= 0 ? 1 : -1;
      let py = this._groundHeight(px, pz, side * dTrack, loc.index);
      // Avoid trees inside the pit building / grandstand strip near the start.
      const nearStart = loc.index < 170 || loc.index > n - 70;
      if (nearStart && dTrack < this.wallOuter + 15) continue;
      const ch = this.chunkOf(loc.index);
      const type = L.treeType;
      let kind = type;
      if (type === 'mixed') kind = rng() < 0.55 ? 'oak' : 'pine';
      let scale = 0.85 + rng() * 0.7;
      if (tr.street) scale *= 0.8;
      this._addTree(ch, kind, px, py - 0.1, pz, scale, rng);
      placed++;
    }

    if (L.rocks) {
      const rockCols = L.theme === 'desert' ? ['#b08f63', '#9a7b55', '#c4a270'] : ['#8b9199', '#767d86', '#a1a7ae'];
      const count = Math.round(70 * quality * (tr.length / 5000));
      for (let a = 0; a < count * 3 && count > 0; a++) {
        const px = tr.bounds.cx + (rng() * 2 - 1) * span;
        const pz = tr.bounds.cz + (rng() * 2 - 1) * span;
        if (!tr.isClearOfTrack(px, pz, barriers + 3 + rng() * 10)) continue;
        const loc = tr.locate(px, pz, -1, 0, 0);
        const dTrack = Math.hypot(px - tr.x[loc.index], pz - tr.z[loc.index]);
        const py = this._groundHeight(px, pz, (loc.lateral >= 0 ? 1 : -1) * dTrack, loc.index);
        const ch = this.chunkOf(loc.index);
        const s = 0.7 + rng() * 2.2;
        const col = rockCols[Math.floor(rng() * rockCols.length)];
        ch.matte.addGeometry(ICO, composeMatrix(px, py + s * 0.35, pz, rng() * 6, rng() * 0.6, rng() * 6, s * 1.3, s * 0.8, s * 1.1), col);
      }
    }

    // ---- marshal posts, tyre stacks, braking boards, light towers, bridge ---
    const nProps = Math.max(14, Math.round(n / 170));
    for (let p = 0; p < nProps; p++) {
      const k = Math.round((p + 0.5) * (n / nProps)) % n;
      const side = p % 2 === 0 ? 1 : -1;
      if (tr.street && p % 3 === 0) continue;
      const lat = side * (this.wallOuter + 3.1);
      const px = tr.x[k] + tr.rx[k] * lat;
      const pz = tr.z[k] + tr.rz[k] * lat;
      if (!tr.isClearOfTrack(px, pz, this.wallOuter + 2.0)) continue;
      const ch = this.chunkOf(k);
      const y = tr.y[k];
      const yaw = tr.yaw[k];
      // Marshal post: small white hut with orange stripe, roof and flag.
      ch.gloss.addBox(px, y + 1.1, pz, 1.7, 2.2, 2.0, L.night ? '#9aa3b2' : '#eef1f5', yaw);
      ch.gloss.addBox(px, y + 1.95, pz, 1.8, 0.28, 2.1, '#ff7a1a', yaw);
      ch.gloss.addBox(px, y + 2.34, pz, 2.2, 0.16, 2.5, L.night ? '#2a3348' : '#59616f', yaw);
      ch.gloss.addBox(px - tr.rx[k] * 0.4 * side, y + 1.35, pz - tr.rz[k] * 0.4 * side, 0.1, 0.62, 0.9, L.night ? '#ffe9a8' : '#23344d', yaw);
      const fx = -Math.sin(yaw);
      const fz = -Math.cos(yaw);
      ch.gloss.addBox(px + fx * 1.0, y + 2.6, pz + fz * 1.0, 0.06, 2.2, 0.06, '#e8edf3', yaw);
      ch.gloss.addBox(px + fx * 1.0 + tr.rx[k] * side * 0.42, y + 3.45, pz + fz * 1.0 + tr.rz[k] * side * 0.42, 0.05, 0.62, 0.8, p % 3 === 0 ? '#ffd400' : '#ff7a1a', yaw);
    }

    // Braking boards before the biggest corners + tyre stacks on the outside.
    let lastBoard = -999;
    let lastStack = -999;
    for (let k = 0; k < n; k += 3) {
      if (Math.abs(tr.curv[k]) < 0.014) continue;
      if (k - lastStack > 46) {
        lastStack = k;
        const sideOut = tr.curv[k] > 0 ? -1 : 1;
        const lat = sideOut * (this.wallOuter + 1.5);
        for (let st = 0; st < 3; st++) {
          const kk = (k - st * 12 + n) % n;
          const ch = this.chunkOf(kk);
          const y = tr.y[kk];
          const bx = tr.x[kk] + tr.rx[kk] * lat;
          const bz = tr.z[kk] + tr.rz[kk] * lat;
          if (!tr.isClearOfTrack(bx, bz, this.wallOuter + 0.8)) continue;
          for (let stack = 0; stack < 3; stack++) {
            for (let hi = 0; hi < 3; hi++) {
              const col = (stack + hi) % 3 === 0 ? '#e3263b' : (stack + hi) % 3 === 1 ? '#f3f5f7' : '#15171c';
              ch.gloss.addGeometry(TYRE_CYL, composeMatrix(bx - tr.rx[kk] * sideOut * stack * 0.9, y + 0.15 + hi * 0.27, bz - tr.rz[kk] * sideOut * stack * 0.9), L.night ? shade(col, 0.7) : col);
            }
          }
        }
      }
      if (k - lastBoard > 80) {
        lastBoard = k;
        const sideOut = tr.curv[k] > 0 ? -1 : 1;
        const dists = [170, 125, 85, 50];
        for (let bi = 0; bi < dists.length; bi++) {
          const kk = (((k - Math.round(dists[bi] / tr.ds)) % n) + n) % n;
          const ch = this.chunkOf(kk);
          const bx = tr.x[kk] + tr.rx[kk] * sideOut * (this.wallOuter + 2.6);
          const bz = tr.z[kk] + tr.rz[kk] * sideOut * (this.wallOuter + 2.6);
          if (!tr.isClearOfTrack(bx, bz, this.wallOuter + 1.2)) continue;
          const y = tr.y[kk];
          const yaw = tr.yaw[kk];
          ch.gloss.addBox(bx, y + 0.9, bz, 0.14, 1.1, 1.5, '#f1f4f8', yaw);
          const bars = 4 - bi;
          for (let b = 0; b < bars; b++) {
            ch.gloss.addBox(bx, y + 0.55 + b * 0.22, bz, 0.18, 0.14, 1.25, '#e3263b', yaw);
          }
          ch.gloss.addBox(bx, y + 0.2, bz, 0.16, 0.4, 0.16, '#6b7381', yaw);
        }
      }
    }

    // Floodlight towers (every venue has a few; night venues get lit heads).
    const nTowers = quality < 1 ? 5 : 8;
    for (let t = 0; t < nTowers; t++) {
      const k = Math.round((t + 0.35) * (n / nTowers)) % n;
      const side = t % 2 === 0 ? 1 : -1;
      const lat = side * (this.wallOuter + 6.5);
      const px = tr.x[k] + tr.rx[k] * lat;
      const pz = tr.z[k] + tr.rz[k] * lat;
      if (!tr.isClearOfTrack(px, pz, this.wallOuter + 3.0)) continue;
      const ch = this.chunkOf(k);
      const y = tr.y[k];
      const yaw = tr.yaw[k];
      const poleCol = L.night ? '#5c667a' : '#8d96a5';
      ch.gloss.addBox(px, y + 7.8, pz, 0.42, 15.6, 0.42, poleCol, yaw);
      ch.gloss.addBox(px, y + 0.5, pz, 1.3, 0.7, 1.3, '#6b7484', yaw);
      // Head frame tilted toward the track.
      const hx = px - tr.rx[k] * side * 0.8;
      const hz = pz - tr.rz[k] * side * 0.8;
      ch.gloss.addBox(hx, y + 15.9, hz, 4.8, 0.34, 0.6, '#333c4e', yaw);
      for (let l = 0; l < 5; l++) {
        const off = -1.9 + l * 0.95;
        // Light panels spaced along the lateral axis of the head box.
        const panX = hx + tr.rx[k] * off;
        const panZ = hz + tr.rz[k] * off;
        if (L.night) ch.lights.addBox(panX, y + 15.55, panZ, 0.78, 0.22, 0.5, '#e8f3ff', yaw);
        else ch.gloss.addBox(panX, y + 15.55, panZ, 0.78, 0.22, 0.5, '#dfe8f4', yaw);
      }
    }

    // Overhead bridge (Suzuka and any circuit that declares entry.bridge).
    if (Array.isArray(tr.entry?.bridge)) {
      const [bs, bh] = tr.entry.bridge;
      const k = ((Math.round(bs / tr.ds) % n) + n) % n;
      const ch = this.chunkOf(k);
      const y = tr.y[k];
      const yaw = tr.yaw[k];
      const bridgeSpan = (this.wallOuter + 5.5) * 2;
      const cx = tr.x[k];
      const cz = tr.z[k];
      ch.gloss.addBox(cx, y + bh, cz, bridgeSpan, 0.42, 4.6, L.night ? '#8793a8' : '#d9dfe8', yaw);
      ch.gloss.addBox(cx, y + bh + 0.34, cz, bridgeSpan, 0.82, 0.18, L.stripe, yaw);
      // rails on both edges (local z +/- 2.2)
      for (const off of [-2.2, 2.2]) {
        ch.gloss.addBox(cx - Math.sin(yaw) * off, y + bh + 0.95, cz - Math.cos(yaw) * off, bridgeSpan, 0.75, 0.16, L.night ? '#323c52' : '#eef2f7', yaw);
      }
      for (const sx of [-1, 1]) {
        const lat = sx * (this.wallOuter + 2.6);
        ch.gloss.addBox(tr.x[k] + tr.rx[k] * lat, y + bh / 2, tr.z[k] + tr.rz[k] * lat, 0.85, bh, 1.7, L.night ? '#4a556c' : '#aeb7c4', yaw);
      }
    }
  }

  _addTree(ch, kind, x, y, z, s, rng) {
    const leaves = ['#2f7d3a', '#3a8f43', '#276c33', '#4a9a3f', '#357f3b'];
    const pines = ['#1f5a35', '#256a3e', '#1b4e2f', '#2c7545'];
    const L = this.look;
    const dim = (c) => (L.night ? shade(c, 0.5) : c);
    if (kind === 'oak') {
      const trunk = L.night ? '#3a2c22' : '#6b4a2f';
      ch.matte.addBox(x, y + 0.9 * s, z, 0.3 * s, 1.8 * s, 0.3 * s, trunk, rng() * 3, 0, 0);
      const col = dim(leaves[Math.floor(rng() * leaves.length)]);
      ch.matte.addGeometry(ICO, composeMatrix(x, y + 2.5 * s, z, rng() * 6, 0, 0, 1.65 * s, 1.4 * s, 1.65 * s), col);
      ch.matte.addGeometry(ICO, composeMatrix(x + 0.5 * s, y + 3.3 * s, z - 0.3 * s, rng() * 6, 0, 0, 1.05 * s, 0.95 * s, 1.05 * s), dim(leaves[(Math.floor(rng() * leaves.length) + 1) % leaves.length]));
    } else if (kind === 'pine') {
      const trunk = L.night ? '#33261e' : '#5e4129';
      ch.matte.addBox(x, y + 0.8 * s, z, 0.28 * s, 1.6 * s, 0.28 * s, trunk);
      const col = dim(pines[Math.floor(rng() * pines.length)]);
      ch.matte.addGeometry(CONE, composeMatrix(x, y + 2.2 * s, z, rng() * 3, 0, 0, 1.45 * s, 2.2 * s, 1.45 * s), col);
      ch.matte.addGeometry(CONE, composeMatrix(x, y + 3.5 * s, z, rng() * 3, 0, 0, 1.1 * s, 2.0 * s, 1.1 * s), dim(pines[(Math.floor(rng() * pines.length) + 1) % pines.length]));
      ch.matte.addGeometry(CONE, composeMatrix(x, y + 4.7 * s, z, rng() * 3, 0, 0, 0.72 * s, 1.6 * s, 0.72 * s), col);
    } else if (kind === 'palm') {
      const trunk = dim('#8a6a45');
      const lean = (rng() - 0.5) * 0.5;
      for (let k = 0; k < 3; k++) {
        ch.matte.addBox(x + lean * k * 0.35 * s, y + (0.7 + k * 1.25) * s, z + lean * k * 0.2 * s, 0.24 * s, 1.3 * s, 0.24 * s, trunk, rng() * 0.5, 0.12 * lean, 0);
      }
      const topX = x + lean * 0.9 * s;
      const topY = y + 3.9 * s;
      const topZ = z + lean * 0.5 * s;
      const leafCol = dim('#2f8a4a');
      const nLeaf = 6;
      for (let k = 0; k < nLeaf; k++) {
        const yaw = (k / nLeaf) * Math.PI * 2 + rng() * 0.3;
        const droop = 0.42 + rng() * 0.2;
        const dx = Math.sin(yaw) * Math.cos(droop) * 1.15 * s;
        const dz = Math.cos(yaw) * Math.cos(droop) * 1.15 * s;
        ch.matte.addBox(topX + dx, topY - Math.sin(droop) * 1.15 * s, topZ + dz, 0.52 * s, 0.07 * s, 2.5 * s, k % 2 ? leafCol : dim('#3a9a55'), yaw, droop, 0);
      }
      ch.matte.addGeometry(ICO, composeMatrix(topX, topY, topZ, 0, 0, 0, 0.42 * s, 0.35 * s, 0.42 * s), dim('#2a6e3c'));
    } else if (kind === 'cactus') {
      const col = dim('#3f7a4c');
      ch.matte.addBox(x, y + 1.5 * s, z, 0.45 * s, 3.0 * s, 0.45 * s, col);
      ch.matte.addBox(x + 0.5 * s, y + 1.9 * s, z, 0.5 * s, 0.3 * s, 0.3 * s, col);
      ch.matte.addBox(x + 0.7 * s, y + 2.3 * s, z, 0.28 * s, 1.0 * s, 0.28 * s, col);
    } else {
      // low bush / dune grass
      const col = dim(['#6b8f4a', '#7d9a55', '#5f8242'][Math.floor(rng() * 3)]);
      ch.matte.addGeometry(ICO, composeMatrix(x, y + 0.3 * s, z, rng() * 6, 0, 0, 1.2 * s, 0.55 * s, 1.2 * s), col);
    }
  }

  _buildStartArea() {
    const tr = this.track;
    const L = this.look;
    const hw = tr.halfWidth;
    const wallInner = this.wallInner;
    const p0 = { x: tr.x[0], y: tr.y[0], z: tr.z[0], yaw: tr.yaw[0] };

    // ---- checker start line + grid slots + gantry structure -----------------
    const sgrp = new THREE.Group();
    sgrp.position.set(p0.x, p0.y, p0.z);
    sgrp.rotation.y = p0.yaw;
    this.group.add(sgrp);
    this.startGroup = sgrp;

    const gb = new MeshBuilder();
    const cols = 14;
    const cw = (2 * hw) / cols;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < cols; c++) {
        const x = -hw + (c + 0.5) * cw;
        const z = 0.25 + r * 0.5;
        gb.addBox(x, 0.022, z, cw, 0.012, 0.5, (r + c) % 2 ? '#f3f5f7' : '#15171c');
      }
    }
    // grid slots (local +Z is behind the line)
    for (let gp = 0; gp < 20; gp++) {
      const z = 16 + gp * 8.5 + 2.4;
      const slot = gp % 2 === 0 ? -2.3 : 2.3;
      gb.addBox(slot, 0.024, z, 2.1, 0.012, 0.13, '#eef1f4');
      for (const sx of [-1, 1]) gb.addBox(slot + sx * 1.0, 0.024, z - 0.45, 0.13, 0.012, 1.0, '#eef1f4');
    }
    const lineMesh = new THREE.Mesh(gb.build(), this.glossMat);
    sgrp.add(lineMesh);

    // gantry
    const gantry = new MeshBuilder();
    const postX = wallInner + 0.35;
    const postTop = 6.5;
    for (const sx of [-1, 1]) {
      gantry.addBox(sx * postX, postTop / 2, 0.35, 0.42, postTop, 0.5, '#2a2f3a');
      gantry.addBox(sx * postX, 0.5, 0.35, 0.9, 0.5, 0.9, '#404755');
      gantry.addBox(sx * postX, postTop - 0.4, 0.35, 0.5, 0.3, 0.58, L.stripe);
    }
    const beamW = postX * 2 + 0.42;
    gantry.addBox(0, postTop + 0.1, 0.35, beamW, 0.62, 0.66, '#1d222c');
    gantry.addBox(0, postTop + 0.42, 0.35, beamW, 0.09, 0.7, L.stripe);
    gantry.addBox(0, postTop - 0.32, 0.35, beamW - 1.2, 0.22, 0.5, '#11151d');
    // light pod housings
    for (let k = 0; k < 5; k++) {
      gantry.addBox(-1.76 + k * 0.88, postTop - 0.55, 0.52, 0.68, 0.68, 0.34, '#0d1016');
    }
    // banner boards on both sides of the beam
    gantry.addBox(0, postTop + 0.1, 0.72, 3.6, 0.42, 0.06, '#0f1218');
    const gMesh = new THREE.Mesh(gantry.build(), this.glossMat);
    sgrp.add(gMesh);

    // working start lights (5 pods, toggled by RaceSession countdown)
    this.lightPods = [];
    for (let k = 0; k < 5; k++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0x2a070a, toneMapped: false });
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.08), mat);
      pod.position.set(-1.76 + k * 0.88, postTop - 0.55, 0.72);
      sgrp.add(pod);
      this.lightPods.push(pod);
    }
    this.setStartLights(0);
  }

  /**
   * Optional racing-line guidance ribbon. Built lazily from the track's
   * smoothed curvature hint (`track.latLine`) and toggled from settings.
   */
  setRacingLine(on) {
    if (!on) {
      if (this.racingLine) {
        this.group.remove(this.racingLine);
        this.racingLine.geometry.dispose();
        this.racingLine.material.dispose();
        this.racingLine = null;
      }
      return;
    }
    if (this.racingLine) return;
    const tr = this.track;
    const n = tr.n;
    const half = 0.17;
    const yLift = 0.04;
    const pos = new Float32Array(n * 6 * 3);
    let o = 0;
    const put = (x, y, z) => {
      pos[o++] = x;
      pos[o++] = y;
      pos[o++] = z;
    };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      // Blend the hint with the next sample for a smoother ribbon.
      const li = tr.latLine ? (tr.latLine[i] * 0.72 + tr.latLine[j] * 0.28) : 0;
      const lj = tr.latLine ? (tr.latLine[i] * 0.28 + tr.latLine[j] * 0.72) : 0;
      const ax = tr.x[i] + tr.rx[i] * (li - half);
      const az = tr.z[i] + tr.rz[i] * (li - half);
      const bx = tr.x[i] + tr.rx[i] * (li + half);
      const bz = tr.z[i] + tr.rz[i] * (li + half);
      const cx = tr.x[j] + tr.rx[j] * (lj - half);
      const cz = tr.z[j] + tr.rz[j] * (lj - half);
      const dx = tr.x[j] + tr.rx[j] * (lj + half);
      const dz = tr.z[j] + tr.rz[j] * (lj + half);
      const yi = tr.y[i] + yLift;
      const yj = tr.y[j] + yLift;
      put(ax, yi, az);
      put(bx, yi, bz);
      put(dx, yj, dz);
      put(ax, yi, az);
      put(dx, yj, dz);
      put(cx, yj, cz);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.MeshBasicMaterial({
      color: 0x2ce0df,
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    mesh.name = 'racing-line';
    this.racingLine = mesh;
    this.group.add(mesh);
  }

  setStartLights(count) {
    this.lightsOn = count;
    for (let k = 0; k < this.lightPods.length; k++) {
      const on = k < count;
      this.lightPods[k].material.color.set(on ? 0xff2233 : 0x2a070a);
    }
  }

  /** Hide chunks far beyond the fog and keep the sky centred on the camera. */
  update(dt, camPos) {
    this.time += dt;
    this.sky.position.copy(camPos);
    this.sky.material.uniforms.uTime.value = this.time;
    const limit = this.look.fogFar + 60;
    for (const ch of this.chunks) {
      const c = ch.centres || this._chunkWorldCentre(ch);
      ch.centres = c;
      const dx = c.x - camPos.x;
      const dz = c.z - camPos.z;
      const visible = dx * dx + dz * dz < (limit + ch.radius) * (limit + ch.radius) * 0.55;
      for (const mesh of ch.meshes) mesh.visible = visible;
    }
  }

  dispose() {
    const shared = new Set([ICO, CONE, TYRE_CYL, TOWER_WHEEL, UNIT_CYL, UNIT_SPH, LANDMARK_CYL, LANDMARK_SPH]);
    this.group.traverse((o) => {
      if (o.isMesh) {
        if (o.geometry && !shared.has(o.geometry)) o.geometry.dispose();
        if (o.material) {
          if (Array.isArray(o.material)) o.material.forEach((m) => m.dispose());
          else o.material.dispose();
        }
      }
    });
    if (this.group.parent) this.group.parent.remove(this.group);
    this.chunks = [];
  }
}

const lerp = (a, b, t) => a + (b - a) * t;

function shade(hex, f) {
  const c = new THREE.Color(hex);
  c.multiplyScalar(f);
  return `#${c.getHexString()}`;
}
