'use strict';

/* ============================================================
   RUNNING FIRE — procedural WebAudio sound
   ============================================================ */

class AudioSystem {
  constructor(game) {
    this.game = game;
    this.ctx = null;
    this.master = null;
    this.comp = null;
    this.noiseBuf = null;
    this.muted = false;
    this.lastShot = 0;
    this.ambientT = rand(3, 7);
    this._vol = 0.55;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.comp = this.ctx.createDynamicsCompressor();
      this.comp.threshold.value = -16;
      this.comp.knee.value = 22;
      this.comp.ratio.value = 5;
      this.comp.attack.value = 0.004;
      this.comp.release.value = 0.22;
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this._vol;
      this.master.connect(this.comp);
      this.comp.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 1.2);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buf.getChannelData(0);
      let last = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        last = 0.72 * last + 0.38 * white;
        data[i] = last;
      }
      this.noiseBuf = buf;
    } catch (e) { /* audio unavailable */ }
  }

  setMuted(m) {
    this.muted = m;
    if (this.master && this.ctx) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime);
      this.master.gain.linearRampToValueAtTime(m ? 0 : this._vol, this.ctx.currentTime + 0.08);
    }
  }

  toggleMute() { this.setMuted(!this.muted); return this.muted; }

  /* position → volume/pan relative to camera focus */
  _spatial(x, y) {
    const g = this.game;
    if (!g || !g.camera) return { v: 0.4, pan: 0 };
    const dx = x - g.camera.x, dy = y - g.camera.y;
    const d = Math.hypot(dx, dy);
    const viewW = (g.view.w || 1600) / (g.camera.zoom || 1);
    const v = clamp(1 - d / Math.max(700, viewW * 0.95), 0.03, 1);
    return { v, pan: clamp(dx / (viewW * 0.5), -1, 1) * 0.8 };
  }

  _out(pan) {
    if (!this.ctx) return null;
    if (pan && Math.abs(pan) > 0.02) {
      const p = this.ctx.createStereoPanner();
      p.pan.value = pan;
      p.connect(this.master);
      return p;
    }
    return this.master;
  }

  _noise(dur, opts = {}) {
    if (!this.ctx || !this.noiseBuf) return;
    const t = this.ctx.currentTime + (opts.delay || 0);
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    src.playbackRate.value = opts.rate || 1;
    const filter = this.ctx.createBiquadFilter();
    filter.type = opts.filter || 'bandpass';
    filter.frequency.setValueAtTime(opts.freq || 1400, t);
    if (opts.freqEnd) filter.frequency.exponentialRampToValueAtTime(Math.max(40, opts.freqEnd), t + dur);
    filter.Q.value = opts.q === undefined ? 0.9 : opts.q;
    const gain = this.ctx.createGain();
    const peak = Math.max(0.001, opts.gain || 0.2);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const out = this._out(opts.pan);
    src.connect(filter); filter.connect(gain); gain.connect(out);
    src.start(t, rand(0, 0.5));
    src.stop(t + dur + 0.02);
  }

  _tone(dur, opts = {}) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + (opts.delay || 0);
    const osc = this.ctx.createOscillator();
    osc.type = opts.type || 'sine';
    osc.frequency.setValueAtTime(opts.freq || 440, t);
    if (opts.freqEnd) osc.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), t + dur);
    const gain = this.ctx.createGain();
    const peak = Math.max(0.001, opts.gain || 0.1);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(peak, t + (opts.attack || 0.006));
    gain.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const out = this._out(opts.pan);
    osc.connect(gain); gain.connect(out);
    osc.start(t); osc.stop(t + dur + 0.02);
  }

  shoot(kind, x, y, playerShot = false) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this.lastShot < 0.022) return;
    this.lastShot = now;
    const sp = playerShot ? { v: 0.9, pan: 0 } : this._spatial(x, y);
    if (sp.v < 0.04) return;
    const cfg = {
      rifle: { freq: 1500, gain: 0.3, dur: 0.1, rate: 1.05, body: 115 },
      smg: { freq: 2100, gain: 0.2, dur: 0.07, rate: 1.35, body: 140 },
      sniper: { freq: 900, gain: 0.45, dur: 0.2, rate: 0.8, body: 85 },
    }[kind] || { freq: 1500, gain: 0.26, dur: 0.09, rate: 1, body: 110 };
    this._noise(cfg.dur, { freq: cfg.freq, freqEnd: cfg.freq * 0.45, q: 0.8, gain: cfg.gain * sp.v, pan: sp.pan, rate: cfg.rate });
    this._tone(0.09, { type: 'sine', freq: cfg.body, freqEnd: cfg.body * 0.45, gain: 0.13 * sp.v, pan: sp.pan });
    if (kind === 'sniper') this._noise(0.14, { freq: 3000, freqEnd: 800, q: 0.6, gain: 0.12 * sp.v, pan: sp.pan, delay: 0.01 });
  }

  hitmarker() {
    this._tone(0.05, { type: 'square', freq: 1560, gain: 0.055 });
    this._tone(0.06, { type: 'sine', freq: 780, gain: 0.05 });
  }

  hitFlesh(x, y) {
    const sp = this._spatial(x, y);
    if (sp.v < 0.08) return;
    this._noise(0.09, { filter: 'lowpass', freq: 500, q: 0.5, gain: 0.1 * sp.v, pan: sp.pan });
  }

  playerHurt() {
    this._tone(0.2, { type: 'sine', freq: 120, freqEnd: 55, gain: 0.22 });
    this._noise(0.16, { filter: 'lowpass', freq: 700, freqEnd: 180, gain: 0.16 });
  }

  reload(x, y) {
    const sp = this._spatial(x, y);
    this._noise(0.04, { filter: 'highpass', freq: 2200, gain: 0.1 * sp.v, pan: sp.pan, delay: 0.01 });
    this._noise(0.05, { filter: 'highpass', freq: 1500, gain: 0.08 * sp.v, pan: sp.pan, delay: 0.32 });
  }

  grenadeThrow() {
    this._noise(0.22, { filter: 'highpass', freq: 500, freqEnd: 1800, q: 0.6, gain: 0.08 });
  }

  explosion(x, y, big = 1) {
    const sp = this._spatial(x, y);
    const v = Math.max(0.1, sp.v);
    this._noise(0.6 * big, { filter: 'lowpass', freq: 900, freqEnd: 90, q: 0.4, gain: 0.65 * v, pan: sp.pan });
    this._tone(0.55 * big, { type: 'sine', freq: 90, freqEnd: 28, gain: 0.42 * v, pan: sp.pan });
    this._noise(0.2, { filter: 'bandpass', freq: 1800, q: 0.7, gain: 0.16 * v, pan: sp.pan, delay: 0.02 });
  }

  death(x, y) {
    const sp = this._spatial(x, y);
    this._noise(0.18, { filter: 'lowpass', freq: 420, freqEnd: 120, gain: 0.14 * sp.v, pan: sp.pan });
    this._tone(0.25, { type: 'sine', freq: 140, freqEnd: 60, gain: 0.1 * sp.v, pan: sp.pan });
  }

  pickup() {
    this._tone(0.07, { type: 'triangle', freq: 660, gain: 0.08 });
    this._tone(0.1, { type: 'triangle', freq: 990, gain: 0.07, delay: 0.07 });
  }

  capture(team = 0) {
    const notes = team === 0 ? [392, 523, 659, 784] : [392, 330, 262];
    notes.forEach((f, i) => this._tone(0.18, { type: 'triangle', freq: f, gain: 0.07, delay: i * 0.1 }));
  }

  alert() {
    this._tone(0.1, { type: 'square', freq: 440, gain: 0.035 });
    this._tone(0.14, { type: 'square', freq: 330, gain: 0.03, delay: 0.11 });
  }

  uiClick() {
    this._tone(0.035, { type: 'square', freq: 520, gain: 0.035 });
  }

  update(dt, active) {
    if (!this.ctx) return;
    this.ambientT -= dt;
    if (this.ambientT <= 0) {
      this.ambientT = rand(5, 12);
      if (active) {
        this._noise(0.9, { filter: 'lowpass', freq: 240, freqEnd: 60, q: 0.4, gain: rand(0.03, 0.07) });
        this._tone(0.7, { type: 'sine', freq: 60, freqEnd: 30, gain: rand(0.02, 0.045) });
      }
    }
  }
}
