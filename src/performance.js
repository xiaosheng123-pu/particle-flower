/**
 * performance.js
 * ---------------------------------------------------------------
 * 设备性能分级 + 运行时自适应降级。
 *
 * 1. detectTier()：开机时用 GPU 型号、CPU 核心数、内存、是否移动端给设备打分，
 *    得到 high / mid / low 三档，决定初始像素比、粒子数上限、识别帧率；
 * 2. PerfGuard：运行中每 1.5 秒统计一次平均帧率，
 *    连续两个窗口低于 45fps → 降一档（先降分辨率，再降粒子数）；
 *    降档后若持续 57fps 以上，允许回升一次（只回升一次，避免来回抖）。
 *
 * 这两个东西都不碰渲染细节，只通过回调告诉 main.js “该降/该升了”。
 */

const PRESETS = {
  high: {
    label: '高',
    maxPixelRatio: 2,
    particleLimit: 50000,
    particleCount: 30000,
    pointScale: 1,
    detectFps: 15,
  },
  mid: {
    label: '中',
    maxPixelRatio: 1.5,
    particleLimit: 30000,
    particleCount: 30000,
    pointScale: 1,
    detectFps: 12,
  },
  low: {
    label: '低',
    maxPixelRatio: 1,
    particleLimit: 10000,
    particleCount: 10000,
    pointScale: 0.85,
    detectFps: 8,
  },
};

/** 读一次 GPU 型号（用完即弃的 canvas） */
function readGpuName() {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return 'unknown';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return String(name || 'unknown');
  } catch {
    return 'unknown';
  }
}

export function detectTier() {
  const gpu = readGpuName();
  const cores = navigator.hardwareConcurrency || 4;
  const memory = navigator.deviceMemory || 4; // GB，仅 Chromium 提供
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);

  let score = 0;
  if (cores >= 12) score += 3;
  else if (cores >= 8) score += 2;
  else if (cores >= 4) score += 1;

  if (memory >= 16) score += 2;
  else if (memory >= 8) score += 1;

  if (/RTX|GTX|Radeon RX|Radeon Pro|Arc |Apple M|Quadro/i.test(gpu)) score += 3;
  else if (/Iris|UHD|Vega|Radeon Graphics|Intel/i.test(gpu)) score += 1;

  if (mobile) score -= 2;
  // 软件渲染（无头 / 关掉硬件加速）直接判低
  if (/SwiftShader|Software|llvmpipe/i.test(gpu)) score = 0;

  const tier = score >= 6 ? 'high' : score >= 3 ? 'mid' : 'low';
  return { tier, gpu, cores, memory, mobile, preset: PRESETS[tier] };
}

export { PRESETS };

/**
 * 帧率看门狗。
 * onStep(step) 会在 0/1/2 之间变化时触发：
 *   0 = 完整画质，1 = 降一档，2 = 最低画质
 */
export class PerfGuard {
  constructor({ onStep, lowFps = 45, highFps = 57, windowSec = 1.5, warmupSec = 2.5 } = {}) {
    this.onStep = onStep || (() => {});
    this.lowFps = lowFps;
    this.highFps = highFps;
    this.windowSec = windowSec;
    this.warmupSec = warmupSec;

    this.step = 0;
    this.fps = 60;

    this._warm = 0;
    this._acc = 0;
    this._frames = 0;
    this._lowStreak = 0;
    this._highStreak = 0;
    this._upgraded = false;
  }

  /** 每帧调用，dt 单位秒 */
  frame(dt) {
    // 切后台回来时的超大 dt 直接丢掉，别污染统计
    if (!(dt > 0) || dt > 0.5) return;

    if (this._warm < this.warmupSec) {
      this._warm += dt;
      return;
    }

    this._acc += dt;
    this._frames += 1;
    if (this._acc < this.windowSec) return;

    const fps = this._frames / this._acc;
    this.fps = fps;
    this._acc = 0;
    this._frames = 0;

    if (fps < this.lowFps) {
      this._lowStreak += 1;
      this._highStreak = 0;
    } else if (fps > this.highFps) {
      this._highStreak += 1;
      this._lowStreak = 0;
    } else {
      this._lowStreak = 0;
      this._highStreak = 0;
    }

    if (this._lowStreak >= 2 && this.step < 2) {
      this.step += 1;
      this._lowStreak = 0;
      this.onStep(this.step, fps);
      return;
    }

    // 只允许回升一次，防止在阈值附近来回切换
    if (this._highStreak >= 8 && this.step > 0 && !this._upgraded) {
      this.step -= 1;
      this._upgraded = true;
      this._highStreak = 0;
      this.onStep(this.step, fps);
    }
  }
}