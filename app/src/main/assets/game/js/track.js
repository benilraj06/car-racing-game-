import * as THREE from 'three';
import { mergeColored, mat, makeNoise, smoothstep, lerp, clamp } from './geom.js';
import * as TEX from './textures.js';

const CURB_W = 1.3;
const WALL_GAP = 8; // distance from road edge to barrier

/**
 * A race track: arc-length samples of the center line (used for physics/AI)
 * plus all the meshes that make up the environment.
 */
export class Track {
  constructor(def, theme, quality = 'high') {
    this.def = def;
    this.theme = theme;
    this.quality = quality;
    this.halfW = def.width / 2;
    this.curbOuter = this.halfW + CURB_W;
    this.wallOff = this.halfW + WALL_GAP;
    this.group = new THREE.Group();
    this.disposables = [];
    this.animated = [];
    this._sample(def);
    this.noise = makeNoise(def.id.length * 977 + 13);
    this._buildRoad();
    this._buildTerrain();
    this._buildStart();
    this._buildScenery();
  }

  // ---------------------------------------------------------------- sampling
  _sample(def) {
    const curve = new THREE.CatmullRomCurve3(
      def.points.map(p => new THREE.Vector3(p[0], p[2], p[1])), true, 'centripetal');
    const L = curve.getLength();
    const N = Math.ceil(L / 2);
    const pts = curve.getSpacedPoints(N);
    pts.pop();
    this.L = L; this.N = N; this.ds = L / N;
    const px = this.px = new Float32Array(N), py = this.py = new Float32Array(N), pz = this.pz = new Float32Array(N);
    const tx = this.tx = new Float32Array(N), tz = this.tz = new Float32Array(N);
    const rx = this.rx = new Float32Array(N), rz = this.rz = new Float32Array(N);
    const curv = this.curv = new Float32Array(N);
    const slope = this.slope = new Float32Array(N);
    for (let i = 0; i < N; i++) { px[i] = pts[i].x; py[i] = pts[i].y; pz[i] = pts[i].z; }
    for (let i = 0; i < N; i++) {
      const a = (i - 1 + N) % N, b = (i + 1) % N;
      let dx = px[b] - px[a], dz = pz[b] - pz[a];
      const l = Math.hypot(dx, dz) || 1;
      tx[i] = dx / l; tz[i] = dz / l;
      rx[i] = -tz[i]; rz[i] = tx[i];
      slope[i] = (py[b] - py[a]) / (2 * this.ds);
    }
    // signed curvature (positive = turning right), smoothed
    const raw = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = (i - 2 + N) % N, b = (i + 2) % N;
      const h1 = Math.atan2(tx[a], tz[a]), h2 = Math.atan2(tx[b], tz[b]);
      let d = h2 - h1; d = Math.atan2(Math.sin(d), Math.cos(d));
      raw[i] = -d / (4 * this.ds);
    }
    for (let i = 0; i < N; i++) {
      let s = 0;
      for (let k = -3; k <= 3; k++) s += raw[(i + k + N) % N];
      curv[i] = s / 7;
    }
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      minX = Math.min(minX, px[i]); maxX = Math.max(maxX, px[i]);
      minZ = Math.min(minZ, pz[i]); maxZ = Math.max(maxZ, pz[i]);
    }
    this.bounds = { minX, maxX, minZ, maxZ, cx: (minX + maxX) / 2, cz: (minZ + maxZ) / 2,
      size: Math.max(maxX - minX, maxZ - minZ) };
  }

  /** Index of the closest center-line sample. `hint` enables a fast local search. */
  nearest(x, z, hint = -1) {
    const N = this.N;
    let best = 0, bestD = Infinity;
    if (hint < 0) {
      for (let i = 0; i < N; i++) {
        const dx = x - this.px[i], dz = z - this.pz[i], d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
      return best;
    }
    for (let k = -25; k <= 25; k++) {
      const i = (hint + k + N) % N;
      const dx = x - this.px[i], dz = z - this.pz[i], d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /** Projects a point onto the track. Returns arc position s, lateral offset, and road height. */
  project(x, z, hint, out) {
    const i = this.nearest(x, z, hint);
    const dx = x - this.px[i], dz = z - this.pz[i];
    const along = dx * this.tx[i] + dz * this.tz[i];
    const lat = dx * this.rx[i] + dz * this.rz[i];
    let s = i * this.ds + along;
    if (s < 0) s += this.L; else if (s >= this.L) s -= this.L;
    const j = (i + (along >= 0 ? 1 : -1) + this.N) % this.N;
    const f = Math.min(1, Math.abs(along) / this.ds);
    out.idx = i; out.s = s; out.lat = lat;
    out.y = lerp(this.py[i], this.py[j], f);
    return out;
  }

  /** World position of a point on the track at arc position s and lateral offset. */
  pointAt(s, lat, out) {
    s = ((s % this.L) + this.L) % this.L;
    const f = s / this.ds, i = Math.floor(f) % this.N, j = (i + 1) % this.N, t = f - Math.floor(f);
    out.x = lerp(this.px[i], this.px[j], t) + this.rx[i] * lat;
    out.z = lerp(this.pz[i], this.pz[j], t) + this.rz[i] * lat;
    out.y = lerp(this.py[i], this.py[j], t);
    out.heading = Math.atan2(this.tx[i], this.tz[i]);
    out.idx = i;
    return out;
  }

  // ---------------------------------------------------------------- road
  _ribbon(offA, offB, yA, yB, vScale, uMode = 'strip') {
    const N = this.N;
    const pos = new Float32Array((N + 1) * 2 * 3);
    const uv = new Float32Array((N + 1) * 2 * 2);
    for (let k = 0; k <= N; k++) {
      const i = k % N;
      const v = (k * this.ds) / vScale;
      const ax = this.px[i] + this.rx[i] * offA, az = this.pz[i] + this.rz[i] * offA;
      const bx = this.px[i] + this.rx[i] * offB, bz = this.pz[i] + this.rz[i] * offB;
      pos.set([ax, this.py[i] + yA, az, bx, this.py[i] + yB, bz], k * 6);
      if (uMode === 'world') uv.set([ax / 10, az / 10, bx / 10, bz / 10], k * 4);
      else uv.set([0, v, 1, v], k * 4);
    }
    const idx = [];
    for (let k = 0; k < N; k++) {
      const a = k * 2, b = a + 1, c = a + 2, d = a + 3;
      idx.push(a, b, c, b, d, c);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.disposables.push(g);
    return g;
  }

  _mesh(geo, material, receive = true, cast = false) {
    const m = new THREE.Mesh(geo, material);
    m.receiveShadow = receive;
    m.castShadow = cast;
    this.group.add(m);
    this.disposables.push(material);
    return m;
  }

  _buildRoad() {
    const th = this.theme, hw = this.halfW;
    const roadTex = TEX.roadTexture(th);
    this.disposables.push(roadTex);
    const roadMat = new THREE.MeshStandardMaterial({
      map: roadTex, roughness: th.night ? 0.45 : 0.88, metalness: th.night ? 0.25 : 0.0,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this._mesh(this._ribbon(-hw, hw, 0.02, 0.02, 12), roadMat);

    const curbTex = TEX.curbTexture(th.curb[0], th.curb[1]);
    curbTex.repeat.set(1, 1);
    this.disposables.push(curbTex);
    const curbMat = new THREE.MeshStandardMaterial({
      map: curbTex, roughness: 0.6,
      emissive: th.curbEmissive ? 0xffffff : 0x000000,
      emissiveMap: th.curbEmissive ? curbTex : null,
      emissiveIntensity: th.curbEmissive ? 0.9 : 0,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    this._mesh(this._ribbon(-hw - CURB_W, -hw, 0.08, 0.03, 4), curbMat);
    this._mesh(this._ribbon(hw, hw + CURB_W, 0.03, 0.08, 4), curbMat);

    // run-off shoulder between curb and barrier
    const shTex = TEX.groundTexture({ ground: th.night ? ['#222229', '#2a2a32', '#1b1b21'] :
      [th.road, ...th.roadSpeckle] });
    shTex.repeat.set(1, 1);
    this.disposables.push(shTex);
    const shMat = new THREE.MeshLambertMaterial({ map: shTex, color: th.night ? 0x888888 : 0xbdb6a8,
      polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    this._mesh(this._ribbon(-this.wallOff, -hw - CURB_W, 0.0, 0.01, 10, 'world'), shMat);
    this._mesh(this._ribbon(hw + CURB_W, this.wallOff, 0.01, 0.0, 10, 'world'), shMat);

    // barriers
    const bTex = TEX.barrierTexture(th.barrier[0], th.barrier[1]);
    this.disposables.push(bTex);
    const wallMat = new THREE.MeshStandardMaterial({
      map: bTex, side: THREE.DoubleSide, roughness: 0.5,
      emissive: th.barrierEmissive ? 0xffffff : 0x000000,
      emissiveMap: th.barrierEmissive ? bTex : null,
      emissiveIntensity: th.barrierEmissive ? 0.8 : 0,
    });
    for (const side of [-1, 1]) {
      const o = side * this.wallOff;
      const g = this._wall(o, 1.1);
      this._mesh(g, wallMat, true, this.quality === 'high');
    }
  }

  _wall(off, h) {
    const N = this.N;
    const pos = new Float32Array((N + 1) * 2 * 3);
    const uv = new Float32Array((N + 1) * 2 * 2);
    for (let k = 0; k <= N; k++) {
      const i = k % N;
      const x = this.px[i] + this.rx[i] * off, z = this.pz[i] + this.rz[i] * off;
      const v = (k * this.ds) / 4;
      pos.set([x, this.py[i] - 0.3, z, x, this.py[i] + h, z], k * 6);
      uv.set([v, 0, v, 1], k * 4);
    }
    const idx = [];
    for (let k = 0; k < N; k++) { const a = k * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    this.disposables.push(g);
    return g;
  }

  // ---------------------------------------------------------------- terrain
  /** Distance from (x,z) to the center line, using a coarse sample set. */
  _distToTrack(x, z) {
    let best = Infinity, bi = 0;
    const step = 3;
    for (let i = 0; i < this.N; i += step) {
      const dx = x - this.px[i], dz = z - this.pz[i], d = dx * dx + dz * dz;
      if (d < best) { best = d; bi = i; }
    }
    // refine
    for (let k = -step; k <= step; k++) {
      const i = (bi + k + this.N) % this.N;
      const dx = x - this.px[i], dz = z - this.pz[i], d = dx * dx + dz * dz;
      if (d < best) { best = d; bi = i; }
    }
    return [Math.sqrt(best), bi];
  }

  terrainHeight(x, z, d, i) {
    const th = this.theme;
    if (d === undefined) [d, i] = this._distToTrack(x, z);
    const roadY = this.py[i] - 0.35;
    const n = this.noise.fbm(x * 0.004, z * 0.004);
    let h;
    if (th.terrainFalloff) {
      // coastline: gentle hills that sink into the sea far from the track
      h = 2 + n * th.terrainAmp - Math.max(0, d - 140) * 0.07;
    } else if (th.terrainAmp > 40) {
      // mountains rising away from the track
      const m = this.noise.fbm(x * 0.0025 + 7, z * 0.0025 - 3, 6);
      h = (0.35 + m) * th.terrainAmp * smoothstep(30, 420, d) * 2.2 + n * 6;
    } else {
      h = n * th.terrainAmp + Math.abs(this.noise.noise(x * 0.02, z * 0.02)) * th.terrainAmp * 0.25;
    }
    const t = smoothstep(this.wallOff + 4, this.wallOff + 70, d);
    return lerp(roadY, h, t);
  }

  _buildTerrain() {
    const th = this.theme, b = this.bounds;
    const size = b.size + 1400;
    const seg = this.quality === 'low' ? 110 : 170;
    const geo = new THREE.PlaneGeometry(size, size, seg, seg);
    geo.rotateX(-Math.PI / 2);
    geo.translate(b.cx, 0, b.cz);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const cLow = new THREE.Color(th.ground[0]), cHigh = new THREE.Color(th.ground[th.ground.length - 1]);
    const rock = new THREE.Color('#8b8f96');
    const c = new THREE.Color();
    for (let k = 0; k < pos.count; k++) {
      const x = pos.getX(k), z = pos.getZ(k);
      const [d, i] = this._distToTrack(x, z);
      const h = this.terrainHeight(x, z, d, i);
      pos.setY(k, h);
      const n = this.noise.noise(x * 0.03, z * 0.03) * 0.5 + 0.5;
      c.copy(cLow).lerp(cHigh, n * 0.6);
      if (th.terrainAmp > 40) c.lerp(rock, smoothstep(40, 110, h) * 0.55 * (1 - smoothstep(130, 170, h)));
      colors.set([c.r, c.g, c.b], k * 3);
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const uv = geo.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setXY(k, pos.getX(k) / 14, pos.getZ(k) / 14);
    this.disposables.push(geo);
    const gTex = TEX.groundTexture(th);
    this.disposables.push(gTex);
    const mat = new THREE.MeshLambertMaterial({ map: gTex, vertexColors: true });
    const mesh = this._mesh(geo, mat);
    mesh.receiveShadow = this.quality !== 'low';

    if (th.water) {
      const wg = new THREE.PlaneGeometry(12000, 12000);
      wg.rotateX(-Math.PI / 2);
      this.disposables.push(wg);
      const wm = new THREE.MeshStandardMaterial({ color: th.water, roughness: 0.12, metalness: 0.3,
        transparent: true, opacity: 0.92 });
      const water = this._mesh(wg, wm, false);
      water.position.set(b.cx, th.waterLevel, b.cz);
      this.water = water;
    }
  }

  // ---------------------------------------------------------------- start line
  _buildStart() {
    const hw = this.halfW;
    const p = this.pointAt(0, 0, {});
    const h = p.heading;
    const chk = TEX.checkerTexture();
    this.disposables.push(chk);
    const lineGeo = new THREE.PlaneGeometry(hw * 2, 3);
    lineGeo.rotateX(-Math.PI / 2);
    this.disposables.push(lineGeo);
    const lm = new THREE.MeshStandardMaterial({ map: chk, roughness: 0.8,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const line = this._mesh(lineGeo, lm);
    line.position.set(p.x, p.y + 0.03, p.z);
    line.rotation.y = h;

    // gantry
    const g = new THREE.Group();
    const postMat = new THREE.MeshStandardMaterial({ color: 0x30323a, roughness: 0.4, metalness: 0.6 });
    this.disposables.push(postMat);
    const postGeo = new THREE.BoxGeometry(0.8, 8, 0.8);
    this.disposables.push(postGeo);
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(s * (hw + 2.5), 4, 0);
      post.castShadow = true;
      g.add(post);
    }
    const bc = document.createElement('canvas');
    bc.width = 1024; bc.height = 128;
    const ctx = bc.getContext('2d');
    const grd = ctx.createLinearGradient(0, 0, 1024, 0);
    grd.addColorStop(0, '#ff2e63'); grd.addColorStop(0.5, '#ff9f1c'); grd.addColorStop(1, '#ff2e63');
    ctx.fillStyle = grd; ctx.fillRect(0, 0, 1024, 128);
    ctx.fillStyle = '#fff';
    ctx.font = 'italic 900 84px system-ui, sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('TURBO RUSH  •  ' + this.def.name.toUpperCase(), 512, 68);
    const bt = new THREE.CanvasTexture(bc);
    bt.colorSpace = THREE.SRGBColorSpace;
    this.disposables.push(bt);
    const bannerMat = new THREE.MeshStandardMaterial({ map: bt, emissive: 0xffffff, emissiveMap: bt,
      emissiveIntensity: this.theme.night ? 0.9 : 0.25, roughness: 0.6 });
    this.disposables.push(bannerMat);
    const beamGeo = new THREE.BoxGeometry(hw * 2 + 6, 1.8, 0.6);
    this.disposables.push(beamGeo);
    const beam = new THREE.Mesh(beamGeo, [postMat, postMat, postMat, postMat, bannerMat, bannerMat]);
    beam.position.set(0, 8, 0);
    beam.castShadow = true;
    g.add(beam);
    g.position.set(p.x, p.y, p.z);
    g.rotation.y = h;
    this.group.add(g);
  }

  // ---------------------------------------------------------------- scenery
  _scatter(count, minD, maxD, rand, minSpacing = 0, list = []) {
    const out = [];
    let tries = 0;
    while (out.length < count && tries < count * 30) {
      tries++;
      const s = rand() * this.L;
      const side = rand() < 0.5 ? -1 : 1;
      const off = side * (this.wallOff + minD + rand() * (maxD - minD));
      const p = this.pointAt(s, off, {});
      const [d] = this._distToTrack(p.x, p.z);
      if (d < this.wallOff + minD - 1) continue;
      if (minSpacing > 0) {
        let ok = true;
        for (const q of list) {
          if ((q.x - p.x) ** 2 + (q.z - p.z) ** 2 < (minSpacing + q.r) ** 2) { ok = false; break; }
        }
        if (!ok) continue;
      }
      p.y = this.terrainHeight(p.x, p.z);
      p.d = d;
      out.push(p);
    }
    return out;
  }

  _instanced(geo, material, placements, scaleFn, cast = true) {
    const im = new THREE.InstancedMesh(geo, material, placements.length);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    placements.forEach((pl, k) => {
      const sc = scaleFn(pl, k);
      q.setFromAxisAngle(up, pl.rot ?? 0);
      s.set(sc[0], sc[1], sc[2]);
      p.set(pl.x, pl.y - 0.2, pl.z);
      m.compose(p, q, s);
      im.setMatrixAt(k, m);
    });
    im.castShadow = cast && this.quality === 'high';
    im.receiveShadow = false;
    this.group.add(im);
    this.disposables.push(geo, material);
    return im;
  }

  _buildScenery() {
    const th = this.theme;
    const rand = TEX.rng(this.def.id.charCodeAt(0) * 131 + 7);
    const k = this.quality === 'low' ? 0.5 : this.quality === 'medium' ? 0.75 : 1;
    const sc = th.scenery;
    const lam = () => new THREE.MeshLambertMaterial({ vertexColors: true });
    const withRot = arr => arr.map(p => (p.rot = rand() * Math.PI * 2, p));

    if (sc.palm) {
      const parts = [];
      for (let i = 0; i < 6; i++) {
        const tg = new THREE.CylinderGeometry(0.22 - i * 0.02, 0.26 - i * 0.02, 1.6, 6);
        parts.push({ geo: tg, matrix: mat(i * i * 0.04, 0.8 + i * 1.5, 0, 0, 0, -i * 0.04), color: i % 2 ? '#8a6a45' : '#7a5c3b' });
      }
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        const leaf = new THREE.ConeGeometry(0.7, 4.2, 4);
        leaf.scale(1, 1, 0.25);
        parts.push({ geo: leaf, matrix: mat(1.0 + Math.sin(a) * 1.8, 9.0, Math.cos(a) * 1.8, Math.cos(a) * 1.15, 0, -Math.sin(a) * 1.15), color: i % 2 ? '#3f8f3a' : '#2f7a34' });
      }
      const geo = mergeColored(parts);
      parts.forEach(p => p.geo.dispose());
      const pl = withRot(this._scatter(Math.round(sc.palm * k), 3, 70, rand));
      this._instanced(geo, lam(), pl, () => { const s = 0.8 + rand() * 0.5; return [s, s, s]; });
    }
    if (sc.pine) {
      const parts = [{ geo: new THREE.CylinderGeometry(0.25, 0.35, 2.5, 6), matrix: mat(0, 1.25, 0), color: '#5a3f2a' }];
      for (let i = 0; i < 3; i++) {
        parts.push({ geo: new THREE.ConeGeometry(2.6 - i * 0.6, 3.6, 8), matrix: mat(0, 3.2 + i * 2.1, 0), color: i === 2 ? '#e8f0f6' : i === 1 ? '#2f5d43' : '#264f39' });
      }
      parts.push({ geo: new THREE.ConeGeometry(1.0, 1.4, 8), matrix: mat(0, 8.5, 0), color: '#f4f8fb' });
      const geo = mergeColored(parts);
      parts.forEach(p => p.geo.dispose());
      const pl = withRot(this._scatter(Math.round(sc.pine * k), 3, 150, rand));
      this._instanced(geo, lam(), pl, () => { const s = 0.9 + rand() * 0.8; return [s, s * (0.9 + rand() * 0.4), s]; });
    }
    if (sc.rock) {
      const g = new THREE.IcosahedronGeometry(1, 0);
      const p = g.attributes.position;
      for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) * (0.8 + rand() * 0.4), p.getY(i) * (0.6 + rand() * 0.3), p.getZ(i) * (0.8 + rand() * 0.4));
      const geo = mergeColored([{ geo: g, color: th.night ? '#555' : th.terrainAmp > 40 ? '#8c9097' : '#9a7b5f' }]);
      g.dispose();
      geo.computeVertexNormals();
      const pl = withRot(this._scatter(Math.round(sc.rock * k), 2, 120, rand));
      this._instanced(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), pl,
        () => { const s = 1 + rand() * 3.5; return [s, s * (0.6 + rand() * 0.6), s]; });
    }
    if (sc.bush) {
      const g = new THREE.IcosahedronGeometry(1.2, 0);
      const geo = mergeColored([{ geo: g, color: '#4c7f35' }]);
      g.dispose();
      const pl = withRot(this._scatter(Math.round(sc.bush * k), 1, 60, rand));
      this._instanced(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), pl,
        () => { const s = 0.6 + rand() * 1.2; return [s, s * 0.7, s]; });
    }
    if (sc.cactus) {
      const parts = [
        { geo: new THREE.CylinderGeometry(0.45, 0.5, 5, 8), matrix: mat(0, 2.5, 0), color: '#3f7f3a' },
        { geo: new THREE.SphereGeometry(0.45, 8, 6), matrix: mat(0, 5, 0), color: '#3f7f3a' },
        { geo: new THREE.CylinderGeometry(0.3, 0.3, 1.4, 8), matrix: mat(0.8, 2.2, 0, 0, 0, Math.PI / 2), color: '#367233' },
        { geo: new THREE.CylinderGeometry(0.3, 0.3, 1.8, 8), matrix: mat(1.4, 3.0, 0), color: '#367233' },
        { geo: new THREE.CylinderGeometry(0.28, 0.28, 1.0, 8), matrix: mat(-0.7, 3.0, 0, 0, 0, Math.PI / 2), color: '#367233' },
        { geo: new THREE.CylinderGeometry(0.28, 0.28, 1.4, 8), matrix: mat(-1.15, 3.6, 0), color: '#367233' },
      ];
      const geo = mergeColored(parts);
      parts.forEach(p => p.geo.dispose());
      const pl = withRot(this._scatter(Math.round(sc.cactus * k), 2, 90, rand));
      this._instanced(geo, lam(), pl, () => { const s = 0.7 + rand() * 0.6; return [s, s, s]; });
    }
    if (sc.mesa) {
      const parts = [];
      const bands = ['#b5532d', '#c96a3b', '#a8492a', '#d98a55', '#b85d32'];
      for (let i = 0; i < 5; i++) {
        parts.push({ geo: new THREE.CylinderGeometry(1 - i * 0.04, 1.06 - i * 0.04, 0.2, 9), matrix: mat(0, 0.1 + i * 0.2, 0), color: bands[i] });
      }
      const geo = mergeColored(parts);
      parts.forEach(p => p.geo.dispose());
      const pl = withRot(this._scatter(sc.mesa, 160, 600, rand));
      this._instanced(geo, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), pl,
        () => { const r = 30 + rand() * 50; return [r, 60 + rand() * 80, r * (0.6 + rand() * 0.5)]; }, false);
    }
    if (sc.building) this._buildCity(rand, k);
    if (sc.lamp) this._buildLamps(rand, k);
    this._buildSky();
  }

  _buildCity(rand, k) {
    const tex = TEX.windowsTexture(42, true);
    this.disposables.push(tex);
    const material = new THREE.MeshLambertMaterial({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 1.0 });
    const pos = [], nor = [], uv = [], idx = [];
    const list = [];
    const addBox = (x, z, w, d, h, rot) => {
      const g = new THREE.BoxGeometry(w, h, d);
      g.translate(0, h / 2, 0);
      g.rotateY(rot);
      g.translate(x, -0.5, z);
      const p = g.attributes.position, n = g.attributes.normal, u = g.attributes.uv;
      const base = pos.length / 3;
      for (let i = 0; i < p.count; i++) {
        pos.push(p.getX(i), p.getY(i), p.getZ(i));
        nor.push(n.getX(i), n.getY(i), n.getZ(i));
        const face = Math.floor(i / 4);
        if (face === 2 || face === 3) uv.push(0.015, 0.99);
        else {
          const horiz = face < 2 ? d : w;
          uv.push(u.getX(i) * Math.max(1, Math.round(horiz / 8)), u.getY(i) * Math.max(1, Math.round(h / 16)));
        }
      }
      const gi = g.index.array;
      for (let i = 0; i < gi.length; i++) idx.push(gi[i] + base);
      g.dispose();
    };
    const near = this._scatter(Math.round(this.theme.scenery.building * k), 6, 90, rand, 4, list);
    for (const p of near) {
      const w = 14 + rand() * 18, d = 14 + rand() * 18, h = 18 + rand() * 70;
      // orient to face the road
      addBox(p.x, p.z, w, d, h, p.heading);
      list.push({ x: p.x, z: p.z, r: Math.max(w, d) * 0.7 });
    }
    // distant skyline
    const far = this._scatter(Math.round(120 * k), 160, 650, rand);
    for (const p of far) addBox(p.x, p.z, 20 + rand() * 30, 20 + rand() * 30, 50 + rand() * 160, rand() * Math.PI);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    this.disposables.push(geo);
    const mesh = this._mesh(geo, material, false, false);
    mesh.castShadow = false;
  }

  _buildLamps(rand, k) {
    const parts = [
      { geo: new THREE.CylinderGeometry(0.12, 0.18, 9, 6), matrix: mat(0, 4.5, 0), color: '#3a3d48' },
      { geo: new THREE.BoxGeometry(0.15, 0.15, 3), matrix: mat(0, 9, 1.4), color: '#3a3d48' },
      { geo: new THREE.BoxGeometry(0.6, 0.15, 1.0), matrix: mat(0, 8.9, 2.8), color: '#fff3c4' },
    ];
    const geo = mergeColored(parts);
    parts.forEach(p => p.geo.dispose());
    const count = Math.round(this.theme.scenery.lamp * k);
    const pl = [];
    const heads = [];
    for (let i = 0; i < count; i++) {
      const s = (i / count) * this.L;
      const side = i % 2 ? 1 : -1;
      const p = this.pointAt(s, side * (this.wallOff + 1.5), {});
      p.rot = p.heading + (side > 0 ? -Math.PI / 2 : Math.PI / 2);
      p.y = this.terrainHeight(p.x, p.z);
      pl.push(p);
      const hp = this.pointAt(s, side * (this.wallOff - 1.3), {});
      heads.push(hp.x, p.y + 8.7, hp.z);
    }
    this._instanced(geo, new THREE.MeshLambertMaterial({ vertexColors: true, emissive: 0x222222 }), pl, () => [1, 1, 1], false);
    const glow = TEX.glowTexture();
    this.disposables.push(glow);
    const hg = new THREE.BufferGeometry();
    hg.setAttribute('position', new THREE.Float32BufferAttribute(heads, 3));
    this.disposables.push(hg);
    const pm = new THREE.PointsMaterial({ map: glow, color: 0xffd9a0, size: 9, transparent: true,
      depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
    this.disposables.push(pm);
    this.group.add(new THREE.Points(hg, pm));
  }

  _buildSky() {
    const th = this.theme;
    const geo = new THREE.SphereGeometry(3500, 32, 16);
    this.disposables.push(geo);
    const sun = new THREE.Vector3(...th.sunDir).normalize();
    const material = new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, fog: false,
      uniforms: {
        top: { value: new THREE.Color(th.skyTop) },
        horizon: { value: new THREE.Color(th.skyHorizon) },
        bottom: { value: new THREE.Color(th.skyBottom) },
        sunDir: { value: sun },
        sunColor: { value: new THREE.Color(th.sunColor) },
        night: { value: th.night ? 1 : 0 },
      },
      vertexShader: `varying vec3 vDir; void main(){ vDir = normalize(position); vec4 p = modelViewMatrix*vec4(position,1.0); gl_Position = projectionMatrix*p; gl_Position.z = gl_Position.w; }`,
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 bottom; uniform vec3 sunDir; uniform vec3 sunColor; uniform float night; varying vec3 vDir;
        void main(){ float h = vDir.y; vec3 col = h > 0.0 ? mix(horizon, top, pow(clamp(h,0.0,1.0), 0.55)) : mix(horizon, bottom, clamp(-h*4.0,0.0,1.0));
        float s = max(dot(normalize(vDir), normalize(sunDir)), 0.0);
        col += sunColor * (pow(s, 600.0) * 3.0 * (1.0-night) + pow(s, 12.0) * 0.35 * (1.0 - night*0.7));
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
        }`,
    });
    this.disposables.push(material);
    const sky = new THREE.Mesh(geo, material);
    sky.frustumCulled = false;
    sky.renderOrder = -10;
    this.sky = sky;
    this.group.add(sky);
    if (th.night) {
      const pts = [];
      const r = TEX.rng(5);
      for (let i = 0; i < 1500; i++) {
        const u = r() * Math.PI * 2, v = 0.08 + r() * 0.9;
        const y = v, rr = Math.sqrt(1 - y * y);
        pts.push(Math.cos(u) * rr * 3000, y * 3000, Math.sin(u) * rr * 3000);
      }
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
      const sm = new THREE.PointsMaterial({ color: 0xffffff, size: 2.2, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.85 });
      this.disposables.push(sg, sm);
      const stars = new THREE.Points(sg, sm);
      stars.frustumCulled = false;
      this.stars = stars;
      this.group.add(stars);
    }
  }

  /** Keep sky centered on the camera. */
  follow(camera) {
    this.sky.position.copy(camera.position);
    if (this.stars) this.stars.position.copy(camera.position);
  }

  dispose() {
    for (const d of this.disposables) d.dispose && d.dispose();
    this.group.removeFromParent();
  }
}

export { clamp };
