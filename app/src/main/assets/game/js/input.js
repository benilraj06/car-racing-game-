import { clamp, lerp } from './geom.js';

const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'gas', KeyW: 'gas', ArrowDown: 'brake', KeyS: 'brake',
  Space: 'nitro', ShiftLeft: 'nitro', ShiftRight: 'nitro', KeyN: 'nitro',
};

/**
 * Merges touch buttons, the analog drag pad, keyboard and tilt (gyroscope)
 * into one driving input.
 *
 * Steering modes (settings.control):
 *   buttons – ◀ ▶ buttons, with a fast ramp so taps give small corrections
 *   drag    – put a thumb anywhere on the left side and slide it: analog steering
 *   tilt    – hold the phone like a steering wheel
 */
export class Input {
  constructor(settings, root, haptic) {
    this.settings = settings;
    this.root = root;
    this.haptic = haptic || (() => {});
    this.touch = new Set();
    this.mouse = new Set();
    this.keys = new Set();
    this.tiltCenter = 0;
    this.webTilt = null;
    this.btnSteer = 0;
    this.tiltSteer = 0;
    this.drag = null; // { id, x0, x }
    this.dragSteer = 0;
    this._lastPressed = new Set();
    this.knob = root.querySelector('#drag-knob');
    this.dragZone = root.querySelector('[data-zone=drag]');

    const onTouch = e => {
      e.preventDefault();
      if (e.type === 'touchstart') {
        for (const t of e.changedTouches) {
          const el = document.elementFromPoint(t.clientX, t.clientY);
          if (!this.drag && el && el.closest('[data-zone=drag]')) {
            this.drag = { id: t.identifier, x0: t.clientX, x: t.clientX, y0: t.clientY };
            this._placeKnob();
          }
        }
      }
      if (this.drag) {
        let alive = false;
        for (const t of e.touches) if (t.identifier === this.drag.id) { alive = true; this.drag.x = t.clientX; }
        if (!alive) { this.drag = null; this._placeKnob(); }
      }
      this.touch.clear();
      for (const t of e.touches) {
        if (this.drag && t.identifier === this.drag.id) continue;
        const el = document.elementFromPoint(t.clientX, t.clientY);
        const btn = el && el.closest('[data-ctl]');
        if (btn) this.touch.add(btn.dataset.ctl);
      }
      this._paint();
    };
    for (const ev of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
      root.addEventListener(ev, onTouch, { passive: false });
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
    window.addEventListener('blur', () => this.reset());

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
        this.webTilt = -Math.atan2(sx, Math.hypot(sy, g.z || 0));
      });
    }
  }

  reset() {
    this.keys.clear(); this.touch.clear(); this.mouse.clear();
    this.drag = null; this.btnSteer = 0; this.dragSteer = 0;
    this._placeKnob();
    this._paint();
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

  calibrate() { this.tiltCenter = this.rawTilt(); this.tiltSteer = 0; }

  /** Tilt angle mapped to -1..1 with a deadzone and a curve that gives precision near center. */
  tiltValue() {
    const s = this.settings;
    let a = (this.rawTilt() - this.tiltCenter) * 180 / Math.PI;
    if (s.invertTilt) a = -a;
    const maxDeg = lerp(32, 9, s.sensitivity);
    const dz = 1.2;
    const m = Math.max(0, Math.abs(a) - dz) / (maxDeg - dz);
    const v = clamp(m, 0, 1);
    return Math.sign(a) * (0.45 * v + 0.55 * v * v); // gentle near center, full lock reachable
  }

  _dragRange() { return Math.max(50, Math.min(window.innerWidth, window.innerHeight) * 0.16); }

  _placeKnob() {
    if (!this.knob || !this.dragZone) return;
    if (!this.drag) {
      this.knob.style.opacity = '';
      this.knob.style.transform = '';
      this.dragZone.classList.remove('active');
      return;
    }
    const r = this.dragZone.getBoundingClientRect();
    const range = this._dragRange();
    const dx = clamp(this.drag.x - this.drag.x0, -range, range);
    this.dragZone.classList.add('active');
    this.knob.style.opacity = '1';
    this.knob.style.transform = `translate(${this.drag.x0 - r.left + dx}px, ${this.drag.y0 - r.top}px) translate(-50%, -50%)`;
    this.dragZone.style.setProperty('--x0', `${this.drag.x0 - r.left}px`);
    this.dragZone.style.setProperty('--y0', `${this.drag.y0 - r.top}px`);
  }

  _paint() {
    const all = this.pressedSet();
    this.root.querySelectorAll('[data-ctl]').forEach(el => el.classList.toggle('down', all.has(el.dataset.ctl)));
    // short haptic tick when a touch button is newly pressed
    for (const k of this.touch) if (!this._lastPressed.has(k)) { this.haptic(12); break; }
    this._lastPressed = new Set(this.touch);
  }

  pressedSet() {
    return new Set([...this.touch, ...this.mouse, ...this.keys]);
  }

  /** Returns the merged driving input for this frame. */
  read(dt) {
    const p = this.pressedSet();
    const s = this.settings;

    // digital steering (buttons / keyboard): quick ramp, instant reversal, fast centering
    const target = (p.has('right') ? 1 : 0) - (p.has('left') ? 1 : 0);
    if (target !== 0) {
      if (Math.sign(this.btnSteer) !== target) this.btnSteer = 0;
      const rate = 6.5 + Math.abs(this.btnSteer) * 4; // light taps = small corrections
      this.btnSteer = clamp(this.btnSteer + target * rate * dt, -1, 1);
    } else {
      this.btnSteer = Math.abs(this.btnSteer) < dt * 12 ? 0 : this.btnSteer - Math.sign(this.btnSteer) * dt * 12;
    }

    let steer = this.btnSteer;
    if (s.control === 'tilt' && target === 0) {
      this.tiltSteer = lerp(this.tiltSteer, this.tiltValue(), Math.min(1, dt * 22));
      steer = this.tiltSteer;
    } else if (s.control === 'drag' && target === 0) {
      if (this.drag) {
        const v = clamp((this.drag.x - this.drag.x0) / this._dragRange(), -1, 1);
        this.dragSteer = Math.sign(v) * (0.35 * Math.abs(v) + 0.65 * v * v);
        this._placeKnob();
      } else {
        this.dragSteer = 0;
      }
      steer = this.dragSteer;
    }
    const gas = p.has('gas') || (s.autoGas && !p.has('brake'));
    return {
      steer,
      throttle: gas ? 1 : 0,
      brake: p.has('brake') ? 1 : 0,
      nitro: p.has('nitro'),
    };
  }
}
