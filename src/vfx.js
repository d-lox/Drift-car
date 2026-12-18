// Visual effects for Apex GP: pooled tyre smoke, grass/gravel dust, collision
// and plank sparks, persistent tyre marks laid on the road surface, ERS exhaust
// glow and camera-attached speed streaks. All buffers are preallocated.

import * as THREE from 'three';

const MAX_SKID_QUADS = 1600;
const MAX_SMOKE = 220;
const MAX_SPARKS = 160;
const MAX_STREAKS = 46;
const MAX_RAIN = 420;

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function makeDotTexture() {
  // Soft radial sprite generated on an offscreen canvas (skipped headlessly).
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.45, 'rgba(255,255,255,0.55)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

class ParticlePool {
  constructor(scene, count, { color, additive = false, gravity = 0, drag = 0, grow = 1, opacity = 1, texture = null }) {
    this.count = count;
    this.gravity = gravity;
    this.drag = drag;
    this.grow = grow;
    this.opacity = opacity;
    this.cursor = 0;

    this.positions = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.alphas = new Float32Array(count);
    this.colors = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.maxLife = new Float32Array(count);
    this.baseSize = new Float32Array(count);
    this.baseR = new Float32Array(count);
    this.baseG = new Float32Array(count);
    this.baseB = new Float32Array(count);
    this.baseColor = new THREE.Color(color);

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    this.colorAttr = new THREE.BufferAttribute(this.colors, 3);
    for (const a of [this.posAttr, this.sizeAttr, this.alphaAttr, this.colorAttr]) a.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);
    geo.setAttribute('aColor', this.colorAttr);

    const uniforms = {
      uColor: { value: new THREE.Color(0xffffff) },
      uScale: { value: 600 },
      uTex: { value: texture },
      uUseTex: { value: texture ? 1 : 0 },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute vec3 aColor;
        uniform float uScale;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vAlpha = aAlpha;
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform sampler2D uTex;
        uniform float uUseTex;
        varying float vAlpha;
        varying vec3 vColor;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          float shape = smoothstep(0.5, 0.06, d);
          float a = shape * vAlpha;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vColor * uColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 6 : 5;
    scene.add(this.points);
    this.geo = geo;
  }

  spawn(x, y, z, vx, vy, vz, life, size, color = null) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.count;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.vel[i3] = vx;
    this.vel[i3 + 1] = vy;
    this.vel[i3 + 2] = vz;
    this.life[i] = life;
    this.maxLife[i] = life;
    this.baseSize[i] = size;
    this.sizes[i] = size;
    this.alphas[i] = 0;
    if (color) {
      this.baseR[i] = color.r;
      this.baseG[i] = color.g;
      this.baseB[i] = color.b;
    } else {
      this.baseR[i] = this.baseColor.r;
      this.baseG[i] = this.baseColor.g;
      this.baseB[i] = this.baseColor.b;
    }
    this.colors[i3] = this.baseR[i];
    this.colors[i3 + 1] = this.baseG[i];
    this.colors[i3 + 2] = this.baseB[i];
  }

  update(dt) {
    const { positions: p, vel: v, life, maxLife, sizes, alphas, baseSize } = this;
    const damp = Math.exp(-this.drag * dt);
    for (let i = 0; i < this.count; i++) {
      if (life[i] <= 0) continue;
      life[i] -= dt;
      const i3 = i * 3;
      if (life[i] <= 0) {
        alphas[i] = 0;
        sizes[i] = 0;
        continue;
      }
      const t = 1 - life[i] / maxLife[i];
      v[i3] *= damp;
      v[i3 + 1] = v[i3 + 1] * damp + this.gravity * dt;
      v[i3 + 2] *= damp;
      p[i3] += v[i3] * dt;
      p[i3 + 1] += v[i3 + 1] * dt;
      p[i3 + 2] += v[i3 + 2] * dt;
      sizes[i] = baseSize[i] * (1 + this.grow * t);
      const fadeIn = Math.min(1, t * 9);
      const fadeOut = (1 - t) * (1 - t);
      alphas[i] = fadeIn * fadeOut * this.opacity;
    }
    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.alphas.fill(0);
    this.sizes.fill(0);
    this.alphaAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }
}

