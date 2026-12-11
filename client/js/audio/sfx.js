export class Sfx {
  constructor(settings) {
    this.settings = settings;
    this.ctx = null;
    this.master = null;
  }

  setSettings(settings) {
    this.settings = settings;
    if (this.master) this.master.gain.value = settings.sound ? settings.volume : 0;
  }

  unlock() {
    if (!this.settings.sound) return;
    if (!this.ctx) {
      const AudioCtor = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtor) return;
      this.ctx = new AudioCtor();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.settings.volume;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  enabled() {
    return Boolean(this.settings.sound && this.ctx && this.master);
  }

  tone({ frequency = 440, duration = 0.12, type = 'sine', gain = 0.2, endFrequency = null, delay = 0 }) {
    if (!this.enabled()) return;
    const now = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(frequency, now);
    if (endFrequency) osc.frequency.exponentialRampToValueAtTime(Math.max(20, endFrequency), now + duration);
    env.gain.setValueAtTime(0.0001, now);
    env.gain.exponentialRampToValueAtTime(gain, now + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(env);
    env.connect(this.master);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  click(strong = false) {
    if (!this.enabled()) return;
    const duration = strong ? 0.06 : 0.045;
    const buffer = this.ctx.createBuffer(1, Math.floor(this.ctx.sampleRate * duration), this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      const decay = 1 - i / data.length;
      data[i] = (Math.random() * 2 - 1) * decay * 0.5;
    }
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = strong ? 1400 : 2100;
    filter.Q.value = 0.8;
    const gain = this.ctx.createGain();
    gain.gain.value = strong ? 0.32 : 0.22;
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start();
    this.tone({ frequency: strong ? 150 : 210, duration: 0.07, type: 'sine', gain: 0.1 });
  }

  place(color) {
    this.click(color === 'black');
  }

  notify() {
    this.tone({ frequency: 660, duration: 0.09, type: 'sine', gain: 0.12 });
    this.tone({ frequency: 880, duration: 0.12, type: 'sine', gain: 0.1, delay: 0.08 });
  }

  win() {
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, index) => {
      this.tone({ frequency: freq, duration: 0.28, type: 'triangle', gain: 0.14, delay: index * 0.09 });
    });
  }

  lose() {
    [392, 329.63, 261.63].forEach((freq, index) => {
      this.tone({ frequency: freq, duration: 0.32, type: 'sawtooth', gain: 0.07, delay: index * 0.11 });
    });
  }

  forbidden() {
    this.tone({ frequency: 180, duration: 0.22, type: 'square', gain: 0.08 });
    this.tone({ frequency: 130, duration: 0.3, type: 'sawtooth', gain: 0.06, delay: 0.05 });
  }

  message() {
    this.tone({ frequency: 520, duration: 0.06, type: 'sine', gain: 0.07 });
  }
}
