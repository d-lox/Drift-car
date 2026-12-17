// Visual effects: persistent tyre marks, billowing drift smoke, collision
// sparks and camera shake. Everything is pooled and written into preallocated
// buffers so drifting never triggers garbage collection on a phone.

import * as THREE from 'three';

const MAX_SKID_QUADS = 1500;
const MAX_SMOKE = 240;
const MAX_SPARKS = 140;

const SKID_Y = 0.032;
const SKID_WIDTH = 0.27;

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

// ------------------------------------------------------------------ smoke ----
class ParticlePool {
  constructor(scene, count, { color, additive = false, gravity = 0, drag = 0, grow = 1, opacity = 1 }) {
    this.count = count;
    this.gravity = gravity;
    this.drag = drag;
    this.grow = grow;
    this.opacity = opacity;

    this.positions = new Float32Array(count * 3);
    this.sizes = new Float32Array(count);
    this.alphas = new Float32Array(count);
    this.vel = new Float32Array(count * 3);
    this.life = new Float32Array(count);
    this.maxLife = new Float32Array(count);
    this.baseSize = new Float32Array(count);
    this.cursor = 0;

    const geo = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1);
    this.posAttr.setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr.setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aAlpha', this.alphaAttr);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uColor: { value: new THREE.Color(color) },
        uScale: { value: 600 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        uniform float uScale;
        varying float vAlpha;
        void main() {
          vAlpha = aAlpha;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(0.1, -mv.z);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          vec2 c = gl_PointCoord - 0.5;
          float d = length(c);
          float a = smoothstep(0.5, 0.08, d) * vAlpha;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });

    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 5 : 4;
    scene.add(this.points);
  }

  spawn(x, y, z, vx, vy, vz, life, size) {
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
      if (p[i3 + 1] < 0.05 && this.gravity < 0) {
        p[i3 + 1] = 0.05;
        v[i3 + 1] *= -0.35;
      }
      sizes[i] = baseSize[i] * (1 + this.grow * t);
      // Quick fade-in, long smooth fade-out.
      const fadeIn = Math.min(1, t * 9);
      const fadeOut = (1 - t) * (1 - t);
      alphas[i] = fadeIn * fadeOut * this.opacity;
    }
    this.posAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }

  clear() {
    this.life.fill(0);
    this.alphas.fill(0);
    this.sizes.fill(0);
    this.alphaAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
  }
}

// ------------------------------------------------------------------- VFX ----
export class VFX {
  constructor(scene) {
    this.scene = scene;

    // --- Skid marks --------------------------------------------------------
    this.skidPositions = new Float32Array(MAX_SKID_QUADS * 6 * 3);
    this.skidAttr = new THREE.BufferAttribute(this.skidPositions, 3);
    this.skidAttr.setUsage(THREE.DynamicDrawUsage);
    const skidGeo = new THREE.BufferGeometry();
    skidGeo.setAttribute('position', this.skidAttr);
    skidGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.skidMaterial = new THREE.MeshBasicMaterial({
      color: 0x0d1014,
      transparent: true,
      opacity: 0.52,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -4,
    });
    this.skidMesh = new THREE.Mesh(skidGeo, this.skidMaterial);
    this.skidMesh.frustumCulled = false;
    this.skidMesh.renderOrder = 1;
    scene.add(this.skidMesh);
    this.skidCursor = 0;
    this.skidFilled = 0;
    this.skidDirty = false;
    this.skidPrev = [null, null]; // rear-left, rear-right contact points

    // --- Particles ---------------------------------------------------------
    this.smoke = new ParticlePool(scene, MAX_SMOKE, {
      color: 0xe9edf1,
      additive: false,
      gravity: 0.35,
      drag: 1.6,
      grow: 2.7,
      opacity: 0.5,
    });
    this.sparks = new ParticlePool(scene, MAX_SPARKS, {
      color: 0xffb14a,
      additive: true,
      gravity: -13,
      drag: 0.6,
      grow: 0.0,
      opacity: 1.0,
    });

    this.smokeAccum = 0;
    this.shake = 0;
    this.shakeTime = 0;
    this.shakeOffset = new THREE.Vector3();
  }

  setViewportHeight(px) {
    this.smoke.material.uniforms.uScale.value = px * 0.62;
    this.sparks.material.uniforms.uScale.value = px * 0.42;
  }

  _pushSkidQuad(ax, az, bx, bz, width) {
    let dx = bx - ax;
    let dz = bz - az;
    const len = Math.hypot(dx, dz);
    if (len < 1e-4) return;
    dx /= len;
    dz /= len;
    // Perpendicular in the ground plane.
    const px = -dz * width * 0.5;
    const pz = dx * width * 0.5;
    const aLx = ax + px;
    const aLz = az + pz;
    const aRx = ax - px;
    const aRz = az - pz;
    const bLx = bx + px;
    const bLz = bz + pz;
    const bRx = bx - px;
    const bRz = bz - pz;
    const o = this.skidCursor * 18;
    const p = this.skidPositions;
    // Two triangles: aL, bL, bR and aL, bR, aR.
    p[o] = aLx; p[o + 1] = SKID_Y; p[o + 2] = aLz;
    p[o + 3] = bLx; p[o + 4] = SKID_Y; p[o + 5] = bLz;
    p[o + 6] = bRx; p[o + 7] = SKID_Y; p[o + 8] = bRz;
    p[o + 9] = aLx; p[o + 10] = SKID_Y; p[o + 11] = aLz;
    p[o + 12] = bRx; p[o + 13] = SKID_Y; p[o + 14] = bRz;
    p[o + 15] = aRx; p[o + 16] = SKID_Y; p[o + 17] = aRz;
    this.skidCursor = (this.skidCursor + 1) % MAX_SKID_QUADS;
    this.skidFilled = Math.min(MAX_SKID_QUADS, this.skidFilled + 1);
    this.skidDirty = true;
  }

