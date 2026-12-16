// Efectos de sonido sintetizados con Web Audio (sin archivos externos).
export const Sound = {
  ctx: null,
  _noise: null,
  on: localStorage.getItem('tombola:sound') !== 'off',

  ac() {
    if (!this.ctx) {
      const C = window.AudioContext || window.webkitAudioContext;
      if (!C) return null;
      this.ctx = new C();
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  },
  ready() { return this.on && this.ac(); },
  toggle() {
    this.on = !this.on;
    localStorage.setItem('tombola:sound', this.on ? 'on' : 'off');
    return this.on;
  },
  noiseBuf() {
    const c = this.ctx;
    if (!this._noise) {
      const b = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      this._noise = b;
    }
    return this._noise;
  },
  tone(f, t, dur, type = 'sine', vol = 0.2) {
    const c = this.ctx;
    const o = c.createOscillator();
    const g = c.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(c.destination);
    o.start(t);
    o.stop(t + dur + 0.05);
  },
  burst(t, dur, vol, freq, q = 1, type = 'bandpass', freqEnd) {
    const c = this.ctx;
    const s = c.createBufferSource();
    s.buffer = this.noiseBuf();
    const f = c.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (freqEnd) f.frequency.exponentialRampToValueAtTime(freqEnd, t + dur);
    f.Q.value = q;
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f).connect(g).connect(c.destination);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.05);
  },
  rattle(sec = 2.4) {
    if (!this.ready()) return;
    const c = this.ctx;
    const t0 = c.currentTime + 0.02;
    let t = t0;
    while (t < t0 + sec) {
      const k = (t - t0) / sec;
      const I = Math.sin(Math.PI * Math.min(1, k * 1.1));
      this.burst(t, 0.03 + Math.random() * 0.03, 0.04 + 0.14 * I * Math.random(), 1800 + Math.random() * 3600, 6);
      t += 0.022 + Math.random() * 0.06 * (1.25 - I);
    }
  },
  reveal() {
    if (!this.ready()) return;
    const t = this.ctx.currentTime;
    this.tone(988, t, 0.25, 'triangle', 0.18);
    this.tone(1480, t + 0.09, 0.5, 'triangle', 0.16);
  },
  fanfare() {
    if (!this.ready()) return;
    const t = this.ctx.currentTime;
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      this.tone(f, t + i * 0.12, 0.35, 'triangle', 0.18);
      this.tone(f, t + i * 0.12, 0.3, 'square', 0.03);
    });
    notes.forEach((f) => this.tone(f, t + 0.52, 1.3, 'triangle', 0.09));
  },
  splash() {
    if (!this.ready()) return;
    const t = this.ctx.currentTime;
    this.burst(t, 0.9, 0.35, 1400, 0.7, 'lowpass', 160);
    this.burst(t + 0.04, 0.45, 0.14, 3200, 1, 'bandpass', 600);
  },
  buzz() {
    if (!this.ready()) return;
    const t = this.ctx.currentTime;
    this.tone(220, t, 0.18, 'sawtooth', 0.06);
    this.tone(150, t + 0.12, 0.3, 'sawtooth', 0.05);
  },
};
