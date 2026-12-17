// Low-poly sports coupe, built from boxes and a wedge cabin at runtime.
// All static body parts are merged into one vertex-coloured mesh; wheels are
// separate meshes so they can spin and steer.

import * as THREE from 'three';
import { MeshBuilder, composeMatrix } from './meshBuilder.js';

export const WHEEL_RADIUS = 0.36;
const WHEEL_WIDTH_HALF = 0.14;

const CAR_COLORS = {
  paint: '#ff6a2a',
  paintLight: '#ff8a4a',
  paintDark: '#c94718',
  glass: '#14232e',
  glassGlow: '#2d566d',
  trim: '#1a212b',
  trimLight: '#2a3441',
  cream: '#f7f1e6',
  tire: '#101419',
  rim: '#d8dee4',
  rimDark: '#3a4552',
};

function buildBody() {
  const mb = new MeshBuilder();
  const C = CAR_COLORS;

  // Lower body tub.
  mb.addBox(0, 0.6, 0, 1.84, 0.44, 4.2, C.paint);
  // Nose taper.
  mb.addBox(0, 0.72, 1.85, 1.78, 0.22, 0.6, C.paint);
  // Hood (pitched slightly nose-down) and trunk.
  mb.addBox(0, 0.9, 1.38, 1.72, 0.16, 1.3, C.paintLight, 0, 0.055, 0);
  mb.addBox(0, 0.9, -1.62, 1.74, 0.16, 0.86, C.paint, 0, -0.025, 0);
  // Rear haunches.
  mb.addBox(0.84, 0.82, -1.18, 0.18, 0.32, 1.22, C.paint);
  mb.addBox(-0.84, 0.82, -1.18, 0.18, 0.32, 1.22, C.paint);
  // Front fenders.
  mb.addBox(0.86, 0.83, 1.2, 0.16, 0.3, 1.25, C.paintLight);
  mb.addBox(-0.86, 0.83, 1.2, 0.16, 0.3, 1.25, C.paintLight);

  // Wedge cabin (glass) as an explicit low-poly trapezoid.
  const bw = 0.82;
  const tw = 0.63;
  const yb = 0.8;
  const yt = 1.36;
  const zbF = 0.96;
  const zbR = -1.28;
  const ztF = 0.3;
  const ztR = -0.72;
  const bfl = [-bw, yb, zbF];
  const bfr = [bw, yb, zbF];
  const bbl = [-bw, yb, zbR];
  const bbr = [bw, yb, zbR];
  const tfl = [-tw, yt, ztF];
  const tfr = [tw, yt, ztF];
  const tbl = [-tw, yt, ztR];
  const tbr = [tw, yt, ztR];
  mb.addQuad(bfl, bfr, tfr, tfl, C.glass); // windscreen
  mb.addQuad(bbr, bbl, tbl, tbr, C.glass); // rear window
  mb.addQuad(bfl, tfl, tbl, bbl, C.glass); // left side glass
  mb.addQuad(bfr, bbr, tbr, tfr, C.glass); // right side glass
  mb.addQuad(tfl, tfr, tbr, tbl, C.paint); // roof panel
  // A-pillar / C-pillar highlights.
  mb.addBox(0.68, 1.12, 0.64, 0.07, 0.82, 0.08, C.paintLight, 0, -0.82, 0);
  mb.addBox(-0.68, 1.12, 0.64, 0.07, 0.82, 0.08, C.paintLight, 0, -0.82, 0);
  mb.addBox(0.67, 1.19, -0.82, 0.08, 0.52, 0.09, C.paint, 0, 0.95, 0);
  mb.addBox(-0.67, 1.19, -0.82, 0.08, 0.52, 0.09, C.paint, 0, 0.95, 0);
  // Roof rails.
  mb.addBox(0.64, 1.37, -0.21, 0.06, 0.07, 1.05, C.paintDark);
  mb.addBox(-0.64, 1.37, -0.21, 0.06, 0.07, 1.05, C.paintDark);
  // Glossy reflections on the windscreen + side glass.
  mb.addBox(0.3, 1.11, 0.66, 0.1, 0.55, 0.04, C.glassGlow, 0, -0.82, 0);
  mb.addBox(-0.18, 1.06, -0.95, 0.06, 0.42, 0.5, C.glassGlow, 0, 0, -0.0);

  // Side skirts and sills.
  mb.addBox(0.94, 0.43, -0.05, 0.07, 0.2, 2.7, C.trim);
  mb.addBox(-0.94, 0.43, -0.05, 0.07, 0.2, 2.7, C.trim);
  // Front splitter, grille, rear diffuser.
  mb.addBox(0, 0.36, 2.05, 1.9, 0.14, 0.36, C.trim);
  mb.addBox(0, 0.58, 2.11, 0.92, 0.16, 0.08, C.trim);
  mb.addBox(0, 0.39, -2.06, 1.88, 0.17, 0.3, C.trim);
  // Exhaust tips.
  mb.addBox(0.42, 0.42, -2.17, 0.14, 0.08, 0.16, C.rimDark);
  mb.addBox(-0.42, 0.42, -2.17, 0.14, 0.08, 0.16, C.rimDark);

  // Racing stripes over hood, roof and trunk.
  for (const x of [-0.17, 0.17]) {
    mb.addBox(x, 0.985, 1.38, 0.14, 0.02, 1.24, C.cream, 0, 0.055, 0);
    mb.addBox(x, 1.4, -0.21, 0.14, 0.02, 0.99, C.cream);
    mb.addBox(x, 0.985, -1.62, 0.14, 0.02, 0.8, C.cream, 0, -0.025, 0);
  }

  // Door seams and handles.
  mb.addBox(0.931, 0.69, 0.48, 0.012, 0.42, 0.025, C.paintDark);
  mb.addBox(-0.931, 0.69, 0.48, 0.012, 0.42, 0.025, C.paintDark);
  mb.addBox(0.945, 0.84, -0.25, 0.035, 0.045, 0.22, C.trim);
  mb.addBox(-0.945, 0.84, -0.25, 0.035, 0.045, 0.22, C.trim);

  // Wing mirrors.
  mb.addBox(1.0, 0.98, 0.5, 0.22, 0.09, 0.12, C.paintDark);
  mb.addBox(-1.0, 0.98, 0.5, 0.22, 0.09, 0.12, C.paintDark);
  mb.addBox(1.08, 1.0, 0.52, 0.1, 0.07, 0.06, C.glass);
  mb.addBox(-1.08, 1.0, 0.52, 0.1, 0.07, 0.06, C.glass);

  // Rear wing.
  mb.addBox(0.6, 1.03, -1.92, 0.07, 0.26, 0.14, C.trim);
  mb.addBox(-0.6, 1.03, -1.92, 0.07, 0.26, 0.14, C.trim);
  mb.addBox(0, 1.19, -1.98, 1.66, 0.065, 0.36, C.trim, 0, -0.08, 0);
  mb.addBox(0, 1.215, -2.13, 1.66, 0.035, 0.06, C.paint, 0, -0.08, 0);

  // Front bumper accent.
  mb.addBox(0, 0.44, 2.105, 1.46, 0.05, 0.05, C.paintDark);
  return mb.build();
}

