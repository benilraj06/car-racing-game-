// Synthesized sound effects with WebAudio (no audio files needed).
export class Sound {
  constructor() {
    this.ctx = null;
    this.enabled = true;
    this.engine = null;
  }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.enabled ? 0.6 : 0;
      this.master.connect(this.ctx.destination);
      this._noiseBuf = this._makeNoise();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
  }

  setEnabled(on) {
    this.enabled = on;
    if (this.master) this.master.gain.value = on ? 0.6 : 0;
  }

  _makeNoise() {
    const len = this.ctx.sampleRate;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  startEngine() {
    if (!this.ctx || this.engine) return;
    const c = this.ctx;
    const o1 = c.createOscillator(); o1.type = 'sawtooth';
    const o2 = c.createOscillator(); o2.type = 'square';
    const filt = c.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 900; filt.Q.value = 4;
    const g = c.createGain(); g.gain.value = 0;
    const g2 = c.createGain(); g2.gain.value = 0.35;
    o1.connect(filt); o2.connect(g2); g2.connect(filt); filt.connect(g); g.connect(this.master);
    // tyre screech / rumble
    const n = c.createBufferSource(); n.buffer = this._noiseBuf; n.loop = true;
    const nf = c.createBiquadFilter(); nf.type = 'bandpass'; nf.frequency.value = 1800; nf.Q.value = 2.5;
    const ng = c.createGain(); ng.gain.value = 0;
    n.connect(nf); nf.connect(ng); ng.connect(this.master);
    // wind / road noise
    const w = c.createBufferSource(); w.buffer = this._noiseBuf; w.loop = true;
    const wf = c.createBiquadFilter(); wf.type = 'lowpass'; wf.frequency.value = 500;
    const wg = c.createGain(); wg.gain.value = 0;
    w.connect(wf); wf.connect(wg); wg.connect(this.master);
    o1.start(); o2.start(); n.start(); w.start();
    this.engine = { o1, o2, filt, g, n, nf, ng, w, wf, wg };
  }

  stopEngine() {
    if (!this.engine) return;
    const e = this.engine;
    try { e.o1.stop(); e.o2.stop(); e.n.stop(); e.w.stop(); } catch (_) { /* already stopped */ }
    e.g.disconnect(); e.ng.disconnect(); e.wg.disconnect();
    this.engine = null;
  }

  /** speed: m/s, maxSpeed: m/s, throttle 0..1, slip: m/s, offroad bool */
  updateEngine(speed, maxSpeed, throttle, slip, offroad, boosting) {
    if (!this.engine) return;
    const e = this.engine, t = this.ctx.currentTime;
    const ratio = Math.min(1.3, Math.abs(speed) / maxSpeed);
    const gears = [0, 0.18, 0.34, 0.5, 0.66, 0.82, 1.4];
    let gear = 1;
    while (gear < gears.length - 1 && ratio > gears[gear]) gear++;
    const lo = gears[gear - 1], hi = gears[gear];
    const rpm = 0.25 + 0.75 * ((ratio - lo) / (hi - lo));
    this.gear = gear;
    this.rpm = rpm;
    const f = 45 + rpm * 120 + gear * 8;
    e.o1.frequency.setTargetAtTime(f, t, 0.05);
    e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.05);
    e.filt.frequency.setTargetAtTime(500 + rpm * 1400 + throttle * 600 + (boosting ? 800 : 0), t, 0.05);
    e.g.gain.setTargetAtTime(0.08 + throttle * 0.1 + rpm * 0.05, t, 0.05);
    e.ng.gain.setTargetAtTime(Math.min(0.25, Math.max(0, slip - 2.5) * 0.04), t, 0.05);
    e.nf.frequency.setTargetAtTime(offroad ? 400 : 1800, t, 0.1);
    e.wg.gain.setTargetAtTime(Math.min(0.18, ratio * 0.12 + (offroad ? 0.12 * Math.min(1, ratio * 3) : 0)), t, 0.1);
  }

  beep(freq = 660, dur = 0.18, type = 'square', vol = 0.25) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const o = c.createOscillator(); o.type = type; o.frequency.value = freq;
    const g = c.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.02);
  }

  crash(strength = 1) {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const n = c.createBufferSource(); n.buffer = this._noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = 700;
    const g = c.createGain();
    g.gain.setValueAtTime(Math.min(0.6, 0.15 + strength * 0.03), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    n.connect(f); f.connect(g); g.connect(this.master);
    n.start(t); n.stop(t + 0.4);
  }

  whoosh() {
    if (!this.ctx) return;
    const c = this.ctx, t = c.currentTime;
    const n = c.createBufferSource(); n.buffer = this._noiseBuf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = 1.2;
    f.frequency.setValueAtTime(300, t);
    f.frequency.exponentialRampToValueAtTime(3000, t + 0.5);
    const g = c.createGain();
    g.gain.setValueAtTime(0.3, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.6);
    n.connect(f); f.connect(g); g.connect(this.master);
    n.start(t); n.stop(t + 0.65);
  }

  click() { this.beep(900, 0.05, 'sine', 0.12); }
}
