/**
 * Procedural Web Audio synthesizer for tactile ripperdoc SFX.
 * Zero external audio assets required.
 */
class SoundEngine {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.lastWeldTick = 0;
    this.lastCoolantTick = 0;
  }

  ensureContext() {
    if (this.muted) return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  playTone(freqStart, freqEnd, duration, type = 'sine', gainVal = 0.12) {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }

    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + duration + 0.01);
  }

  playNoise(duration, filterFreq = 1800, gainVal = 0.08, filterType = 'bandpass') {
    const ctx = this.ensureContext();
    if (!ctx) return;

    const sampleCount = Math.max(1, Math.floor(ctx.sampleRate * duration));
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      data[i] = Math.random() * 2 - 1;
    }

    const src = ctx.createBufferSource();
    src.buffer = buffer;

    const filter = ctx.createBiquadFilter();
    filter.type = filterType;
    filter.frequency.value = filterFreq;
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    const now = ctx.currentTime;
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    src.start(now);
  }

  playClick() {
    this.playTone(620, 880, 0.045, 'triangle', 0.07);
  }

  playBolt() {
    this.playTone(280, 560, 0.09, 'sawtooth', 0.08);
    setTimeout(() => this.playTone(720, 960, 0.05, 'triangle', 0.06), 55);
  }

  playHatch() {
    this.playNoise(0.24, 900, 0.11, 'lowpass');
    this.playTone(160, 72, 0.22, 'sawtooth', 0.11);
  }

  playSnip() {
    this.playNoise(0.05, 3200, 0.12, 'highpass');
    this.playTone(900, 220, 0.06, 'square', 0.07);
  }

  playShock() {
    this.playTone(140, 85, 0.26, 'sawtooth', 0.16);
    this.playTone(215, 110, 0.22, 'square', 0.1);
    this.playNoise(0.18, 2200, 0.11, 'bandpass');
  }

  playPickup() {
    this.playTone(340, 510, 0.06, 'sine', 0.09);
  }

  playSnap() {
    this.playTone(190, 110, 0.09, 'triangle', 0.14);
    setTimeout(() => this.playTone(540, 760, 0.08, 'sine', 0.09), 40);
  }

  playWeldTick() {
    const now = performance.now();
    if (now - this.lastWeldTick < 65) return;
    this.lastWeldTick = now;
    this.playNoise(0.055, 2900 + Math.random() * 1400, 0.065, 'bandpass');
    this.playTone(460 + Math.random() * 180, 320, 0.04, 'sawtooth', 0.028);
  }

  playWeldComplete() {
    this.playTone(587.33, 880, 0.12, 'triangle', 0.1);
  }

  playCoolant() {
    const now = performance.now();
    if (now - this.lastCoolantTick < 85) return;
    this.lastCoolantTick = now;
    this.playNoise(0.09, 3600, 0.055, 'highpass');
  }

  playSuccess() {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((freq, idx) => {
      setTimeout(() => {
        this.playTone(freq, freq, 0.18, 'triangle', 0.11);
      }, idx * 85);
    });
  }
}

export const sound = new SoundEngine();
