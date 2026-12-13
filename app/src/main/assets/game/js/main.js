import * as THREE from 'three';
import { TRACKS } from './trackdata.js';
import { THEMES } from './themes.js';
import { Track } from './track.js';
import { buildCarModel, Car, CAR_COLORS } from './car.js';
import { BotDriver } from './ai.js';
import { Input } from './input.js';
import { Sound } from './audio.js';
import { rng, blobTexture } from './textures.js';
import { clamp, lerp, wrapAngle } from './geom.js';

// ------------------------------------------------------------------ settings
const DEFAULTS = {
  track: 0, laps: 3, bots: 5, difficulty: 'normal', color: 0,
  control: 'buttons', sensitivity: 0.5, invertTilt: false, autoGas: false,
  graphics: 'high', sound: true, vibration: true, camera: 0,
};
const settings = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem('tr-settings') || '{}'));
const save = () => localStorage.setItem('tr-settings', JSON.stringify(settings));
const bestLaps = JSON.parse(localStorage.getItem('tr-best') || '{}');

const isAndroid = !!window.AndroidBridge;
if (isAndroid) document.body.classList.add('android');
if (!isAndroid && settings.graphics === 'high' && /Mobi|Android/i.test(navigator.userAgent)) settings.graphics = 'medium';

const $ = id => document.getElementById(id);
const BOT_NAMES = ['Blaze', 'Viper', 'Nova', 'Rocket', 'Ghost', 'Storm', 'Jet'];

// ------------------------------------------------------------------ renderer
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, 1, 0.3, 6000);
const hemi = new THREE.HemisphereLight(0xffffff, 0x444444, 1);
const sun = new THREE.DirectionalLight(0xffffff, 2.5);
sun.shadow.camera.left = -70; sun.shadow.camera.right = 70;
sun.shadow.camera.top = 70; sun.shadow.camera.bottom = -70;
sun.shadow.camera.near = 1; sun.shadow.camera.far = 400;
sun.shadow.bias = -0.0004;
sun.shadow.normalBias = 0.03;
scene.add(hemi, sun, sun.target);
const pmrem = new THREE.PMREMGenerator(renderer);
let envRT = null;

function applyGraphics() {
  const q = settings.graphics;
  const dpr = window.devicePixelRatio || 1;
  renderer.setPixelRatio(q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? Math.min(dpr, 1.35) : Math.min(dpr, 0.9));
  renderer.shadowMap.enabled = q !== 'low';
  sun.castShadow = q !== 'low';
  const size = q === 'high' ? 2048 : 1024;
  if (sun.shadow.mapSize.x !== size) {
    sun.shadow.mapSize.set(size, size);
    if (sun.shadow.map) { sun.shadow.map.dispose(); sun.shadow.map = null; }
  }
  resize();
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

// ------------------------------------------------------------------ particles (smoke / dust)
const MAXP = 260;
const pGeo = new THREE.BufferGeometry();
const pPos = new Float32Array(MAXP * 3), pAlpha = new Float32Array(MAXP), pSize = new Float32Array(MAXP);
const pVel = new Float32Array(MAXP * 3), pLife = new Float32Array(MAXP);
pGeo.setAttribute('position', new THREE.BufferAttribute(pPos, 3));
pGeo.setAttribute('alpha', new THREE.BufferAttribute(pAlpha, 1));
pGeo.setAttribute('size', new THREE.BufferAttribute(pSize, 1));
const pMat = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false,
  uniforms: { map: { value: blobTexture('rgba(255,255,255,1)') }, color: { value: new THREE.Color(0xdddddd) }, scale: { value: 400 } },
  vertexShader: `attribute float alpha; attribute float size; varying float vA; uniform float scale;
    void main(){ vA = alpha; vec4 mv = modelViewMatrix * vec4(position,1.0); gl_PointSize = size * scale / -mv.z; gl_Position = projectionMatrix * mv; }`,
  fragmentShader: `uniform sampler2D map; uniform vec3 color; varying float vA;
    void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(color, t.a * vA); }`,
});
const particles = new THREE.Points(pGeo, pMat);
particles.frustumCulled = false;
scene.add(particles);
let pNext = 0;
function emit(x, y, z, vx, vy, vz, size) {
  const i = pNext; pNext = (pNext + 1) % MAXP;
  pPos.set([x, y, z], i * 3); pVel.set([vx, vy, vz], i * 3);
  pLife[i] = 1; pSize[i] = size; pAlpha[i] = 0.5;
}
function updateParticles(dt) {
  for (let i = 0; i < MAXP; i++) {
    if (pLife[i] <= 0) { pAlpha[i] = 0; continue; }
    pLife[i] -= dt * 0.9;
    pPos[i * 3] += pVel[i * 3] * dt; pPos[i * 3 + 1] += pVel[i * 3 + 1] * dt; pPos[i * 3 + 2] += pVel[i * 3 + 2] * dt;
    pVel[i * 3] *= 0.96; pVel[i * 3 + 2] *= 0.96;
    pSize[i] += dt * 2.5;
    pAlpha[i] = Math.max(0, pLife[i]) * 0.45;
  }
  pGeo.attributes.position.needsUpdate = true;
  pGeo.attributes.alpha.needsUpdate = true;
  pGeo.attributes.size.needsUpdate = true;
}