function buildWheelGeometry() {
  const mb = new MeshBuilder();
  const C = CAR_COLORS;
  const mat = new THREE.Matrix4();

  // Tyre (cylinder axis rotated to X).
  const tyre = new THREE.CylinderGeometry(WHEEL_RADIUS, WHEEL_RADIUS, WHEEL_WIDTH_HALF * 2, 16, 1, false);
  composeMatrix(0, 0, 0, 0, 0, Math.PI / 2, 1, 1, 1, mat);
  mb.addGeometry(tyre, mat, C.tire);
  tyre.dispose();

  // Slightly wider rim lip.
  const lip = new THREE.CylinderGeometry(WHEEL_RADIUS * 0.68, WHEEL_RADIUS * 0.68, WHEEL_WIDTH_HALF * 2 + 0.02, 14, 1, false);
  composeMatrix(0, 0, 0, 0, 0, Math.PI / 2, 1, 1, 1, mat);
  mb.addGeometry(lip, mat, C.rimDark);
  lip.dispose();

  // Bright rim face on both sides so it looks good from any angle.
  const rim = new THREE.CylinderGeometry(WHEEL_RADIUS * 0.58, WHEEL_RADIUS * 0.58, WHEEL_WIDTH_HALF * 2 + 0.03, 14, 1, false);
  composeMatrix(0, 0, 0, 0, 0, Math.PI / 2, 1, 1, 1, mat);
  mb.addGeometry(rim, mat, C.rim);
  rim.dispose();

  // Five spokes (boxes in the Y/Z plane around the X axle).
  for (let k = 0; k < 5; k++) {
    const a = (k * Math.PI * 2) / 5;
    const r = 0.125;
    mb.addBox(0, -Math.sin(a) * r, Math.cos(a) * r, WHEEL_WIDTH_HALF * 2 + 0.035, 0.045, 0.2, C.rim, 0, a, 0);
  }
  mb.addBox(0, 0, 0, WHEEL_WIDTH_HALF * 2 + 0.04, 0.12, 0.12, C.rimDark);
  // Orange brake caliper peeking through the spokes.
  mb.addBox(0, 0.15, 0.0, WHEEL_WIDTH_HALF * 2 + 0.02, 0.08, 0.16, '#ff7a35');
  return mb.build();
}