const _c = new THREE.Color();

export class VFX {
  constructor(scene, { particles = 1 } = {}) {
    this.scene = scene;
    this.amount = clamp(particles, 0.2, 1.5);
    this.dotTex = makeDotTexture();

    // ---- Tyre marks --------------------------------------------------------
    this.skidPositions = new Float32Array(MAX_SKID_QUADS * 6 * 3);
    this.skidAttr = new THREE.BufferAttribute(this.skidPositions, 3);
    this.skidAttr.setUsage(THREE.DynamicDrawUsage);
    const skidGeo = new THREE.BufferGeometry();
    skidGeo.setAttribute('position', this.skidAttr);
    skidGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.skidMaterial = new THREE.MeshBasicMaterial({
      color: 0x07090c,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.skidMesh = new THREE.Mesh(skidGeo, this.skidMaterial);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 2;
    scene.add(this.skidMesh);
    this.skidCursor = 0;
    this.skidFilled = 0;
    this.skidDirty = false;
    this.skidPrev = [null, null, null, null];

    // ---- Particle pools ----------------------------------------------------
    this.smoke = new ParticlePool(scene, MAX_SMOKE, {
      color: 0xe9edf1,
      gravity: 0.3,
      drag: 1.5,
      grow: 2.8,
      opacity: 0.42,
    });
    this.dust = new ParticlePool(scene, Math.round(MAX_SMOKE * 0.6), {
      color: 0xc9b089,
      gravity: -2.2,
      drag: 1.1,
      grow: 2.0,
      opacity: 0.55,
    });
    this.sparks = new ParticlePool(scene, MAX_SPARKS, {
      color: 0xffb14a,
      additive: true,
      gravity: -14,
      drag: 0.5,
      grow: 0.0,
      opacity: 1.0,
    });
    this.boost = new ParticlePool(scene, 120, {
      color: 0x4fd8ff,
      additive: true,
      gravity: 1.5,
      drag: 2.6,
      grow: 1.8,
      opacity: 0.85,
    });

    // ---- Speed streaks attached to the camera ------------------------------
    this.streakMat = new THREE.LineBasicMaterial({
      color: 0xcfe9ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: false,
      fog: false,
      toneMapped: false,
    });
    const streakPos = new Float32Array(MAX_STREAKS * 2 * 3);
    const sgeo = new THREE.BufferGeometry();
    sgeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
    this.streakPositions = streakPos;
    this.streakAttr = sgeo.attributes.position;
    this.streakAttr.setUsage(THREE.DynamicDrawUsage);
    this.streaks = new THREE.LineSegments(sgeo, this.streakMat);
    this.streaks.frustumCulled = false;
    this.streaks.renderOrder = 20;
    this.streaks.visible = false;
    this.streakData = [];
    for (let i = 0; i < MAX_STREAKS; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = rand(2.2, 5.4);
      this.streakData.push({ x: Math.cos(a) * r, y: Math.sin(a) * r * 0.62, z: 0, len: rand(1.4, 3.4), speed: rand(34, 58) });
    }
    this.streakGeo = sgeo;
    this.streakTime = 0;

    // ---- Exhaust glow (additive sprite-like quad following the player) -----
    this.glowMat = new THREE.MeshBasicMaterial({
      color: 0x47d6ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      side: THREE.DoubleSide,
    });
    this.glowMesh = new THREE.Mesh(new THREE.ConeGeometry(0.22, 1.5, 10, 1, true), this.glowMat);
    this.glowMesh.rotation.x = -Math.PI / 2;
    this.glowMesh.visible = false;
    this.glowMesh.frustumCulled = false;
    scene.add(this.glowMesh);

    // ---- Rain streaks (camera-space so they always surround the player) -----
    this.rainMat = new THREE.LineBasicMaterial({
      color: 0xb9d3ff,
      transparent: true,
      opacity: 0,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    });
    const rainPos = new Float32Array(MAX_RAIN * 2 * 3);
    const rgeo = new THREE.BufferGeometry();
    rgeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    this.rainPositions = rainPos;
    this.rainAttr = rgeo.attributes.position;
    this.rainAttr.setUsage(THREE.DynamicDrawUsage);
    this.rain = new THREE.LineSegments(rgeo, this.rainMat);
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 18;
    this.rain.visible = false;
    this.rainGeo = rgeo;
    this.rainData = [];
    for (let i = 0; i < MAX_RAIN; i++) {
      this.rainData.push({
        x: rand(-16, 16),
        y: rand(-5, 7),
        z: rand(-18, 3),
        len: rand(0.55, 1.35),
        speed: rand(19, 30),
      });
    }
    this.wetness = 0;
    this.rainLevel = 0;
    this.sprayAccum = 0;

    this.smokeAccum = 0;
    this.dustAccum = 0;
    this.boostAccum = 0;
    this.sparkAccum = 0;
    this.shake = 0;
    this.shakeTime = 0;
    this.shakeOffset = new THREE.Vector3();
    this.boostLevel = 0;
  }

  /** Weather drives rain streaks, wet spray and a darker, mistier look. */
  setWeather(weather) {
    this.wetness = clamp(Number(weather?.wetness || 0), 0, 1);
    this.rainLevel = clamp(Number(weather?.rain || 0), 0, 1);
    this.rainMat.opacity = 0.18 + this.rainLevel * 0.32;
    this.rain.visible = this.rainLevel > 0.01;
  }

  setQuality(particles) {
    this.amount = clamp(Number(particles) || 1, 0.2, 1.5);
  }

  setViewportHeight(px) {
    this.smoke.material.uniforms.uScale.value = px * 0.62;
    this.dust.material.uniforms.uScale.value = px * 0.56;
    this.sparks.material.uniforms.uScale.value = px * 0.44;
    this.boost.material.uniforms.uScale.value = px * 0.5;
  }

  attachCamera(camera) {
    if (this.streaks.parent) this.streaks.parent.remove(this.streaks);
    if (this.rain.parent) this.rain.parent.remove(this.rain);
    if (camera) {
      if (!this.streaks.parent) camera.add(this.streaks);
      if (!this.rain.parent) camera.add(this.rain);
      this.streaks.position.set(0, 0, 0);
      this.rain.position.set(0, 0, 0);
    }
  }

  _pushSkidQuad(a, b, width) {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    const nx = -dz / len;
    const nz = dx / len;
    const hw = width * 0.5;
    const aL = [a.x + nx * hw, a.y, a.z + nz * hw];
    const aR = [a.x - nx * hw, a.y, a.z - nz * hw];
    const bL = [b.x + nx * hw, b.y, b.z + nz * hw];
    const bR = [b.x - nx * hw, b.y, b.z - nz * hw];
    const o = this.skidCursor * 18;
    const p = this.skidPositions;
    p[o] = aL[0]; p[o + 1] = aL[1]; p[o + 2] = aL[2];
    p[o + 3] = bL[0]; p[o + 4] = bL[1]; p[o + 5] = bL[2];
    p[o + 6] = bR[0]; p[o + 7] = bR[1]; p[o + 8] = bR[2];
    p[o + 9] = aL[0]; p[o + 10] = aL[1]; p[o + 11] = aL[2];
    p[o + 12] = bR[0]; p[o + 13] = bR[1]; p[o + 14] = bR[2];
    p[o + 15] = aR[0]; p[o + 16] = aR[1]; p[o + 17] = aR[2];
    this.skidCursor = (this.skidCursor + 1) % MAX_SKID_QUADS;
    this.skidFilled = Math.min(MAX_SKID_QUADS, this.skidFilled + 1);
    this.skidDirty = true;
  }

  /** Smoke puff blown off a sliding/locked tyre. */
  emitSmoke(x, y, z, vx, vz, strength = 1) {
    this.smoke.spawn(
      x + rand(-0.2, 0.2),
      y + rand(0.1, 0.3),
      z + rand(-0.2, 0.2),
      vx * 0.3 + rand(-0.8, 0.8),
      rand(0.5, 1.3) * (0.7 + strength * 0.5),
      vz * 0.3 + rand(-0.8, 0.8),
      rand(0.55, 1.1) * (0.8 + strength * 0.3),
      rand(0.45, 0.95) * (0.75 + strength * 0.35),
    );
  }

  /** Dust or grass kicked up when running wide. */
  emitDust(x, y, z, vx, vz, colorHex = '#c9b089') {
    _c.set(colorHex);
    this.dust.spawn(
      x + rand(-0.15, 0.15),
      y + rand(0.05, 0.2),
      z + rand(-0.15, 0.15),
      vx * 0.25 + rand(-1.6, 1.6),
      rand(0.8, 2.4),
      vz * 0.25 + rand(-1.6, 1.6),
      rand(0.4, 0.85),
      rand(0.35, 0.7),
      _c,
    );
  }

  emitSparks(x, y, z, vx, vz, count = 14, strength = 1, colorHex = null) {
    if (colorHex) _c.set(colorHex);
    else _c.set('#ffb14a');
    const n = Math.max(1, Math.round(count * clamp(this.amount, 0.5, 1.2)));
    for (let i = 0; i < n; i++) {
      // Slight colour variation toward white-hot.
      const col = _c.clone().lerp(new THREE.Color(0xffffff), rand(0, 0.45));
      this.sparks.spawn(
        x + rand(-0.2, 0.2),
        y + rand(0.05, 0.35),
        z + rand(-0.2, 0.2),
        vx * 0.35 + rand(-4.5, 4.5) * strength,
        rand(1.0, 4.4) * strength,
        vz * 0.35 + rand(-4.5, 4.5) * strength,
        rand(0.2, 0.5),
        rand(0.06, 0.15),
        col,
      );
    }
  }

  addShake(amount) {
    this.shake = Math.min(1.0, Math.max(this.shake, amount));
  }

  /**
   * Advance all effects.
   * @param {number} dt
   * @param {object} st  player state: { x,y,z,yaw,vx,vz,speed, slipDeg, lockup, wheelspin, throttle, boostActive, boost, offTrack, onKerb, surface, braking, cameraShake, speedFx }
   */
  update(dt, st, camera = null) {
    const cosY = Math.cos(st.yaw);
    const sinY = Math.sin(st.yaw);
    // Right vector (cos yaw, -sin yaw); forward (-sin yaw, -cos yaw).
    const fx = -sinY;
    const fz = -cosY;
    const rx = cosY;
    const rz = -sinY;
    const speed = st.speed || 0;

    const wheelLocal = [
      { lx: 0.8, lz: -1.9, rear: false }, // fronts (lockups)
      { lx: -0.8, lz: -1.9, rear: false },
      { lx: 0.76, lz: 1.62, rear: true }, // rears (wheelspin / slides)
      { lx: -0.76, lz: 1.62, rear: true },
    ];
    const slip = Math.abs(st.slipDeg || 0);
    const lock = st.lockup || 0;
    const spin = st.wheelspin || 0;
    this.lock = lock;
    this.spin = spin;
    this.slip = slip;

    // How much each axle marks the road.
    const rearSlide = clamp((slip - 7) / 14, 0, 1);
    const rearMark = speed > 2.2 ? clamp(Math.max(spin * 1.1, rearSlide * 0.95, st.braking > 0.6 && slip > 4 ? 0.5 : 0), 0, 1) : 0;
    const frontMark = speed > 2.2 ? clamp(lock * 1.15, 0, 1) : 0;
    const skidAmount = Math.max(rearMark, frontMark);

    for (let w = 0; w < 4; w++) {
      const wl = wheelLocal[w];
      const amount = wl.rear ? rearMark : frontMark;
      // local (lx, lz) in world: p + right*lx + forward*(-lz)? forward = -Z, so local z maps to forward * -lz.
      const px = st.x + rx * wl.lx + fx * -wl.lz;
      const pz = st.z + rz * wl.lx + fz * -wl.lz;
      const py = (st.y ?? 0) + (st.onKerb ? 0.045 : 0.03);
      if (amount > 0.2 && !st.inPit) {
        const prev = this.skidPrev[w];
        if (prev) {
          const dist = Math.hypot(px - prev.x, pz - prev.z);
          if (dist > 0.24 && dist < 5.0) {
            this._pushSkidQuad(prev, { x: px, y: py, z: pz }, 0.3 + amount * 0.08);
            this.skidPrev[w] = { x: px, y: py, z: pz };
          } else if (dist >= 5.0) {
            this.skidPrev[w] = { x: px, y: py, z: pz };
          }
        } else {
          this.skidPrev[w] = { x: px, y: py, z: pz };
        }
      } else {
        this.skidPrev[w] = null;
      }
    }
    if (this.skidDirty) {
      this.skidAttr.needsUpdate = true;
      this.skidDirty = false;
    }

    // Smoke from sliding rears and locked fronts.
    const smokeRate = (Math.max(rearMark * 30, frontMark * 22) * this.amount);
    if (smokeRate > 1) {
      this.smokeAccum += dt * smokeRate;
      let guard = 0;
      while (this.smokeAccum >= 1 && guard++ < 8) {
        this.smokeAccum -= 1;
        const front = Math.random() < frontMark * 0.6 && frontMark > rearMark * 0.9;
        const side = Math.random() < 0.5 ? -1 : 1;
        const lx = front ? side * 0.8 : side * 0.76;
        const lz = front ? -1.9 : 1.62;
        const px = st.x + rx * lx + fx * -lz;
        const pz = st.z + rz * lx + fz * -lz;
        this.emitSmoke(px, (st.y ?? 0) + 0.15, pz, st.vx || 0, st.vz || 0, front ? frontMark : rearMark);
      }
    } else {
      this.smokeAccum = 0;
    }

    // Rain spray kicked up behind the rear tyres on a wet track.
    if (this.wetness > 0.2 && speed > 12) {
      const rate = clamp(speed * 0.42, 5, 46) * this.wetness * this.amount;
      this.sprayAccum += dt * rate;
      let guard = 0;
      while (this.sprayAccum >= 1 && guard++ < 6) {
        this.sprayAccum -= 1;
        const side = Math.random() < 0.5 ? -1 : 1;
        const lx = side * 0.76 + rand(-0.15, 0.15);
        const lz = 1.62 + rand(-0.2, 0.3);
        const px = st.x + rx * lx + fx * -lz;
        const pz = st.z + rz * lx + fz * -lz;
        this.emitDust(px, (st.y ?? 0) + 0.16, pz, st.vx || 0, st.vz || 0, '#cfdbe8');
      }
    } else {
      this.sprayAccum = 0;
    }

    // Off-track dust / grass clippings.
    if (st.offTrack && speed > 5) {
      this.dustAccum += dt * clamp(speed * 0.55, 4, 46) * this.amount;
      const col = st.surface === 'gravel' ? '#c9b089' : st.surface === 'grass' ? '#6f8a4c' : st.surface === 'sand' ? '#d9c08e' : '#9aa0a8';
      const side = (st.lateral || 0) >= 0 ? 1 : -1;
      let guard = 0;
      while (this.dustAccum >= 1 && guard++ < 6) {
        this.dustAccum -= 1;
        const lx = side * 0.76 + rand(-0.2, 0.2);
        const lz = -1.62 + rand(-0.5, 0.5);
        this.emitDust(st.x + rx * lx + fx * -lz, (st.y ?? 0) + 0.1, st.z + rz * lx + fz * -lz, st.vx || 0, st.vz || 0, col);
      }
    } else {
      this.dustAccum = 0;
    }

    // Plank sparks when bottoming out at speed or scraping a barrier.
    const scraping = (st.wallScrape || 0) > 0.05;
    if (scraping && speed > 3) {
      this.sparkAccum += dt * 70 * this.amount;
      const side = st.wallSide || 1;
      let guard = 0;
      while (this.sparkAccum >= 1 && guard++ < 8) {
        this.sparkAccum -= 1;
        const px = st.x + rx * side * 1.0;
        const pz = st.z + rz * side * 1.0;
        this.emitSparks(px, (st.y ?? 0) + 0.3, pz, st.vx || 0, st.vz || 0, 2, 0.8);
      }
    } else {
      this.sparkAccum = Math.max(0, this.sparkAccum - dt * 20);
    }

    // ERS boost plume + exhaust glow quad.
    const targetBoost = st.boostActive ? 1 : 0;
    this.boostLevel += (targetBoost - this.boostLevel) * Math.min(1, dt * 9);
    if (this.boostLevel > 0.03) {
      this.boostAccum += dt * 44 * this.boostLevel * this.amount;
      const ex = st.x + fx * 2.25;
      const ez = st.z + fz * 2.25;
      const ey = (st.y ?? 0) + 0.52;
      const col = _c.set('#4fd8ff');
      let guard = 0;
      while (this.boostAccum >= 1 && guard++ < 8) {
        this.boostAccum -= 1;
        this.boost.spawn(
          ex + rand(-0.08, 0.08),
          ey + rand(-0.05, 0.05),
          ez + rand(-0.08, 0.08),
          (st.vx || 0) * 0.35 - fx * rand(3, 8) + rand(-0.8, 0.8),
          rand(-0.2, 0.8),
          (st.vz || 0) * 0.35 - fz * rand(3, 8) + rand(-0.8, 0.8),
          rand(0.16, 0.32),
          rand(0.14, 0.28),
          col,
        );
      }
      this.glowMesh.visible = true;
      this.glowMesh.position.set(ex, ey, ez);
      // Cone points backward along the car's rear (+local Z).
      this.glowMesh.quaternion.setFromEuler(new THREE.Euler(Math.PI / 2, st.yaw, 0, 'YXZ'));
      const flicker = 0.75 + 0.25 * Math.sin(this.shakeTime * 80 + speed);
      this.glowMat.opacity = 0.55 * this.boostLevel * flicker;
      const gs = 0.75 + 0.35 * this.boostLevel;
      this.glowMesh.scale.set(gs, 0.7 + 0.5 * this.boostLevel, gs);
    } else {
      this.glowMesh.visible = false;
      this.boostAccum = 0;
    }

    // Speed streaks (camera-local).
    this.streakTime += dt;
    const streakTarget = st.speedFx && camera && speed > 46 ? clamp((speed - 46) / 36, 0, 1) : 0;
    this.streakMat.opacity += (streakTarget * 0.42 - this.streakMat.opacity) * Math.min(1, dt * 6);
    this.streakGeo.visible = this.streakMat.opacity > 0.01;
    if (this.streaks.parent) this.streaks.visible = this.streakGeo.visible;
    if (this.streakGeo.visible) {
      const p = this.streakPositions;
      const lenScale = 0.6 + streakTarget * 1.3;
      for (let i = 0; i < MAX_STREAKS; i++) {
        const s = this.streakData[i];
        s.z += s.speed * dt * (0.5 + streakTarget);
        if (s.z > 2) {
          const a = Math.random() * Math.PI * 2;
          const r = rand(2.0, 5.6);
          s.x = Math.cos(a) * r;
          s.y = Math.sin(a) * r * 0.62;
          s.z = -rand(26, 42);
        }
        const o = i * 6;
        p[o] = s.x;
        p[o + 1] = s.y;
        p[o + 2] = s.z;
        p[o + 3] = s.x;
        p[o + 4] = s.y;
        p[o + 5] = s.z - s.len * lenScale;
      }
      this.streakAttr.needsUpdate = true;
    }

    // Falling rain streaks in camera space.
    if (this.rainLevel > 0.01) {
      this.rain.visible = true;
      const count = Math.max(1, Math.round(MAX_RAIN * this.rainLevel * clamp(this.amount, 0.35, 1.2)));
      const p = this.rainPositions;
      const slant = 0.18 + this.rainLevel * 0.16;
      for (let i = 0; i < count; i++) {
        const d = this.rainData[i];
        d.y -= d.speed * dt;
        d.z += d.speed * 0.16 * dt;
        if (d.y < -5) {
          d.y = 6 + Math.random() * 2;
          d.x = rand(-16, 16);
          d.z = rand(-20, 1);
        }
        const o = i * 6;
        p[o] = d.x;
        p[o + 1] = d.y;
        p[o + 2] = d.z;
        p[o + 3] = d.x + slant * d.len;
        p[o + 4] = d.y + d.len;
        p[o + 5] = d.z;
      }
      this.rainGeo.setDrawRange(0, count * 2);
      this.rainAttr.needsUpdate = true;
    } else {
      this.rain.visible = false;
    }

    this.smoke.update(dt);
    this.dust.update(dt);
    this.sparks.update(dt);
    this.boost.update(dt);

    // Camera shake.
    this.shakeTime += dt;
    this.shake = Math.max(0, this.shake - dt * 2.4);
    const shakeScale = st.cameraShake ?? 1;
    if (this.shake > 0.001 && shakeScale > 0) {
      const a = this.shake * this.shake * shakeScale;
      this.shakeOffset.set(
        Math.sin(this.shakeTime * 71.3) * 0.3 * a + Math.sin(this.shakeTime * 37.1) * 0.15 * a,
        Math.sin(this.shakeTime * 59.7) * 0.22 * a,
        0,
      );
    } else {
      this.shakeOffset.set(0, 0, 0);
    }
  }

  /** Wipe skid marks and particles (new race / scene switch). */
  clear() {
    this.skidPositions.fill(0);
    this.skidAttr.needsUpdate = true;
    this.skidCursor = 0;
    this.skidFilled = 0;
    this.skidPrev = [null, null, null, null];
    this.smoke.clear();
    this.dust.clear();
    this.sparks.clear();
    this.boost.clear();
    this.smokeAccum = 0;
    this.dustAccum = 0;
    this.sparkAccum = 0;
    this.boostAccum = 0;
    this.boostLevel = 0;
    this.sprayAccum = 0;
    this.shake = 0;
    this.glowMesh.visible = false;
    this.shakeOffset.set(0, 0, 0);
    this.streakMat.opacity = 0;
  }

  dispose() {
    const s = this.scene;
    for (const m of [this.skidMesh, this.smoke.points, this.dust.points, this.sparks.points, this.boost.points, this.glowMesh]) {
      if (m.parent) m.parent.remove(m);
      if (m.geometry) m.geometry.dispose();
    }
    for (const m of [this.skidMaterial, this.smoke.material, this.dust.material, this.sparks.material, this.boost.material, this.streakMat, this.glowMat, this.rainMat]) m.dispose();
    if (this.streaks.parent) this.streaks.parent.remove(this.streaks);
    if (this.rain.parent) this.rain.parent.remove(this.rain);
    this.streakGeo.dispose();
    this.rainGeo.dispose();
    if (this.dotTex) this.dotTex.dispose();
    this.scene = s;
  }
}