// ------------------------------------------------------------------ world state
let track = null, theme = null;
let cars = [];      // all Car objects
let bots = [];      // BotDriver for each non-player car
let player = null;
let autopilot = null;
let state = 'menu'; // menu | countdown | race | paused | finished
let raceTime = 0, countdown = 0, lastBeep = 0;
let lapStart = 0, lastLap = 0, bestLap = Infinity, prevLap = 0;
let wrongWayT = 0, msgTimer = 0;
let menuT = 0;
let minimap = null;
let resultsShown = false;
const input = new Input(settings, $('controls'));
const sound = new Sound();
sound.setEnabled(settings.sound);

function loadTrack(index) {
  if (track) { scene.remove(track.group); track.dispose(); }
  const def = TRACKS[index];
  theme = THEMES[def.theme];
  track = new Track(def, theme, settings.graphics);
  scene.add(track.group);

  scene.fog = new THREE.Fog(theme.fog, theme.fogNear, theme.fogFar);
  hemi.color.set(theme.hemiSky);
  hemi.groundColor.set(theme.hemiGround);
  hemi.intensity = theme.hemiIntensity;
  sun.color.set(theme.sunColor);
  sun.intensity = theme.sunIntensity;
  renderer.toneMappingExposure = theme.night ? 1.15 : 1.0;
  pMat.uniforms.color.value.set(theme.terrainAmp > 40 ? '#f4f8ff' : theme.night ? '#9a96b0' : theme.ground[2]);

  // environment map from the sky (for car reflections)
  const envScene = new THREE.Scene();
  const skyClone = new THREE.Mesh(new THREE.SphereGeometry(50, 32, 16), track.sky.material);
  envScene.add(skyClone);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), new THREE.MeshBasicMaterial({ color: theme.hemiGround }));
  ground.rotation.x = -Math.PI / 2; ground.position.y = -2;
  envScene.add(ground);
  if (envRT) envRT.dispose();
  envRT = pmrem.fromScene(envScene, 0.02, 0.1, 200);
  scene.environment = envRT.texture;
  scene.environmentIntensity = theme.night ? 0.6 : 1.0;
  skyClone.geometry.dispose(); ground.geometry.dispose(); ground.material.dispose();

  buildMinimap();
}

function clearCars() {
  for (const c of cars) {
    scene.remove(c.model.root);
    c.model.paint.dispose();
  }
  cars = []; bots = []; player = null; autopilot = null;
}

function setupGrid() {
  clearCars();
  const rand = rng(Date.now() & 0xffff);
  const total = settings.bots + 1;
  const colors = CAR_COLORS.filter((_, i) => i !== settings.color);
  for (let i = 0; i < total; i++) {
    const isPlayer = i === total - 1; // player starts at the back
    const color = isPlayer ? CAR_COLORS[settings.color] : colors[i % colors.length];
    const model = buildCarModel(color, { headlights: isPlayer && theme.night, stripe: isPlayer ? 0xffffff : 0x111111 });
    scene.add(model.root);
    const car = new Car(track, model, isPlayer ? {} : { maxSpeed: 74, accel: 19 });
    const row = Math.floor(i / 2), side = i % 2 ? 1 : -1;
    car.place(-12 - row * 10 - (i % 2) * 4, side * track.halfW * 0.38);
    car.name = isPlayer ? 'YOU' : BOT_NAMES[i % BOT_NAMES.length];
    car.color = color;
    car.isPlayer = isPlayer;
    cars.push(car);
    if (isPlayer) {
      player = car;
      car.onWallHit = impact => {
        sound.crash(impact);
        vibrate(Math.min(120, 20 + impact * 4));
        flash();
      };
    } else {
      bots.push(new BotDriver(car, track, settings.difficulty, rand));
    }
  }
}

