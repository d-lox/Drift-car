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
    for (let i = 0; i < 36; i++) {
      _v.set(BOX_POSITIONS[i * 3], BOX_POSITIONS[i * 3 + 1], BOX_POSITIONS[i * 3 + 2]).applyMatrix4(_matrix);
      pos.push(_v.x, _v.y, _v.z);
      col.push(r, g, b);
    }
  }

  /** Append any geometry transformed by a Matrix4, painted one flat colour. */
  addGeometry(geometry, matrix, hex) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    const attr = g.attributes.position;
    const [r, colG, b] = this._color(hex);
    const pos = this.positions;
    const col = this.colors;
    for (let i = 0; i < attr.count; i++) {
      _v.fromBufferAttribute(attr, i).applyMatrix4(matrix);
      pos.push(_v.x, _v.y, _v.z);
      col.push(r, colG, b);
    }
    if (g !== geometry) g.dispose();
  }

  /** Quad (a,b,c,d) split into two triangles. Points are [x,y,z] arrays. */
  addQuad(a, b, c, d, hex) {
    const [r, g, bl] = this._color(hex);
    const pos = this.positions;
    const col = this.colors;
    for (const p of [a, b, c, a, c, d]) {
      pos.push(p[0], p[1], p[2]);
      col.push(r, g, bl);
    }
  }

  addTriangle(a, b, c, hex) {
    const [r, g, bl] = this._color(hex);
    const pos = this.positions;
    const col = this.colors;
    for (const p of [a, b, c]) {
      pos.push(p[0], p[1], p[2]);
      col.push(r, g, bl);
    }
  }

  get vertexCount() {
    return this.positions.length / 3;
  }

  build() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    geo.computeVertexNormals();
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
