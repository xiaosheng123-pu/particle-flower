/**
 * audio.js
 * ---------------------------------------------------------------
 * 背景氛围音：不加载任何音频文件，用 Web Audio 实时合成一段低频氛围垫（pad）。
 * 默认关闭，必须由用户点击（浏览器要求手势后才能出声），关闭时淡出到静音。
 *
 * 音色：A2 / E3 / A3 / C#4 四个声部，低通滤波 + 极慢 LFO，
 * 像展览现场的环境音，不会盖过交互。
 */

const FADING_IN = 2.4; // 淡入秒数
const FADING_OUT = 1.0; // 淡出秒数
const LEVEL = 0.14; // 总音量（已经很轻）

export class AmbientPad {
  constructor() {
    this.ctx = null;
    this.master = null;
    this.enabled = false;
  }

  get supported() {
    return typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
  }

  _create() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    const ctx = new Ctx();
    const master = ctx.createGain();
    master.gain.value = 0;
    master.connect(ctx.destination);

    // 低通滤波：削掉高频，留下温暖的垫音
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 820;
    filter.Q.value = 0.7;
    filter.connect(master);

    // 极慢 LFO 让滤波器缓慢开合（呼吸感）
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.055;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 240;
    lfo.connect(lfoGain);
    lfoGain.connect(filter.frequency);
    lfo.start();

    // 四个声部
    const voices = [
      { freq: 110.0, type: 'triangle', gain: 0.34, trem: 0.031 },
      { freq: 164.81, type: 'sine', gain: 0.2, trem: 0.047 },
      { freq: 220.0, type: 'sine', gain: 0.16, trem: 0.038 },
      { freq: 277.18, type: 'sine', gain: 0.1, trem: 0.052 },
    ];

    for (const v of voices) {
      const osc = ctx.createOscillator();
      osc.type = v.type;
      osc.frequency.value = v.freq;
      osc.detune.value = (Math.random() - 0.5) * 8; // 轻微失谐，声音更厚

      const g = ctx.createGain();
      g.gain.value = v.gain;

      // 每个声部自己的慢速起伏
      const trem = ctx.createOscillator();
      trem.frequency.value = v.trem;
      const tremGain = ctx.createGain();
      tremGain.gain.value = v.gain * 0.45;
      trem.connect(tremGain);
      tremGain.connect(g.gain);
      trem.start();

      osc.connect(g);
      g.connect(filter);
      osc.start();
    }

    this.ctx = ctx;
    this.master = master;
  }

  /** 切换开关，返回切换后的状态 */
  async toggle() {
    if (!this.supported) return false;
    if (!this.ctx) this._create();

    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        return this.enabled;
      }
    }

    const now = this.ctx.currentTime;
    this.enabled = !this.enabled;

    this.master.gain.cancelScheduledValues(now);
    this.master.gain.setValueAtTime(this.master.gain.value, now);
    this.master.gain.linearRampToValueAtTime(
      this.enabled ? LEVEL : 0.0001,
      now + (this.enabled ? FADING_IN : FADING_OUT)
    );

    return this.enabled;
  }

  dispose() {
    if (this.ctx) {
      try {
        this.ctx.close();
      } catch {
        /* 忽略 */
      }
      this.ctx = null;
      this.master = null;
      this.enabled = false;
    }
  }
}