// ------------------------------------------------------------------ minimap
function buildMinimap() {
  const c = $('minimap');
  const S = c.width;
  const b = track.bounds;
  const scale = (S * 0.8) / b.size;
  const off = document.createElement('canvas');
  off.width = off.height = S;
  const ctx = off.getContext('2d');
  const tx = x => S / 2 + (x - b.cx) * scale;
  const tz = z => S / 2 + (z - b.cz) * scale;
  ctx.lineJoin = 'round';
  for (const [w, col] of [[9, 'rgba(0,0,0,.6)'], [5, 'rgba(255,255,255,.85)']]) {
    ctx.beginPath();
    for (let i = 0; i <= track.N; i += 2) {
      const k = i % track.N;
      const x = tx(track.px[k]), y = tz(track.pz[k]);
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    }
    ctx.closePath();
    ctx.lineWidth = w; ctx.strokeStyle = col; ctx.stroke();
  }
  // start line
  ctx.fillStyle = '#ff2e63';
  ctx.beginPath(); ctx.arc(tx(track.px[0]), tz(track.pz[0]), 4, 0, Math.PI * 2); ctx.fill();
  minimap = { ctx: c.getContext('2d'), off, tx, tz, S };
}

function drawMinimap() {
  const m = minimap;
  m.ctx.clearRect(0, 0, m.S, m.S);
  m.ctx.drawImage(m.off, 0, 0);
  for (const c of cars) {
    if (c === player) continue;
    m.ctx.fillStyle = c.color;
    m.ctx.beginPath(); m.ctx.arc(m.tx(c.x), m.tz(c.z), 5, 0, Math.PI * 2); m.ctx.fill();
  }
  if (player) {
    const x = m.tx(player.x), y = m.tz(player.z);
    m.ctx.save();
    m.ctx.translate(x, y);
    m.ctx.rotate(-player.heading + Math.PI);
    m.ctx.fillStyle = '#fff'; m.ctx.strokeStyle = '#000'; m.ctx.lineWidth = 2;
    m.ctx.beginPath(); m.ctx.moveTo(0, 10); m.ctx.lineTo(7, -7); m.ctx.lineTo(0, -3); m.ctx.lineTo(-7, -7); m.ctx.closePath();
    m.ctx.stroke(); m.ctx.fill();
    m.ctx.restore();
  }
}

/** Draws a small preview of a track layout onto a canvas (used in the track picker). */
function drawTrackPreview(canvasEl, def) {
  const th = THEMES[def.theme];
  const ctx = canvasEl.getContext('2d');
  const W = canvasEl.width, H = canvasEl.height;
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, th.skyTop); g.addColorStop(1, th.skyHorizon);
  ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
  const curve = new THREE.CatmullRomCurve3(def.points.map(p => new THREE.Vector3(p[0], 0, p[1])), true, 'centripetal');
  const pts = curve.getSpacedPoints(200);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
  const sc = Math.min((W * 0.8) / (maxX - minX), (H * 0.8) / (maxZ - minZ));
  const cx = (minX + maxX) / 2, cz = (minZ + maxZ) / 2;
  ctx.lineJoin = 'round';
  for (const [w, col] of [[10, 'rgba(0,0,0,.45)'], [5, '#fff']]) {
    ctx.beginPath();
    pts.forEach((p, i) => {
      const x = W / 2 + (p.x - cx) * sc, y = H / 2 + (p.z - cz) * sc;
      i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
    });
    ctx.closePath(); ctx.lineWidth = w; ctx.strokeStyle = col; ctx.stroke();
  }
  ctx.fillStyle = '#ff2e63';
  ctx.beginPath(); ctx.arc(W / 2 + (pts[0].x - cx) * sc, H / 2 + (pts[0].z - cz) * sc, 6, 0, Math.PI * 2); ctx.fill();
}

// ------------------------------------------------------------------ effects
function vibrate(ms) {
  if (!settings.vibration) return;
  if (isAndroid) { try { window.AndroidBridge.vibrate(ms); } catch (_) { /* ignore */ } }
  else if (navigator.vibrate) navigator.vibrate(ms);
}
function flash() {
  const f = $('flash');
  f.classList.add('on');
  setTimeout(() => f.classList.remove('on'), 60);
}
function showMsg(text, dur = 1.6, warn = false) {
  const m = $('msg');
  m.textContent = text;
  m.classList.add('show');
  m.classList.toggle('warn', warn);
  msgTimer = dur;
}

