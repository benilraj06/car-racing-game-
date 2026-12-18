import * as THREE from 'three';
import { clamp, lerp, wrapAngle } from './geom.js';
import { blobTexture } from './textures.js';

let shadowTex = null;
const shared = {};

function sharedGeos() {
  if (shared.wheel) return shared;
  // side profile of the body (z = length, y = height), extruded across the width
  const s = new THREE.Shape();
  s.moveTo(-2.25, 0.25);
  s.lineTo(2.15, 0.25);
  s.quadraticCurveTo(2.35, 0.3, 2.3, 0.55);
  s.lineTo(2.2, 0.72);
  s.quadraticCurveTo(1.6, 0.85, 0.75, 0.92);
  s.lineTo(-1.5, 0.98);
  s.quadraticCurveTo(-2.2, 1.0, -2.3, 0.85);
  s.lineTo(-2.3, 0.4);
  s.quadraticCurveTo(-2.3, 0.25, -2.25, 0.25);
  const body = new THREE.ExtrudeGeometry(s, { depth: 1.9, bevelEnabled: true, bevelSize: 0.08, bevelThickness: 0.1, bevelSegments: 3, curveSegments: 10 });
  body.translate(0, 0, -0.95);
  body.rotateY(-Math.PI / 2); // profile x -> car +z (forward)
  shared.body = body;

  const c = new THREE.Shape();
  c.moveTo(-1.35, 0.9);
  c.lineTo(0.75, 0.9);
  c.quadraticCurveTo(0.2, 1.38, -0.25, 1.42);
  c.lineTo(-0.95, 1.4);
  c.quadraticCurveTo(-1.35, 1.32, -1.55, 0.95);
  const cabin = new THREE.ExtrudeGeometry(c, { depth: 1.5, bevelEnabled: true, bevelSize: 0.06, bevelThickness: 0.06, bevelSegments: 2, curveSegments: 8 });
  cabin.translate(0, 0, -0.75);
  cabin.rotateY(-Math.PI / 2);
  shared.cabin = cabin;

  shared.wheel = new THREE.CylinderGeometry(0.38, 0.38, 0.32, 20);
  shared.wheel.rotateZ(Math.PI / 2);
  shared.rim = new THREE.CylinderGeometry(0.24, 0.24, 0.34, 10);
  shared.rim.rotateZ(Math.PI / 2);
  shared.light = new THREE.BoxGeometry(0.42, 0.14, 0.08);
  shared.spoiler = new THREE.BoxGeometry(1.9, 0.07, 0.42);
  shared.post = new THREE.BoxGeometry(0.08, 0.3, 0.16);
  shared.flame = new THREE.ConeGeometry(0.13, 0.9, 8);
  shared.flame.rotateX(-Math.PI / 2);
  shared.shadow = new THREE.PlaneGeometry(2.6, 5.2);
  shared.shadow.rotateX(-Math.PI / 2);
  shared.tireMat = new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.85 });
  shared.rimMat = new THREE.MeshStandardMaterial({ color: 0xcfd3d8, roughness: 0.25, metalness: 0.9 });
  shared.glassMat = new THREE.MeshStandardMaterial({ color: 0x0b1420, roughness: 0.05, metalness: 0.9 });
  shared.darkMat = new THREE.MeshStandardMaterial({ color: 0x1b1b1f, roughness: 0.5, metalness: 0.4 });
  shared.headMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4d0, emissiveIntensity: 1.5 });
  shared.flameMat = new THREE.MeshBasicMaterial({ color: 0x66ccff, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
  return shared;
}

/** Builds a stylized sports car mesh. Forward is +Z. */
export function buildCarModel(color, opts = {}) {
  const g = sharedGeos();
  if (!shadowTex) shadowTex = blobTexture('rgba(0,0,0,0.7)');
  const root = new THREE.Group();
  const body = new THREE.Group(); // tilts / rolls
  root.add(body);

  const paint = new THREE.MeshPhysicalMaterial({ color, roughness: 0.28, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.08 });
  const bodyMesh = new THREE.Mesh(g.body, paint);
  bodyMesh.castShadow = true;
  body.add(bodyMesh);
  const cabin = new THREE.Mesh(g.cabin, g.glassMat);
  cabin.castShadow = true;
  body.add(cabin);

  const stripeMat = new THREE.MeshStandardMaterial({ color: opts.stripe || 0xffffff, roughness: 0.4 });
  const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.02, 1.4), stripeMat);
  stripe.position.set(0, 0.99, 1.4);
  stripe.rotation.x = 0.12;
  body.add(stripe);

  // spoiler
  const sp = new THREE.Mesh(g.spoiler, g.darkMat);
  sp.position.set(0, 1.3, -2.05);
  body.add(sp);
  for (const x of [-0.6, 0.6]) {
    const post = new THREE.Mesh(g.post, g.darkMat);
    post.position.set(x, 1.13, -2.0);
    body.add(post);
  }

  // lights
  for (const x of [-0.65, 0.65]) {
    const hl = new THREE.Mesh(g.light, g.headMat);
    hl.position.set(x, 0.62, 2.33);
    body.add(hl);
  }
  const tailMat = new THREE.MeshStandardMaterial({ color: 0x550000, emissive: 0xff1020, emissiveIntensity: 0.6 });
  for (const x of [-0.62, 0.62]) {
    const tl = new THREE.Mesh(g.light, tailMat);
    tl.scale.set(1.3, 1, 1);
    tl.position.set(x, 0.75, -2.4);
    body.add(tl);
  }

  // exhaust flames (nitro)
  const flames = [];
  for (const x of [-0.35, 0.35]) {
    const f = new THREE.Mesh(g.flame, g.flameMat);
    f.position.set(x, 0.38, -2.75);
    f.visible = false;
    body.add(f);
    flames.push(f);
  }

  // wheels
  const wheels = [];
  const wp = [[-0.92, 1.42], [0.92, 1.42], [-0.92, -1.42], [0.92, -1.42]];
  for (const [x, z] of wp) {
    const pivot = new THREE.Group();
    pivot.position.set(x, 0.38, z);
    const spin = new THREE.Group();
    const tire = new THREE.Mesh(g.wheel, g.tireMat);
    tire.castShadow = true;
    const rim = new THREE.Mesh(g.rim, g.rimMat);
    spin.add(tire, rim);
    pivot.add(spin);
    root.add(pivot);
    wheels.push({ pivot, spin, front: z > 0 });
  }

  const shadow = new THREE.Mesh(g.shadow, new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false, opacity: 0.8 }));
  shadow.position.y = 0.04;
  shadow.renderOrder = 1;
  root.add(shadow);

  let headlight = null;
  if (opts.headlights) {
    headlight = new THREE.SpotLight(0xfff1d6, 60, 90, 0.5, 0.5, 1.2);
    headlight.position.set(0, 0.8, 2.0);
    headlight.target.position.set(0, 0, 25);
    root.add(headlight, headlight.target);
  }

  return { root, body, wheels, tailMat, flames, paint, headlight };
}

