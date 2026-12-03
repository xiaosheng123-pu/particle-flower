/**
 * handTracking.js
 * ---------------------------------------------------------------
 * 摄像头 + MediaPipe HandLandmarker 封装（第三阶段）。
 *
 * 关键设计：
 * 1. 模型与 WASM 全部本地加载（public/models、public/wasm），不依赖 CDN，可离线运行；
 * 2. 识别结果只在内存里流转，摄像头画面不上传任何服务器；
 * 3. 识别循环用 requestVideoFrameCallback 驱动（没有就退回 rAF），
 *    并限制在 ~15fps，避免和 60fps 的粒子渲染抢主线程；
 * 4. 对外只暴露 hands 数组（每只手 21 个归一化关键点），第四阶段的手势模块
 *    直接读它做判断，不关心底层实现。
 *
 * 对外接口：
 *   const tracker = new HandTracker({ video, canvas, onState, onResult, onError });
 *   await tracker.start();   // 加载模型 + 请求摄像头 + 开始识别
 *   tracker.stop();          // 停止识别并释放摄像头
 *   tracker.hands            // [{ landmarks, handedness, score }, ...]
 *   await tracker.dispose(); // 彻底释放（含 landmarker）
 */

import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

const WASM_BASE = `${import.meta.env.BASE_URL}wasm`;
const MODEL_URL = `${import.meta.env.BASE_URL}models/hand_landmarker.task`;

/** MediaPipe 官方手部骨骼连线（21 点） */
export const HAND_CONNECTIONS = [
  [0, 1], [1, 2], [2, 3], [3, 4],           // 拇指
  [0, 5], [5, 6], [6, 7], [7, 8],           // 食指
  [5, 9], [9, 10], [10, 11], [11, 12],      // 中指
  [9, 13], [13, 14], [14, 15], [15, 16],    // 无名指
  [13, 17], [17, 18], [18, 19], [19, 20],   // 小指
  [0, 17],                                   // 掌根
];

/** 指尖索引，绘制时高亮 */
const FINGERTIPS = new Set([4, 8, 12, 16, 20]);

function describeError(err) {
  const name = err?.name || '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return '摄像头权限被拒绝：点击地址栏左侧的相机图标 → 允许，然后重试';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return '没有找到摄像头设备，请确认笔记本摄像头未被禁用';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return '摄像头被其他程序占用（如腾讯会议 / 微信视频），请关闭后重试';
  }
  if (name === 'OverconstrainedError') {
    return '摄像头不支持请求的分辨率';
  }
  return err?.message || '摄像头启动失败';
}

export class HandTracker {
  constructor({ video, canvas, onState, onResult, onError, onNotice } = {}) {
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas ? canvas.getContext('2d') : null;
    this.onState = onState || (() => {});
    this.onResult = onResult || (() => {});
    this.onError = onError || (() => {});
    this.onNotice = onNotice || (() => {});

    this.landmarker = null;
    this.stream = null;
    this.running = false;
    this.starting = false;

    this.hands = [];
    this._lastDetect = 0;
    this._detectInterval = 1000 / 15; // 识别 15fps 足够，把主线程留给粒子
    this._rafId = 0;
    this._rvfcId = 0;
    this._noFrameSince = 0;
    this._warnedNoFrame = false;
    this._lastProbe = 0;
    this._probeCanvas = null;
    this._darkStreak = 0;
    this._warnedDark = false;
    this._state = 'off';
  }

  /* ------------------------------ 模型 ------------------------------ */

  async _ensureLandmarker() {
    if (this.landmarker) return;
    const fileset = await FilesetResolver.forVisionTasks(WASM_BASE);

    const options = {
      runningMode: 'VIDEO',
      numHands: 2,
      minHandDetectionConfidence: 0.5,
      minHandPresenceConfidence: 0.5,
      minTrackingConfidence: 0.5,
    };

    // 优先 GPU 推理；老显卡 / 驱动不支持时自动退回 CPU
    try {
      this.landmarker = await HandLandmarker.createFromOptions(fileset, {
        ...options,
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
      });
    } catch (gpuErr) {
      console.warn('[handTracking] GPU 推理不可用，改用 CPU：', gpuErr);
      this.landmarker = await HandLandmarker.createFromOptions(fileset, {
        ...options,
        baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' },
      });
    }
  }