// ------------------------------------------------------------------ camera
const camPos = new THREE.Vector3(), camLook = new THREE.Vector3();
let camInit = false;
function updateCamera(dt) {
  const c = player;
  const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
  const v = Math.max(0, c.speed);
  const mode = settings.camera;
  let back, up, ahead, lookUp;
  if (mode === 0) { back = 7.2 + v * 0.03; up = 2.7; ahead = 6; lookUp = 1.1; }
  else if (mode === 1) { back = 12 + v * 0.04; up = 4.8; ahead = 8; lookUp = 1.0; }
  else { back = -0.4; up = 1.25; ahead = 20; lookUp = 0.9; }
  const tx = c.x - fx * back, tz = c.z - fz * back;
  const ty = c.y + up;
  if (!camInit) { camPos.set(tx, ty, tz); camInit = true; }
  const k = mode === 2 ? 1 : 1 - Math.exp(-dt * 7);
  camPos.x = lerp(camPos.x, tx, k);
  camPos.z = lerp(camPos.z, tz, k);
  camPos.y = lerp(camPos.y, ty, 1 - Math.exp(-dt * 4));
  camLook.set(c.x + fx * ahead, c.y + lookUp, c.z + fz * ahead);
  camera.position.copy(camPos);
  // tiny shake at speed / off-road
  const shake = (c.offroad ? 0.05 : 0) * Math.min(1, v / 20) + (c.boosting ? 0.02 : 0);
  if (shake > 0) camera.position.add(new THREE.Vector3((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake, 0));
  camera.lookAt(camLook);
  const fov = 62 + Math.min(18, v * 0.18) + (c.boosting ? 8 : 0);
  camera.fov = lerp(camera.fov, fov, 1 - Math.exp(-dt * 3));
  camera.updateProjectionMatrix();
}

function updateMenuCamera(dt) {
  menuT += dt * 0.12;
  const p = track.pointAt(-28, 0, {});
  const r = 17;
  camera.position.set(p.x + Math.cos(menuT) * r, p.y + 4.5 + Math.sin(menuT * 0.7) * 1.5, p.z + Math.sin(menuT) * r);
  camera.lookAt(p.x, p.y + 0.8, p.z);
  camera.fov = 55;
  camera.updateProjectionMatrix();
}

function updateSun() {
  const ref = player || { x: track.px[0], y: track.py[0], z: track.pz[0] };
  const d = theme.sunDir;
  const len = Math.hypot(...d);
  sun.position.set(ref.x + d[0] / len * 150, ref.y + d[1] / len * 150, ref.z + d[2] / len * 150);
  sun.target.position.set(ref.x, ref.y, ref.z);
}

// ------------------------------------------------------------------ race flow
function startRace() {
  sound.unlock();
  $('loading').classList.remove('out');
  // let the loading screen paint before the heavy build
  setTimeout(() => {
    if (!track || track.def !== TRACKS[settings.track] || track.quality !== settings.graphics) loadTrack(settings.track);
    setupGrid();
    raceTime = 0; countdown = 3.999; lastBeep = 4;
    lapStart = 0; lastLap = 0; prevLap = 0;
    bestLap = bestLaps[TRACKS[settings.track].id] ?? Infinity;
    wrongWayT = 0; resultsShown = false; camInit = false;
    camera.fov = 62;
    state = 'countdown';
    showScreen(null);
    $('hud').classList.remove('hidden');
    $('controls').classList.remove('hidden');
    applyControlMode();
    $('hud-total').textContent = cars.length;
    $('hud-best').textContent = 'BEST ' + fmt(bestLap);
    if (settings.control === 'tilt') input.calibrate();
    sound.startEngine();
    $('loading').classList.add('out');
  }, 30);
}

function quitToMenu() {
  state = 'menu';
  sound.stopEngine();
  $('hud').classList.add('hidden');
  $('controls').classList.add('hidden');
  $('speedlines').classList.remove('on');
  setupGrid();
  for (const c of cars) c.syncModel(0);
  showScreen('main');
}

function pauseGame() {
  if (state !== 'race' && state !== 'countdown') return;
  pausedFrom = state;
  state = 'paused';
  sound.stopEngine();
  showScreen('pause');
}
let pausedFrom = 'race';
function resumeGame() {
  state = pausedFrom;
  showScreen(null);
  applyControlMode();
  sound.startEngine();
}

function fmt(t) {
  if (!isFinite(t)) return '--:--.--';
  const m = Math.floor(t / 60), s = t - m * 60;
  return `${m}:${s.toFixed(2).padStart(5, '0')}`;
}
const ord = n => (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');

function standings() {
  return [...cars].sort((a, b) => {
    if (a.finished && b.finished) return a.finishTime - b.finishTime;
    if (a.finished) return -1;
    if (b.finished) return 1;
    return b.dist - a.dist;
  });
}

function showResults() {
  const order = standings();
  const me = order.indexOf(player) + 1;
  $('res-title').textContent = me === 1 ? '🏆 Victory!' : `You finished ${me}${ord(me)}`;
  const body = $('res-body');
  body.innerHTML = '';
  order.forEach((c, i) => {
    const tr = document.createElement('tr');
    if (c === player) tr.className = 'me';
    const time = c.finished ? fmt(c.finishTime) : 'racing…';
    const gap = c.finished && i > 0 && order[0].finished ? `+${(c.finishTime - order[0].finishTime).toFixed(2)}` : '';
    tr.innerHTML = `<td class="p">${i + 1}</td><td><span class="dot" style="background:${c.color}"></span>${c.name}</td><td class="t">${time}</td><td class="t dim">${gap}</td>`;
    body.appendChild(tr);
  });
  const row = document.createElement('tr');
  row.innerHTML = `<td></td><td class="dim">Best lap</td><td class="t">${fmt(bestLap)}</td><td></td>`;
  body.appendChild(row);
}

// ------------------------------------------------------------------ main loop
let last = performance.now();
let hudAcc = 0;
function frame(now) {
  requestAnimationFrame(frame);
  let dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!track) return;

  if (state === 'menu') {
    updateMenuCamera(dt);
  } else if (state === 'countdown' || state === 'race' || state === 'finished') {
    step(dt);
  }
  if (state === 'paused' && player) updateCamera(0);

  if (currentScreen === 'settings') updateTiltTest();
  updateSun();
  track.follow(camera);
  updateParticles(dt);
  renderer.render(scene, camera);
}

function step(dt) {
  const inp = input.read(dt);
  if (state === 'countdown') {
    countdown -= dt;
    const n = Math.ceil(countdown);
    if (n !== lastBeep && n >= 1 && n <= 3) {
      lastBeep = n;
      showCount(String(n));
      sound.beep(520, 0.22);
    }
    if (countdown <= 0) {
      state = 'race';
      showCount('GO!', true);
      sound.beep(1040, 0.5);
    }
    // rev the engine on the grid
    sound.updateEngine(inp.throttle ? 30 : 0, player.maxSpeed, inp.throttle, 0, false, false);
    for (const c of cars) c.syncModel(dt);
    updateCamera(dt);
    updateHud(dt, inp);
    return;
  }

  raceTime += dt;
  if (state === 'race') {
    Object.assign(player.input, inp);
  } else if (autopilot) {
    autopilot.update(dt, cars, null, raceTime);
  }
  for (const b of bots) b.update(dt, cars, player, raceTime);

  const sub = 2, h = dt / sub;
  for (let k = 0; k < sub; k++) {
    for (const c of cars) c.update(h);
    collide();
  }
  for (const c of cars) {
    c.syncModel(dt);
    // finish line / laps
    const L = track.L;
    if (!c.finished && c.dist >= settings.laps * L) {
      c.finished = true;
      c.finishTime = raceTime;
    }
    // smoke & dust
    const av = Math.abs(c.speed);
    const near = c === player || (c.x - player.x) ** 2 + (c.z - player.z) ** 2 < 3600;
    if (near && ((c.slip > 5 && av > 8) || (c.offroad && av > 10)) && Math.random() < 0.7) {
      const fx = Math.sin(c.heading), fz = Math.cos(c.heading);
      const side = Math.random() < 0.5 ? -0.9 : 0.9;
      emit(c.x - fx * 1.5 - fz * side, c.y + 0.3, c.z - fz * 1.5 + fx * side,
        -c.vx * 0.15 + (Math.random() - 0.5) * 2, 1 + Math.random(), -c.vz * 0.15 + (Math.random() - 0.5) * 2,
        c.offroad ? 2.2 : 1.4);
    }
  }

  // player lap logic
  const lapNow = Math.floor(player.dist / track.L);
  if (lapNow > prevLap && lapNow >= 1) {
    const lapTime = raceTime - lapStart;
    lapStart = raceTime;
    lastLap = lapTime;
    prevLap = lapNow;
    let msg = `LAP ${fmt(lapTime)}`;
    if (lapTime < bestLap) {
      bestLap = lapTime;
      bestLaps[TRACKS[settings.track].id] = bestLap;
      localStorage.setItem('tr-best', JSON.stringify(bestLaps));
      $('hud-best').textContent = 'BEST ' + fmt(bestLap);
      msg = `BEST LAP ${fmt(lapTime)}`;
    }
    if (lapNow === settings.laps - 1) msg = 'FINAL LAP';
    if (lapNow < settings.laps) { showMsg(msg, 2); sound.beep(880, 0.15, 'sine'); }
  }

  if (state === 'race' && player.finished) {
    state = 'finished';
    const pos = standings().indexOf(player) + 1;
    showMsg(pos === 1 ? 'YOU WIN!' : `FINISHED ${pos}${ord(pos)}`, 3);
    sound.whoosh();
    autopilot = new BotDriver(player, track, 'normal', rng(1), true);
    player.maxSpeed = 74 * 0.9;
    player.input.nitro = false;
    setTimeout(() => {
      if (state !== 'finished') return;
      resultsShown = true;
      showResults();
      showScreen('results');
      $('controls').classList.add('hidden');
    }, 2500);
  }

  // wrong way
  if (state === 'race') {
    const th = Math.atan2(track.tx[player.idx], track.tz[player.idx]);
    const wrong = Math.cos(wrapAngle(player.heading - th)) < -0.2 && Math.abs(player.speed) > 3;
    wrongWayT = wrong ? wrongWayT + dt : 0;
    if (wrongWayT > 1.2 && msgTimer <= 0.1) showMsg('WRONG WAY', 0.6, true);
  }

  if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) $('msg').classList.remove('show'); }

  if (resultsShown && (hudAcc += dt) > 0.5) { hudAcc = 0; showResults(); }

  sound.updateEngine(player.speed, player.maxSpeed, player.input.throttle, player.slip, player.offroad, player.boosting);
  $('speedlines').classList.toggle('on', player.boosting);
  updateCamera(dt);
  updateHud(dt, inp);
}