export const CAR_COLORS = ['#e8173a', '#1f7bff', '#ffc21a', '#17c964', '#ff6a00', '#b43cff', '#f2f2f2', '#16d4d4', '#222428', '#ff4fa3'];

/** Yaw rate (rad/s) at full lock for a given speed: agile when slow, stable but responsive when fast. */
export const steerRate = v => 2.3 * clamp(v / 5, 0, 1) / (1 + v / 70);

/** Arcade car physics, shared by the player and the bots. */
export class Car {
  constructor(track, model, stats = {}) {
    this.track = track;
    this.model = model;
    this.maxSpeed = stats.maxSpeed ?? 74; // m/s
    this.accel = stats.accel ?? 19;
    this.grip = stats.grip ?? 11;
    this.x = 0; this.z = 0; this.y = 0;
    this.heading = 0;
    this.vx = 0; this.vz = 0;
    this.speed = 0; // forward speed
    this.lat = 0;
    this.steer = 0;
    this.idx = -1;
    this.s = 0;
    this.prevS = 0;
    this.dist = 0; // total progress distance (laps * L + s)
    this.offroad = false;
    this.nitro = 1; // 0..1 tank
    this.boosting = false;
    this.slip = 0;
    this.wheelRot = 0;
    this.roll = 0; this.pitch = 0;
    this.finished = false;
    this.finishTime = 0;
    this.lap = 0;
    this.input = { throttle: 0, brake: 0, steer: 0, nitro: false };
    this.hitCooldown = 0;
    this.onWallHit = null;
    this._proj = {};
  }

  place(s, lat) {
    const p = this.track.pointAt(s, lat, {});
    this.x = p.x; this.z = p.z; this.y = p.y;
    this.heading = p.heading;
    this.vx = this.vz = this.speed = 0;
    this.idx = this.track.nearest(p.x, p.z);
    this.track.project(this.x, this.z, this.idx, this._proj);
    this.s = this.prevS = this._proj.s;
    this.dist = s > this.track.L / 2 ? s - this.track.L : s;
    if (s < 0) this.dist = s;
    this.lat = lat;
    this.syncModel(0);
  }

