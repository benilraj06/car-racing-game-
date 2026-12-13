import { clamp, lerp } from './geom.js';

const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake',
  Space: 'nitro', ShiftLeft: 'nitro', ShiftRight: 'nitro', KeyN: 'nitro',
};

/**
 * Merges touch buttons, keyboard and tilt (gyroscope) into one driving input.
 */
export class Input {
  constructor(settings, root) {
    this.settings = settings;
    this.root = root;
    this.touch = new Set();
    this.mouse = new Set();
    this.keys = new Set();
    this.tilt = 0;
    this.tiltCenter = 0;
    this.webTilt = null;
    this.steer = 0;
    this.tiltSteer = 0;

    const update = e => {
      e.preventDefault();
      this.touch.clear();
      for (const t of e.touches) {
        const el = document.elementFromPoint(t.clientX, t.clientY);
        const btn = el && el.closest('[data-ctl]');
        if (btn) this.touch.add(btn.dataset.ctl);
      }
      this._paint();
    };
    for (const ev of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      root.addEventListener(ev, update, { passive: false });
    }
    root.addEventListener('mousedown', e => {
      const btn = e.target.closest('[data-ctl]');
      if (btn) { this.mouse.add(btn.dataset.ctl); this._paint(); }
    });
    window.addEventListener('mouseup', () => { this.mouse.clear(); this._paint(); });
    window.addEventListener('keydown', e => {
      const k = KEYMAP[e.code];
      if (k) { this.keys.add(k); e.preventDefault(); }
    });
    window.addEventListener('keyup', e => { const k = KEYMAP[e.code]; if (k) this.keys.delete(k); });
    window.addEventListener('blur', () => { this.keys.clear(); this.touch.clear(); this.mouse.clear(); });

    // Browser fallback for tilt when not running inside the Android app.
    if (!window.AndroidBridge) {
      window.addEventListener('devicemotion', e => {
        const g = e.accelerationIncludingGravity;
        if (!g || g.x == null) return;
        const ang = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
        let sx, sy;
        switch ((ang + 360) % 360) {
          case 90: sx = -g.y; sy = g.x; break;
          case 180: sx = -g.x; sy = -g.y; break;
          case 270: sx = g.y; sy = -g.x; break;
          default: sx = g.x; sy = g.y;
        }
        this.webTilt = -Math.atan2(sx, sy);
      });
    }
  }

  async requestTiltPermission() {
    const DM = window.DeviceMotionEvent;
    if (DM && typeof DM.requestPermission === 'function') {
      try { await DM.requestPermission(); } catch (_) { /* ignored */ }
    }
  }

  hasTilt() {
    if (window.AndroidBridge) {
      try { return window.AndroidBridge.hasTilt(); } catch (_) { return false; }
    }
    return this.webTilt !== null;
  }

  rawTilt() {
    if (window.AndroidBridge) {
      try { return window.AndroidBridge.getTilt(); } catch (_) { return 0; }
    }
    return this.webTilt ?? 0;
  }

  calibrate() { this.tiltCenter = this.rawTilt(); }

  _paint() {
    const all = this.pressedSet();
    this.root.querySelectorAll('[data-ctl]').forEach(el => el.classList.toggle('down', all.has(el.dataset.ctl)));
  }

  pressedSet() {
    return new Set([...this.touch, ...this.mouse, ...this.keys]);
  }

  /** Returns the merged driving input for this frame. */
  read(dt) {
    const p = this.pressedSet();
    const s = this.settings;
    let target = (p.has('right') ? 1 : 0) - (p.has('left') ? 1 : 0);
    // buttons/keys ramp so taps give fine control
    if (target !== 0) this.steer = clamp(this.steer + target * dt * 4.5 * (Math.sign(target) !== Math.sign(this.steer) ? 2 : 1), -1, 1);
    else this.steer = Math.abs(this.steer) < dt * 6 ? 0 : this.steer - Math.sign(this.steer) * dt * 6;

    let steer = this.steer;
    if (s.control === 'tilt') {
      let a = (this.rawTilt() - this.tiltCenter) * 180 / Math.PI;
      if (s.invertTilt) a = -a;
      const maxDeg = lerp(42, 12, s.sensitivity);
      const dz = 1.5;
      const v = Math.abs(a) < dz ? 0 : (a - Math.sign(a) * dz) / maxDeg;
      this.tiltSteer = lerp(this.tiltSteer, clamp(v, -1, 1), Math.min(1, dt * 18));
      if (target === 0) steer = this.tiltSteer;
    }
    const gas = p.has('gas') || (s.control === 'tilt' && s.autoGas && !p.has('brake'));
    return {
      steer,
      throttle: gas ? 1 : 0,
      brake: p.has('brake') ? 1 : 0,
      nitro: p.has('nitro'),
    };
  }
}
