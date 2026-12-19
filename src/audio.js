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
    if (this.bellCtx) {
      try {
        this.bellCtx.close();
      } catch {
        /* 忽略 */
      }
      this.bellCtx = null;
    }
  }

  /**
   * 铃铛音效（一次性，和背景音乐的开关无关）。
   * 用「基频 + 2.76 倍非谐波泛音」模拟金属铃铛的清脆感，
   * 每个音都是快速衰减包络，几下叮咚就结束，不占 CPU。
   */
  chime(volume = 0.16) {
    if (!this.supported) return false;

    // 音效单独用一个 AudioContext，避免被背景音乐的音量推子影响
    if (!this.bellCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.bellCtx = new Ctx();
    }
    const ctx = this.bellCtx;
    if (ctx.state === 'suspended') ctx.resume();

    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = volume;
    out.connect(ctx.destination);

    // 一个上行的小三度 + 五度，像门铃 / 铃铛串
    const notes = [
      { f: 1568.0, t: 0.0 }, // G6
      { f: 2093.0, t: 0.11 }, // C7
      { f: 2637.0, t: 0.22 }, // E7
    ];

    for (const n of notes) {
      // 基频
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = n.f;
      const g1 = ctx.createGain();
      const t0 = now + n.t;
      g1.gain.setValueAtTime(0.0001, t0);
      g1.gain.exponentialRampToValueAtTime(0.9, t0 + 0.008);
      g1.gain.exponentialRampToValueAtTime(0.0001, t0 + 1.5);
      osc.connect(g1);
      g1.connect(out);
      osc.start(t0);
      osc.stop(t0 + 1.6);

      // 非谐波泛音：铃铛的金属味
      const osc2 = ctx.createOscillator();
      osc2.type = 'sine';
      osc2.frequency.value = n.f * 2.76;
      const g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, t0);
      g2.gain.exponentialRampToValueAtTime(0.35, t0 + 0.006);
      g2.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.75);
      osc2.connect(g2);
      g2.connect(out);
      osc2.start(t0);
      osc2.stop(t0 + 0.9);
    }

    // 收尾：把临时增益节点在播放完后释放
    window.setTimeout(() => {
      try {
        out.disconnect();
      } catch {
        /* 忽略 */
      }
    }, 2600);

    return true;
  }

  /**
   * 爆炸音效：低频下坠的正弦波 + 一段带通噪声，短促但有冲击力。
   * 和铃铛一样独立于背景音乐，纯合成。
   */
  boom(volume = 0.22) {
    if (!this.supported) return false;

    if (!this.bellCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.bellCtx = new Ctx();
    }
    const ctx = this.bellCtx;
    if (ctx.state === 'suspended') ctx.resume();

    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.value = volume;
    out.connect(ctx.destination);

    // 低频冲击：200Hz 快速下坠到 35Hz
    const sub = ctx.createOscillator();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(200, now);
    sub.frequency.exponentialRampToValueAtTime(35, now + 0.55);
    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.0001, now);
    subGain.gain.exponentialRampToValueAtTime(1.0, now + 0.012);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.75);
    sub.connect(subGain);
    subGain.connect(out);
    sub.start(now);
    sub.stop(now + 0.8);

    // 噪声爆裂：短促的“沙”声，带通滤波后迅速衰减
    const dur = 0.5;
    const buffer = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i += 1) {
      const t = i / data.length;
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.4);
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(900, now);
    bp.frequency.exponentialRampToValueAtTime(180, now + dur);
    bp.Q.value = 0.8;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.55;
    noise.connect(bp);
    bp.connect(noiseGain);
    noiseGain.connect(out);
    noise.start(now);

    window.setTimeout(() => {
      try {
        out.disconnect();
      } catch {
        /* 忽略 */
      }
    }, 1600);

    return true;
  }
}