  update(dt) {
    const inp = this.input;
    const tr = this.track;
    const fx = Math.sin(this.heading), fz = Math.cos(this.heading);
    const rx = -fz, rz = fx; // right vector
    let vF = this.vx * fx + this.vz * fz;
    let vR = this.vx * rx + this.vz * rz;

    this.boosting = inp.nitro && this.nitro > 0.01 && inp.throttle > 0.1;
    if (this.boosting) this.nitro = Math.max(0, this.nitro - dt * 0.28);
    else this.nitro = Math.min(1, this.nitro + dt * 0.035);

    const surf = this.offroad ? 0.66 : 1;
    const top = this.maxSpeed * surf * (this.boosting ? 1.28 : 1);
    const acc = this.accel * (this.boosting ? 1.7 : 1);

    if (inp.throttle > 0) {
      if (vF < top) vF += acc * inp.throttle * Math.max(0.12, 1 - Math.max(0, vF) / top) * dt;
    }
    if (inp.brake > 0) {
      if (vF > 0.5) vF -= 38 * inp.brake * dt;
      else if (vF > -14) vF -= 10 * inp.brake * dt; // reverse
    }
    // drag & rolling resistance
    const drag = 0.06 + (this.offroad ? 1.1 : 0) + (inp.throttle > 0 ? 0 : 0.18);
    vF -= vF * drag * dt;
    if (vF > top) vF -= (vF - top) * 2.2 * dt;
    if (Math.abs(vF) < 0.05 && !inp.throttle && !inp.brake) vF = 0;

    // steering (smoothed)
    this.steer += (inp.steer - this.steer) * Math.min(1, dt * 16);
    const av = Math.abs(vF);
    const turn = steerRate(av);
    this.heading -= this.steer * turn * Math.sign(vF || 1) * dt;

    // lateral grip -> slight drift feel
    // braking hard while turning loosens the rear for a controllable drift
    const drifting = inp.brake > 0.5 && av > 22 && Math.abs(this.steer) > 0.4;
    const grip = this.grip * (this.offroad ? 0.65 : 1) * (drifting ? 0.45 : 1);
    if (drifting) this.heading -= this.steer * 0.35 * dt;
    vR *= Math.exp(-grip * dt);
    this.slip = Math.abs(vR);

    const nfx = Math.sin(this.heading), nfz = Math.cos(this.heading);
    const nrx = -nfz, nrz = nfx;
    this.vx = nfx * vF + nrx * vR;
    this.vz = nfz * vF + nrz * vR;
    this.x += this.vx * dt;
    this.z += this.vz * dt;
    this.speed = vF;

    // track constraint
    const p = tr.project(this.x, this.z, this.idx, this._proj);
    this.idx = p.idx;
    const limit = tr.wallOff - 1.05;
    this.hitCooldown -= dt;
    if (Math.abs(p.lat) > limit) {
      const side = Math.sign(p.lat);
      const push = Math.abs(p.lat) - limit;
      const nx = tr.rx[p.idx] * side, nz = tr.rz[p.idx] * side;
      this.x -= nx * push; this.z -= nz * push;
      const vn = this.vx * nx + this.vz * nz;
      if (vn > 0) {
        this.vx -= nx * vn * 1.25; this.vz -= nz * vn * 1.25;
        const impact = vn;
        const keep = clamp(1 - impact * 0.015, 0.7, 0.98);
        this.vx *= keep; this.vz *= keep;
        // nudge heading to slide along the wall
        const th = Math.atan2(tr.tx[p.idx], tr.tz[p.idx]);
        const dir = Math.cos(this.heading - th) >= 0 ? th : th + Math.PI;
        this.heading += wrapAngle(dir - this.heading) * Math.min(1, impact * 0.04);
        if (impact > 3 && this.hitCooldown <= 0 && this.onWallHit) { this.onWallHit(impact); this.hitCooldown = 0.4; }
      }
      p.lat = side * limit;
    }
    this.lat = p.lat;
    this.offroad = Math.abs(p.lat) > tr.curbOuter + 0.3;
    this.y = p.y;

    // progress
    let d = p.s - this.prevS;
    if (d < -tr.L / 2) d += tr.L; else if (d > tr.L / 2) d -= tr.L;
    this.dist += d;
    this.prevS = this.s = p.s;

    // visuals state
    this.wheelRot += vF * dt / 0.38;
    const slopePitch = -Math.atan(tr.slope[p.idx] * Math.cos(this.heading - Math.atan2(tr.tx[p.idx], tr.tz[p.idx])));
    this.pitch = lerp(this.pitch, slopePitch + clamp(-(inp.throttle - inp.brake) * av * 0.0006, -0.03, 0.03), Math.min(1, dt * 6));
    this.roll = lerp(this.roll, clamp(-this.steer * av * turn * 0.012, -0.09, 0.09), Math.min(1, dt * 5));
  }

  syncModel(dt) {
    const m = this.model;
    m.root.position.set(this.x, this.y, this.z);
    m.root.rotation.y = this.heading;
    m.body.rotation.set(this.pitch, 0, this.roll);
    for (const w of m.wheels) {
      w.spin.rotation.x = this.wheelRot;
      if (w.front) w.pivot.rotation.y = -this.steer * 0.45;
    }
    m.tailMat.emissiveIntensity = this.input.brake > 0.1 ? 3.0 : 0.6;
    for (const f of m.flames) {
      f.visible = this.boosting;
      if (this.boosting) f.scale.set(1, 1, 0.7 + Math.random() * 0.8);
    }
  }
}