  /* ------------------------------ 摄像头 ------------------------------ */

  async _openCamera() {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('当前浏览器不支持摄像头（需要 https 或 localhost 环境）');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 30 },
      },
    });

    this.video.srcObject = this.stream;
    this.video.muted = true;
    this.video.setAttribute('playsinline', '');

    // 不阻塞等待 loadedmetadata：识别循环里用 readyState / videoWidth 判断是否可识别，
    // 避免某些浏览器（或无头环境）事件早于监听器注册导致永久挂起
    try {
      await this.video.play();
    } catch (err) {
      console.warn('[handTracking] video.play() 未成功，继续尝试识别：', err);
    }
  }

  /* ------------------------------ 启停 ------------------------------ */

  async start() {
    if (this.running || this.starting) return;
    this.starting = true;

    try {
      this._setState('loading', '加载识别模型…');
      await this._ensureLandmarker();

      this._setState('loading', '请求摄像头权限…');
      await this._openCamera();

      this.running = true;
      this._lastDetect = 0;
      this._noFrameSince = 0;
      this._warnedNoFrame = false;
      this._darkStreak = 0;
      this._warnedDark = false;
      this._setState('on');
      this._schedule();
    } catch (err) {
      console.error('[handTracking] 启动失败：', err);
      this._release();
      this._setState('error', describeError(err));
      this.onError?.(err);
    } finally {
      this.starting = false;
    }
  }

  stop() {
    if (!this.running && !this.stream) return;
    this.running = false;
    this._release();
    this.hands = [];
    this.onResult([]);
    this._clearCanvas();
    this._setState('off');
  }

  async dispose() {
    this.stop();
    if (this.landmarker) {
      try {
        await this.landmarker.close();
      } catch {
        /* 忽略关闭异常 */
      }
      this.landmarker = null;
    }
  }

  _release() {
    this.running = false;

    if (this._rafId) {
      cancelAnimationFrame(this._rafId);
      this._rafId = 0;
    }

    if (this.stream) {
      this.stream.getTracks().forEach((track) => track.stop());
      this.stream = null;
    }
    if (this.video) this.video.srcObject = null;
  }

  /* ------------------------------ 识别循环 ------------------------------ */

  _schedule() {
    if (!this.running) return;
    // 固定用 rAF 驱动：不依赖视频元素的“新帧回调”。
    // requestVideoFrameCallback 在元素被遮挡 / 尺寸极小时可能永不触发，
    // 会导致预览和识别一起停住（黑屏且 HANDS 恒为 0）。
    this._rafId = requestAnimationFrame(() => this._frame());
  }

  _frame() {
    if (!this.running) return;

    try {
      const now = performance.now();
      const hasFrame = this.video.readyState >= 2 && this.video.videoWidth > 0;

      if (hasFrame) {
        this._noFrameSince = 0;
        this._probeBrightness(now);
        if (now - this._lastDetect >= this._detectInterval) {
          this._lastDetect = now;
          this._detect(now); // 骨架在 _detect 里随检测结果一起重绘
        }
      } else if (!this._noFrameSince) {
        this._noFrameSince = now;
      } else if (now - this._noFrameSince > 2500 && !this._warnedNoFrame) {
        this._warnedNoFrame = true;
        this.onNotice(
          '摄像头已连接，但收不到画面：可能被其他程序独占，或系统隐私设置未允许 Chrome 使用相机'
        );
      }
    } catch (err) {
      console.warn('[handTracking] 识别帧异常：', err);
    }

    this._schedule();
  }

  /** 运行时按设备性能调整识别帧率（降级用） */
  setDetectFps(fps) {
    const value = Math.max(4, Math.min(30, fps || 15));
    this._detectInterval = 1000 / value;
  }

  /**
   * 画面亮度探针：每隔约 1.5 秒采样一次。
   * 摄像头被物理拨片遮挡或隐私开关关闭时，浏览器拿到的是一张全黑图：
   * 这种情况“有帧但没有人手”，必须明确告诉用户原因。
   */
  _probeBrightness(now) {
    if (now - this._lastProbe < 1500 || !this.video.videoWidth) return;
    this._lastProbe = now;

    try {
      if (!this._probeCanvas) {
        this._probeCanvas = document.createElement('canvas');
        this._probeCanvas.width = 48;
        this._probeCanvas.height = 36;
      }
      const pctx = this._probeCanvas.getContext('2d', { willReadFrequently: true });
      pctx.drawImage(this.video, 0, 0, 48, 36);
      const data = pctx.getImageData(0, 0, 48, 36).data;

      let sum = 0;
      for (let i = 0; i < data.length; i += 4) {
        sum += (data[i] + data[i + 1] + data[i + 2]) / 3;
      }
      const avg = sum / (data.length / 4);

      // 连续 3 次（约 4.5 秒）都接近全黑才提示，避免启动时曝光未收敛误报
      this._darkStreak = avg < 22 ? this._darkStreak + 1 : 0;
      if (this._darkStreak >= 3 && !this._warnedDark) {
        this._warnedDark = true;
        this.onNotice(
          '摄像头画面几乎全黑：请打开摄像头的物理遮挡拨片，或关闭 Lenovo Vantage / Fn+F9 的摄像头隐私开关'
        );
      }
    } catch {
      /* 采样失败不影响识别 */
    }
  }

  _detect(timestamp) {
    let result;
    try {
      result = this.landmarker.detectForVideo(this.video, timestamp);
    } catch (err) {
      console.warn('[handTracking] detectForVideo 失败：', err);
      return;
    }

    const marks = result?.landmarks ?? [];
    this.hands = marks.map((landmarks, i) => {
      const cat = result.handedness?.[i]?.[0];
      return {
        landmarks,
        handedness: cat?.categoryName ?? 'Unknown',
        score: cat?.score ?? 0,
      };
    });

    this.onResult(this.hands);

    // 骨架跟随检测结果重绘（15fps 级别），不必按 60fps 画 canvas
    this._drawOverlay();
  }

  /* ------------------------------ 预览绘制 ------------------------------ */

  _clearCanvas() {
    if (!this.ctx) return;
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
  }

  /**
   * 只在 canvas 上画骨架；摄像头画面由 <video> 元素自己显示（CSS 镜像）。
   * 这样 video 是真正参与渲染的可见图层，浏览器才会稳定地解码帧。
   */
  _drawOverlay() {
    const { ctx, canvas, video } = this;
    if (!ctx) return;

    const cw = canvas.width;
    const ch = canvas.height;

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, cw, ch);

    if (!this.hands.length || !video.videoWidth) return;

    // 与 CSS 的 object-fit: cover 保持同一套映射，骨架才能贴合画面
    const scale = Math.max(cw / video.videoWidth, ch / video.videoHeight);
    const dw = video.videoWidth * scale;
    const dh = video.videoHeight * scale;
    const dx = (cw - dw) / 2;
    const dy = (ch - dh) / 2;

    // 视频层是镜像的（scaleX(-1)），关键点也要左右翻转。
    // 直接算标量，避免每个关节都创建临时数组（21 点 × 2 手 × 15fps）
    const ox = cw - dx;
    const oy = dy;

    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255, 122, 184, 0.9)';
    ctx.shadowColor = 'rgba(255, 122, 184, 0.75)';
    ctx.shadowBlur = 6;

    for (const hand of this.hands) {
      const pts = hand.landmarks;
      ctx.beginPath();
      for (let k = 0; k < HAND_CONNECTIONS.length; k += 1) {
        const pair = HAND_CONNECTIONS[k];
        const pa = pts[pair[0]];
        const pb = pts[pair[1]];
        ctx.moveTo(ox - pa.x * dw, oy + pa.y * dh);
        ctx.lineTo(ox - pb.x * dw, oy + pb.y * dh);
      }
      ctx.stroke();

      // 关节点
      ctx.shadowBlur = 0;
      for (let i = 0; i < pts.length; i += 1) {
        const p = pts[i];
        const isTip = FINGERTIPS.has(i);
        ctx.beginPath();
        ctx.arc(ox - p.x * dw, oy + p.y * dh, isTip ? 3.2 : 2, 0, Math.PI * 2);
        ctx.fillStyle = isTip ? '#ffffff' : 'rgba(255, 226, 240, 0.85)';
        ctx.fill();
      }
    }
    ctx.shadowBlur = 0;
  }

  /* ------------------------------ 状态回调 ------------------------------ */

  _setState(state, detail = '') {
    this._state = state;
    this.onState(state, detail);
  }

  get state() {
    return this._state;
  }
}