function buildLightMesh(positions, material) {
  const mb = new MeshBuilder();
  for (const p of positions) {
    mb.addBox(p[0], p[1], p[2], p[3], p[4], p[5], '#ffffff', p[6] || 0);
  }
  const mesh = new THREE.Mesh(mb.build(), material);
  mesh.frustumCulled = false;
  return mesh;
}

export class CarModel {
  constructor(scene) {
    this.group = new THREE.Group();
    this.chassis = new THREE.Group();
    this.group.add(this.chassis);

    this.bodyMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    this.body = new THREE.Mesh(buildBody(), this.bodyMaterial);
    this.body.castShadow = true;
    this.body.receiveShadow = false;
    this.chassis.add(this.body);

    // Emissive-looking lights use unlit materials so they pop in daylight.
    this.headMaterial = new THREE.MeshBasicMaterial({ color: 0xfff2cf, toneMapped: false });
    this.headlights = buildLightMesh(
      [
        [0.62, 0.72, 2.135, 0.44, 0.11, 0.05],
        [-0.62, 0.72, 2.135, 0.44, 0.11, 0.05],
      ],
      this.headMaterial,
    );
    this.chassis.add(this.headlights);

    this.tailMaterial = new THREE.MeshBasicMaterial({ color: 0xe02626, toneMapped: false });
    this.taillights = buildLightMesh(
      [
        [0.56, 0.79, -2.11, 0.52, 0.1, 0.05],
        [-0.56, 0.79, -2.11, 0.52, 0.1, 0.05],
        [0, 0.79, -2.115, 0.34, 0.035, 0.045],
      ],
      this.tailMaterial,
    );
    this.chassis.add(this.taillights);

    // Wheels.
    this.wheelGeo = buildWheelGeometry();
    this.wheelMaterial = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.frontPivots = [];
    this.frontWheels = [];
    this.rearWheels = [];
    const wheelPositions = [
      { x: 0.86, z: 1.33, front: true },
      { x: -0.86, z: 1.33, front: true },
      { x: 0.86, z: -1.34, front: false },
      { x: -0.86, z: -1.34, front: false },
    ];
    for (const wp of wheelPositions) {
      const mesh = new THREE.Mesh(this.wheelGeo, this.wheelMaterial);
      mesh.castShadow = true;
      mesh.position.set(0, 0, 0);
      if (wp.front) {
        const pivot = new THREE.Group();
        pivot.position.set(wp.x, WHEEL_RADIUS, wp.z);
        pivot.add(mesh);
        this.group.add(pivot);
        this.frontPivots.push(pivot);
        this.frontWheels.push(mesh);
      } else {
        mesh.position.set(wp.x, WHEEL_RADIUS, wp.z);
        this.group.add(mesh);
        this.rearWheels.push(mesh);
      }
    }

    this.roll = 0;
    this.pitch = 0;
    this.wheelRoll = 0;
    this.frontRoll = 0;
    this.rearRoll = 0;
    scene.add(this.group);
  }

  /** Sync the visual car with physics state. `braking` lights the tail lamps. */
  update(dt, physics, braking = false) {
    this.group.position.set(physics.x, 0, physics.z);
    this.group.rotation.y = physics.yaw;

    // Wheels spin with road speed; handbrake locks the rears.
    const spin = (physics.vLong / WHEEL_RADIUS) * dt;
    this.frontRoll += spin;
    if (physics.handbrake < 0.2) this.rearRoll += spin;
    else this.rearRoll += spin * 0.05;

    for (const pivot of this.frontPivots) pivot.rotation.y = physics.steer;
    for (const w of this.frontWheels) w.rotation.x = this.frontRoll;
    for (const w of this.rearWheels) w.rotation.x = this.rearRoll;

    // Weight transfer: lean out of corners, squat under power / dive on brakes.
    const latAccel = physics.fyTotal / physics.m;
    const targetRoll = THREE.MathUtils.clamp(latAccel * 0.006, -0.075, 0.075);
    const targetPitch = THREE.MathUtils.clamp(-(physics.ax || 0) * 0.0045, -0.045, 0.04);
    const k = 1 - Math.exp(-dt * 7.5);
    this.roll += (targetRoll - this.roll) * k;
    this.pitch += (targetPitch - this.pitch) * k;
    this.chassis.rotation.z = this.roll;
    this.chassis.rotation.x = this.pitch;

    const tailHex = braking ? 0xffcdb8 : 0xe02626;
    if (this._tailHex !== tailHex) {
      this.tailMaterial.color.setHex(tailHex);
      this._tailHex = tailHex;
    }
  }

  /** Snap visual state after a teleport/reset. */
  snap(dt, physics) {
    this.roll = 0;
    this.pitch = 0;
    this.group.position.set(physics.x, 0, physics.z);
    this.group.rotation.y = physics.yaw;
  }
}