function collide() {
  for (let i = 0; i < cars.length; i++) {
    for (let j = i + 1; j < cars.length; j++) {
      const a = cars[i], b = cars[j];
      const dx = b.x - a.x, dz = b.z - a.z;
      const d2 = dx * dx + dz * dz;
      const R = 2.3;
      if (d2 > R * R * 1.6 || d2 < 1e-6) continue;
      // treat each car as two circles (front & back) for a better fit
      let hit = false;
      for (const oa of [-1.1, 1.1]) for (const ob of [-1.1, 1.1]) {
        const ax = a.x + Math.sin(a.heading) * oa, az = a.z + Math.cos(a.heading) * oa;
        const bx = b.x + Math.sin(b.heading) * ob, bz = b.z + Math.cos(b.heading) * ob;
        const ex = bx - ax, ez = bz - az, e2 = ex * ex + ez * ez;
        const r = 2.0;
        if (e2 < r * r && e2 > 1e-6) {
          const e = Math.sqrt(e2), nx = ex / e, nz = ez / e, pen = (r - e) * 0.5;
          a.x -= nx * pen; a.z -= nz * pen; b.x += nx * pen; b.z += nz * pen;
          const rv = (b.vx - a.vx) * nx + (b.vz - a.vz) * nz;
          if (rv < 0) {
            const imp = -rv * 0.6;
            a.vx -= nx * imp; a.vz -= nz * imp; b.vx += nx * imp; b.vz += nz * imp;
            hit = Math.max(hit || 0, -rv);
          }
        }
      }
      if (hit && (a === player || b === player) && hit > 3 && player.hitCooldown <= 0) {
        sound.crash(hit); vibrate(30 + hit * 3); player.hitCooldown = 0.35;
      }
    }
  }
}

