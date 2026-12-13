import * as THREE from 'three';

// Procedurally generated canvas textures (no image assets needed).

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function toTexture(c, repeat = true, srgb = true) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function speckle(ctx, w, h, count, colors, rand, maxSize = 2) {
  for (let i = 0; i < count; i++) {
    ctx.fillStyle = colors[(rand() * colors.length) | 0];
    const s = 0.5 + rand() * maxSize;
    ctx.fillRect(rand() * w, rand() * h, s, s);
  }
}

/** Road texture: U spans the road width, V repeats along the road. */
export function roadTexture(theme) {
  const [c, ctx] = canvas(512, 512);
  const rand = rng(7);
  ctx.fillStyle = theme.road;
  ctx.fillRect(0, 0, 512, 512);
  speckle(ctx, 512, 512, 22000, theme.roadSpeckle, rand, 1.6);
  // tyre-worn darker racing lanes
  const g = ctx.createLinearGradient(0, 0, 512, 0);
  g.addColorStop(0.0, 'rgba(0,0,0,0)');
  g.addColorStop(0.3, 'rgba(0,0,0,0.12)');
  g.addColorStop(0.4, 'rgba(0,0,0,0)');
  g.addColorStop(0.6, 'rgba(0,0,0,0)');
  g.addColorStop(0.7, 'rgba(0,0,0,0.12)');
  g.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 512, 512);
  // edge lines
  ctx.fillStyle = theme.lineColor;
  ctx.fillRect(18, 0, 10, 512);
  ctx.fillRect(512 - 28, 0, 10, 512);
  // center dashes
  ctx.fillRect(251, 0, 10, 256);
  // subtle cracks
  ctx.strokeStyle = 'rgba(0,0,0,0.25)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 14; i++) {
    ctx.beginPath();
    let x = rand() * 512, y = rand() * 512;
    ctx.moveTo(x, y);
    for (let k = 0; k < 5; k++) { x += (rand() - 0.5) * 30; y += rand() * 20; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  return toTexture(c);
}

export function curbTexture(a, b) {
  const [c, ctx] = canvas(64, 128);
  ctx.fillStyle = a; ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = b; ctx.fillRect(0, 64, 64, 64);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(0, 0, 6, 128);
  return toTexture(c);
}

export function checkerTexture() {
  const [c, ctx] = canvas(256, 64);
  const n = 16, s = 256 / n;
  for (let y = 0; y < 4; y++) for (let x = 0; x < n; x++) {
    ctx.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4';
    ctx.fillRect(x * s, y * s, s, s);
  }
  const t = toTexture(c, false);
  return t;
}

export function groundTexture(theme) {
  const [c, ctx] = canvas(512, 512);
  const rand = rng(11);
  ctx.fillStyle = theme.ground[0];
  ctx.fillRect(0, 0, 512, 512);
  // soft blotches
  for (let i = 0; i < 90; i++) {
    const x = rand() * 512, y = rand() * 512, r = 20 + rand() * 70;
    const col = theme.ground[1 + ((rand() * (theme.ground.length - 1)) | 0)];
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, col);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = g;
    for (const dx of [-512, 0, 512]) for (const dy of [-512, 0, 512]) {
      ctx.save(); ctx.translate(dx, dy); ctx.fillRect(x - r, y - r, r * 2, r * 2); ctx.restore();
    }
  }
  ctx.globalAlpha = 1;
  speckle(ctx, 512, 512, 30000, theme.ground, rand, 2.2);
  return toTexture(c);
}

export function windowsTexture(seed, lit = true) {
  const [c, ctx] = canvas(128, 256);
  const rand = rng(seed);
  ctx.fillStyle = '#0c0d18';
  ctx.fillRect(0, 0, 128, 256);
  const palette = ['#ffd27a', '#ffe9b3', '#9fe7ff', '#ff8adf', '#ffffff'];
  for (let y = 6; y < 256; y += 16) {
    for (let x = 6; x < 128; x += 14) {
      const on = lit && rand() < 0.45;
      ctx.fillStyle = on ? palette[(rand() * palette.length) | 0] : '#1a1c2c';
      ctx.globalAlpha = on ? 0.6 + rand() * 0.4 : 1;
      ctx.fillRect(x, y, 8, 10);
    }
  }
  ctx.globalAlpha = 1;
  return toTexture(c);
}

export function barrierTexture(a, b) {
  const [c, ctx] = canvas(128, 32);
  ctx.fillStyle = a; ctx.fillRect(0, 0, 128, 32);
  ctx.fillStyle = b;
  for (let x = -32; x < 160; x += 32) {
    ctx.beginPath();
    ctx.moveTo(x, 32); ctx.lineTo(x + 16, 32); ctx.lineTo(x + 32, 0); ctx.lineTo(x + 16, 0);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(0,0,0,0.3)';
  ctx.fillRect(0, 28, 128, 4);
  return toTexture(c);
}

/** Soft round blob used for the fake car shadow and particles. */
export function blobTexture(inner = 'rgba(0,0,0,0.65)', outer = 'rgba(0,0,0,0)') {
  const [c, ctx] = canvas(128, 128);
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, inner);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  return toTexture(c, false);
}

export function glowTexture() {
  return blobTexture('rgba(255,255,255,1)', 'rgba(255,255,255,0)');
}

export { rng };