  /** Emit tyre smoke + sparks at a world position. */
  emitSmoke(x, y, z, vx, vz, strength = 1) {
    this.smoke.spawn(
      x + rand(-0.25, 0.25),
      y + rand(0.1, 0.3),
      z + rand(-0.25, 0.25),
      vx * 0.28 + rand(-0.7, 0.7),
      rand(0.55, 1.35) * (0.7 + strength * 0.5),
      vz * 0.28 + rand(-0.7, 0.7),
      rand(0.65, 1.25) * (0.8 + strength * 0.35),
      rand(0.55, 1.05) * (0.75 + strength * 0.35),
    );
  }

  emitSparks(x, y, z, vx, vz, count = 14, strength = 1) {
    for (let i = 0; i < count; i++) {
      this.sparks.spawn(
        x + rand(-0.2, 0.2),
        y + rand(0.15, 0.5),
        z + rand(-0.2, 0.2),
        vx * 0.35 + rand(-4.5, 4.5) * strength,
        rand(1.2, 4.8) * strength,
        vz * 0.35 + rand(-4.5, 4.5) * strength,
        rand(0.22, 0.55),
        rand(0.07, 0.16),
      );
    }
  }

  addShake(amount) {
    this.shake = Math.min(1.0, Math.max(this.shake, amount));
  }

  /**
   * Per-frame effect update.
   * @param {number} dt
   * @param {object} car  physics telemetry (x, z, yaw, vx, vz, speed, slipDeg, handbrake, lockedRear)
   * @param {object} fx   { skidding, intensity, offRoad }
   */
  update(dt, car, fx) {
    const cosY = Math.cos(car.yaw);
    const sinY = Math.sin(car.yaw);

    // Rear wheel contact positions (local x = +-0.86, z = -1.34).
    const wheels = [
      { x: car.x + cosY * -0.86 + sinY * -1.34, z: car.z + -sinY * -0.86 + cosY * -1.34 },
      { x: car.x + cosY * 0.86 + sinY * -1.34, z: car.z + -sinY * 0.86 + cosY * -1.34 },
    ];

    const skidding = fx.skidding && car.speed > 2.2;
    for (let w = 0; w < 2; w++) {
      const cur = wheels[w];
      if (skidding) {
        const prev = this.skidPrev[w];
        if (prev) {
          const dx = cur.x - prev.x;
          const dz = cur.z - prev.z;
          const dist = Math.hypot(dx, dz);
          if (dist > 0.22 && dist < 4.0) {
            this._pushSkidQuad(prev.x, prev.z, cur.x, cur.z, SKID_WIDTH);
            this.skidPrev[w] = { x: cur.x, z: cur.z };
          } else if (dist >= 4.0) {
            this.skidPrev[w] = { x: cur.x, z: cur.z };
          }
        } else {
          this.skidPrev[w] = { x: cur.x, z: cur.z };
        }
      } else {
        this.skidPrev[w] = null;
      }
    }
    if (this.skidDirty) {
      this.skidAttr.needsUpdate = true;
      this.skidDirty = false;
    }

    // Smoke emission scales with how hard the rear tyres are sliding.
    if (skidding) {
      const intensity = clamp(fx.intensity ?? 1, 0, 2);
      this.smokeAccum += dt * (16 + intensity * 42);
      let guard = 0;
      while (this.smokeAccum >= 1 && guard++ < 8) {
        this.smokeAccum -= 1;
        const w = Math.random() < 0.5 ? 0 : 1;
        const wp = wheels[w];
        this.emitSmoke(wp.x, 0.18, wp.z, car.vx, car.vz, intensity);
      }
    } else {
      this.smokeAccum = 0;
    }
    // A little dust when scraping along the kerb at speed.
    if (fx.scraping && car.speed > 6) {
      const side = fx.scrapeSide || 1;
      const cx = car.x + cosY * side * 0.95;
      const cz = car.z - sinY * side * 0.95;
      if (Math.random() < dt * 28) this.emitSmoke(cx, 0.2, cz, car.vx, car.vz, 0.5);
    }

    this.smoke.update(dt);
    this.sparks.update(dt);

    // Camera shake decay.
    this.shakeTime += dt;
    this.shake = Math.max(0, this.shake - dt * 2.4);
    if (this.shake > 0.001) {
      const a = this.shake * this.shake;
      this.shakeOffset.set(
        Math.sin(this.shakeTime * 71.3) * 0.32 * a + Math.sin(this.shakeTime * 37.1) * 0.16 * a,
        Math.sin(this.shakeTime * 59.7) * 0.24 * a,
        0,
      );
    } else {
      this.shakeOffset.set(0, 0, 0);
    }
  }

  /** Wipe all skid marks and particles (used when restarting a run). */
  clear() {
    this.skidPositions.fill(0);
    this.skidAttr.needsUpdate = true;
    this.skidCursor = 0;
    this.skidFilled = 0;
    this.skidPrev = [null, null];
    this.smoke.clear();
    this.sparks.clear();
    this.smokeAccum = 0;
    this.shake = 0;
  }
}