let countTimer = null;
function showCount(text, go = false) {
  const el = $('countdown');
  el.textContent = text;
  el.classList.remove('pop', 'go');
  void el.offsetWidth;
  el.classList.add('pop');
  if (go) el.classList.add('go');
  clearTimeout(countTimer);
  countTimer = setTimeout(() => { el.textContent = ''; }, 900);
}

const hudCache = {};
function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }
function updateHud(dt, inp) {
  const kmh = Math.round(Math.abs(player.speed) * 3.6);
  setText('hud-speed', String(kmh));
  setText('hud-gear', player.speed < -0.5 ? 'R' : String(sound.gear || 1));
  const frac = clamp(Math.abs(player.speed) / (player.maxSpeed * 1.28), 0, 1);
  $('gauge-fill').style.strokeDashoffset = String(252 * (1 - frac));
  $('hud-nitro').style.transform = `scaleX(${player.nitro.toFixed(3)})`;
  const order = standings();
  const pos = order.indexOf(player) + 1;
  setText('hud-pos', String(pos));
  setText('hud-suffix', ord(pos));
  const lap = clamp(Math.floor(player.dist / track.L) + 1, 1, settings.laps);
  setText('hud-lap', `${lap}/${settings.laps}`);
  setText('hud-time', fmt(raceTime));
  if (settings.control === 'tilt') {
    $('tilt-wheel').style.transform = `rotate(${(inp.steer * 90).toFixed(1)}deg)`;
  }
  drawMinimap();
}

