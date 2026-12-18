// Tiny helper that bakes coloured triangles into one BufferGeometry so a whole
// low-poly chunk or car body can be drawn in a single draw call.

import * as THREE from 'three';

const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
const BOX_POSITIONS = UNIT_BOX.attributes.position.array;

const _matrix = new THREE.Matrix4();
const _quat = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _pos = new THREE.Vector3();
const _scale = new THREE.Vector3();
const _v = new THREE.Vector3();
const _n = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _normalMatrix = new THREE.Matrix3();

const colorCache = new Map();
/** sRGB hex -> cached linear THREE.Color (ColorManagement handles conversion). */
export function linearColor(hex) {
  let c = colorCache.get(hex);
  if (!c) {
    c = new THREE.Color(hex);
    colorCache.set(hex, c);
  }
  return c;
}

export class MeshBuilder {
  constructor() {
    this.positions = [];
    this.colors = [];
    this.normals = [];
  }

  /** Face normal for the triangle starting at vertex index `start`, pushed for all 3 vertices. */
  _faceNormals(start) {
    const p = this.positions;
    const nrm = this.normals;
    for (let t = start; t < p.length; t += 9) {
      _e1.set(p[t + 3] - p[t], p[t + 4] - p[t + 1], p[t + 5] - p[t + 2]);
      _e2.set(p[t + 6] - p[t], p[t + 7] - p[t + 1], p[t + 8] - p[t + 2]);
      _n.crossVectors(_e1, _e2);
      const len = _n.length();
      if (len > 1e-9) _n.multiplyScalar(1 / len);
      else _n.set(0, 1, 0);
      nrm.push(_n.x, _n.y, _n.z, _n.x, _n.y, _n.z, _n.x, _n.y, _n.z);
    }
  }

  _color(hex) {
    const c = linearColor(hex);
    return [c.r, c.g, c.b];
  }

  /** Axis-aligned box centred at (cx,cy,cz), rotated by Euler YXZ (yaw, pitch, roll). */
  addBox(cx, cy, cz, sx, sy, sz, hex, yaw = 0, pitch = 0, roll = 0) {
    _euler.set(pitch, yaw, roll, 'YXZ');
    _quat.setFromEuler(_euler);
    _pos.set(cx, cy, cz);
    _scale.set(sx, sy, sz);
    _matrix.compose(_pos, _quat, _scale);

    const [r, g, b] = this._color(hex);
    const pos = this.positions;
    const col = this.colors;
    const start = pos.length;
    for (let i = 0; i < 36; i++) {
      _v.set(BOX_POSITIONS[i * 3], BOX_POSITIONS[i * 3 + 1], BOX_POSITIONS[i * 3 + 2]).applyMatrix4(_matrix);
      pos.push(_v.x, _v.y, _v.z);
      col.push(r, g, b);
    }
    this._faceNormals(start);
  }

  /** Append any geometry transformed by a Matrix4, painted one colour. Keeps original smooth normals. */
  addGeometry(geometry, matrix, hex) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const attr = g.attributes.position;
    const normAttr = g.attributes.normal;
    const [r, colG, b] = this._color(hex);
    const pos = this.positions;
    const col = this.colors;
    const nrm = this.normals;
    const start = pos.length;
    if (normAttr) {
      _normalMatrix.getNormalMatrix(matrix);
      for (let i = 0; i < attr.count; i++) {
        _v.fromBufferAttribute(attr, i).applyMatrix4(matrix);
        pos.push(_v.x, _v.y, _v.z);
        col.push(r, colG, b);
        _n.fromBufferAttribute(normAttr, i).applyMatrix3(_normalMatrix).normalize();
        nrm.push(_n.x, _n.y, _n.z);
      }
    } else {
      for (let i = 0; i < attr.count; i++) {
        _v.fromBufferAttribute(attr, i).applyMatrix4(matrix);
        pos.push(_v.x, _v.y, _v.z);
        col.push(r, colG, b);
      }
      this._faceNormals(start);
    }
    if (g !== geometry) g.dispose();
  }

  /** Quad (a,b,c,d) split into two triangles. Points are [x,y,z] arrays. */
  addQuad(a, b, c, d, hex) {
    const [r, g, bl] = this._color(hex);
    const pos = this.positions;
    const col = this.colors;
    const start = pos.length;
    for (const p of [a, b, c, a, c, d]) {
      pos.push(p[0], p[1], p[2]);
      col.push(r, g, bl);
    }
    this._faceNormals(start);
  }

  addTriangle(a, b, c, hex) {
    const [r, g, bl] = this._color(hex);
    const pos = this.positions;
    const col = this.colors;
    const start = pos.length;
    for (const p of [a, b, c]) {
      pos.push(p[0], p[1], p[2]);
      col.push(r, g, bl);
    }
    this._faceNormals(start);
  }

  /**
   * Box whose front (local -Z) and rear (local +Z) faces can have different
   * widths/heights: the workhorse for tapered F1 bodywork (nose, sidepods,
   * engine cover, wings). `topFront`/`topRear` raise the top face corners for
   * wedge shapes. All six faces are flat-shaded quads.
   */
  addTaperedBox(cx, cy, cz, length, wFront, hFront, wRear, hRear, hex, opts = {}) {
    const { yaw = 0, pitch = 0, roll = 0, topFront = 0, topRear = 0 } = opts;
    const hl = length / 2;
    const raw = [
      // bottom corners: front-left, front-right, rear-left, rear-right
      [-wFront / 2, -hFront / 2, -hl],
      [wFront / 2, -hFront / 2, -hl],
      [-wRear / 2, -hRear / 2, hl],
      [wRear / 2, -hRear / 2, hl],
      // top corners
      [-wFront / 2, hFront / 2 + topFront, -hl],
      [wFront / 2, hFront / 2 + topFront, -hl],
      [-wRear / 2, hRear / 2 + topRear, hl],
      [wRear / 2, hRear / 2 + topRear, hl],
    ];
    const m = composeMatrix(cx, cy, cz, yaw, pitch, roll);
    const v = raw.map((p) => {
      _v.set(p[0], p[1], p[2]).applyMatrix4(m);
      return [_v.x, _v.y, _v.z];
    });
    const [FLb, FRb, RLb, RRb, FLt, FRt, RLt, RRt] = v;
    // Front (-Z), rear (+Z), top (+Y), bottom (-Y), left (-X), right (+X)
    this.addQuad(FLb, FLt, FRt, FRb, hex);
    this.addQuad(RLb, RRb, RRt, RLt, hex);
    this.addQuad(FRt, FLt, RLt, RRt, hex);
    this.addQuad(FLb, FRb, RRb, RLb, hex);
    this.addQuad(FLb, RLb, RLt, FLt, hex);
    this.addQuad(RRb, FRb, FRt, RRt, hex);
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    if (this.normals.length === this.positions.length) {
      geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    } else {
      geo.computeVertexNormals();
    }
    geo.computeBoundingSphere();
    geo.computeBoundingBox();
    return geo;
  }
}

/** Build a transform matrix from position, yaw/pitch/roll and scale. */
export function composeMatrix(x, y, z, yaw = 0, pitch = 0, roll = 0, sx = 1, sy = 1, sz = 1, target = new THREE.Matrix4()) {
  _euler.set(pitch, yaw, roll, 'YXZ');
  _quat.setFromEuler(_euler);
  _pos.set(x, y, z);
  _scale.set(sx, sy, sz);
  return target.compose(_pos, _quat, _scale);
}