// ------------------------------------------------------------------ UI / menus
let currentScreen = 'main';
let settingsReturn = 'main';
function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
  currentScreen = name;
  if (name) $('screen-' + name).classList.add('active');
}

function seg(el, options, get, set) {
  el.innerHTML = '';
  for (const [val, label] of options) {
    const b = document.createElement('button');
    b.textContent = label;
    b.classList.toggle('on', get() === val);
    b.addEventListener('click', () => {
      sound.unlock(); sound.click();
      set(val); save();
      el.querySelectorAll('button').forEach(x => x.classList.remove('on'));
      b.classList.add('on');
    });
    el.appendChild(b);
  }
}

function buildSetup() {
  const list = $('track-list');
  list.innerHTML = '';
  TRACKS.forEach((def, i) => {
    const card = document.createElement('div');
    card.className = 'track-card' + (i === settings.track ? ' sel' : '');
    const cv = document.createElement('canvas');
    cv.width = 320; cv.height = 200;
    drawTrackPreview(cv, def);
    const best = bestLaps[def.id];
    card.innerHTML = `<div class="tn">${def.name}</div><div class="td">${def.desc}</div>${best ? `<div class="tb">${fmt(best)}</div>` : ''}`;
    card.prepend(cv);
    card.addEventListener('click', () => {
      sound.unlock(); sound.click();
      if (settings.track === i) return;
      settings.track = i; save();
      list.querySelectorAll('.track-card').forEach((c, k) => c.classList.toggle('sel', k === i));
      loadTrack(i);
      setupGrid();
    });
    list.appendChild(card);
  });
  seg($('opt-laps'), [[1, '1'], [2, '2'], [3, '3'], [5, '5']], () => settings.laps, v => (settings.laps = v));
  seg($('opt-bots'), [[1, '1'], [3, '3'], [5, '5'], [7, '7']], () => settings.bots, v => { settings.bots = v; setupGrid(); });
  seg($('opt-diff'), [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']], () => settings.difficulty, v => (settings.difficulty = v));
  seg($('opt-ctl'), [['buttons', 'Buttons'], ['tilt', 'Tilt (Gyro)']], () => settings.control, v => { settings.control = v; onControlChanged(); });
  const sw = $('opt-color');
  sw.innerHTML = '';
  CAR_COLORS.forEach((col, i) => {
    const d = document.createElement('i');
    d.style.background = col;
    d.classList.toggle('on', i === settings.color);
    d.addEventListener('click', () => {
      sound.unlock(); sound.click();
      settings.color = i; save();
      sw.querySelectorAll('i').forEach((x, k) => x.classList.toggle('on', k === i));
      if (player) player.model.paint.color.set(col);
    });
    sw.appendChild(d);
  });
}

function buildSettings() {
  seg($('set-ctl'), [['buttons', 'Buttons'], ['tilt', 'Tilt (Gyro)']], () => settings.control, v => { settings.control = v; onControlChanged(); });
  const sens = $('set-sens');
  sens.value = settings.sensitivity;
  sens.oninput = () => { settings.sensitivity = parseFloat(sens.value); save(); };
  seg($('set-invert'), [[false, 'Off'], [true, 'On']], () => settings.invertTilt, v => (settings.invertTilt = v));
  seg($('set-autogas'), [[false, 'Off'], [true, 'On']], () => settings.autoGas, v => (settings.autoGas = v));
  seg($('set-gfx'), [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], () => settings.graphics, v => {
    settings.graphics = v;
    applyGraphics();
    if (state === 'menu') { loadTrack(settings.track); setupGrid(); }
  });
  seg($('set-sound'), [[true, 'On'], [false, 'Off']], () => settings.sound, v => { settings.sound = v; sound.setEnabled(v); });
  seg($('set-vibe'), [[true, 'On'], [false, 'Off']], () => settings.vibration, v => (settings.vibration = v));
}

function onControlChanged() {
  // keep both control pickers in sync
  for (const id of ['opt-ctl', 'set-ctl']) {
    $(id).querySelectorAll('button').forEach((b, i) => b.classList.toggle('on', (i === 1) === (settings.control === 'tilt')));
  }
  if (settings.control === 'tilt') { input.requestTiltPermission(); input.calibrate(); }
  applyControlMode();
}

function applyControlMode() {
  document.body.classList.toggle('mode-tilt', settings.control === 'tilt');
  document.body.classList.toggle('mode-buttons', settings.control !== 'tilt');
}

function updateTiltTest() {
  const a = (input.rawTilt() - input.tiltCenter) * 180 / Math.PI * (settings.invertTilt ? -1 : 1);
  const maxDeg = lerp(42, 12, settings.sensitivity);
  const v = clamp(a / maxDeg, -1, 1);
  $('tilt-dot').style.left = `${50 + v * 50}%`;
  $('tilt-hint').textContent = input.hasTilt()
    ? 'Hold the phone like a steering wheel and press Calibrate. Tilt right → dot moves right.'
    : 'No tilt sensor detected yet — move the device, or use Buttons.';
}

document.addEventListener('click', e => {
  const go = e.target.closest('[data-go]');
  if (!go) return;
  sound.unlock(); sound.click();
  const to = go.dataset.go;
  if (to === 'settings') { settingsReturn = currentScreen; buildSettings(); }
  if (to === 'setup') buildSetup();
  showScreen(to);
});
$('settings-back').addEventListener('click', () => { sound.click(); showScreen(settingsReturn || 'main'); });
$('btn-calibrate').addEventListener('click', () => { sound.unlock(); input.requestTiltPermission(); input.calibrate(); sound.click(); });
$('btn-start').addEventListener('click', startRace);
$('btn-pause').addEventListener('click', pauseGame);
$('btn-cam').addEventListener('click', () => { settings.camera = (settings.camera + 1) % 3; save(); camInit = false; });
$('btn-resume').addEventListener('click', resumeGame);
$('btn-restart').addEventListener('click', startRace);
$('btn-quit').addEventListener('click', quitToMenu);
$('btn-again').addEventListener('click', startRace);
$('btn-next').addEventListener('click', () => { settings.track = (settings.track + 1) % TRACKS.length; save(); startRace(); });
$('btn-menu').addEventListener('click', quitToMenu);
$('btn-exit').addEventListener('click', () => { if (isAndroid) window.AndroidBridge.exitApp(); });
window.addEventListener('keydown', e => {
  if (e.code === 'Escape' || e.code === 'KeyP') window.onAppBack();
  if (e.code === 'KeyC' && player && state !== 'menu') { settings.camera = (settings.camera + 1) % 3; camInit = false; }
});
document.addEventListener('pointerdown', () => sound.unlock(), { once: true });

// Hooks called from the Android activity
window.onAppPause = () => pauseGame();
window.onAppBack = () => {
  if (state === 'race' || state === 'countdown') { pauseGame(); return true; }
  if (state === 'paused' && currentScreen === 'pause') { resumeGame(); return true; }
  if (currentScreen === 'settings') { showScreen(settingsReturn || 'main'); return true; }
  if (currentScreen === 'results') { quitToMenu(); return true; }
  if (currentScreen === 'setup') { showScreen('main'); return true; }
  if (currentScreen === 'main' && isAndroid) window.AndroidBridge.exitApp();
  return false;
};

// ------------------------------------------------------------------ boot
applyGraphics();
applyControlMode();
loadTrack(settings.track);
setupGrid();
for (const c of cars) c.syncModel(0);
showScreen('main');
requestAnimationFrame(t => { last = t; frame(t); });
setTimeout(() => $('loading').classList.add('out'), 50);

// expose for debugging / automated tests
window.__game = { get state() { return state; }, get cars() { return cars; }, get player() { return player; }, settings, startRace, get track() { return track; } };
