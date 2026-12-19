/**
 * gestures.js
 * ---------------------------------------------------------------
 * 手势 → 控制量。输入是 handTracking 给的 21 个归一化关键点，
 * 输出是一组“目标值”，直接喂给 ParticleFlower.setTarget()：
 *
 *   openness  0 = 握拳，1 = 五指完全张开（连续值，不是开关）
 *   spread    粒子扩散量（握拳 → 聚合，张手 → 爆散）
 *   open      花瓣开合（握拳 → 合拢，张手 → 打开）
 *   x / y     掌心位置（镜像后映射到世界坐标）
 *   rotZ      手掌朝向 → 花朵自转角度
 *   scale     双手距离 → 整体大小
 *   label     当前手势名，给 HUD 显示
 *
 * 所有量都过一遍“与帧率无关”的指数平滑（1 - exp(-dt·speed)），
 * 关键点抖动不会直接传到粒子上；ParticleFlower 内部还会再阻尼一次。
 */

import { CONFIG } from './config.js';

const dist = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const damp = (current, target, dt, speed) =>
  current + (target - current) * (1 - Math.exp(-dt * speed));

/**
 * 每根手指的三段骨骼 + 权重。
 * 判定用「指尖到指根的直线距离 / 三段骨骼总长」：
 *   伸直 ≈ 1.0，完全弯曲 ≈ 0.35 —— 与手的大小、离镜头远近无关。
 */
const FINGERS = [
  { chain: [1, 2, 3, 4], weight: 0.6 }, // 拇指
  { chain: [5, 6, 7, 8], weight: 1.0 }, // 食指
  { chain: [9, 10, 11, 12], weight: 1.0 }, // 中指
  { chain: [13, 14, 15, 16], weight: 0.95 }, // 无名指
  { chain: [17, 18, 19, 20], weight: 0.85 }, // 小指
];

/** 掌心参考点：腕 + 四个指根 */
const PALM_POINTS = [0, 5, 9, 13, 17];

export class GestureEngine {
  constructor(cfg = CONFIG.gesture) {
    this.cfg = cfg;

    // 平滑后的内部状态
    this.state = {
      present: false,
      openness: 0,
      spread: 0,
      open: null, // null = 交给粒子花自己的呼吸动画
      x: 0,
      y: 0,
      rotZ: 0,
      scale: 1,
      ok: false, // OK 手势（带滞回）
    };

    this._lastSeen = -1e9;
    this._twoHands = false;

    // 每帧复用的输出对象
    this._out = {
      present: false,
      openness: 0,
      spread: 0,
      open: null,
      x: 0,
      y: 0,
      rotZ: 0,
      scale: 1,
      label: 'NONE',
      ok: false,
      two: false,
    };
  }

  /** 从一只手里提取：掌心、张开度、朝向、OK 手势 */
  handMetrics(hand) {
    const lm = hand.landmarks;

    let px = 0;
    let py = 0;
    for (const i of PALM_POINTS) {
      px += lm[i].x;
      py += lm[i].y;
    }
    px /= PALM_POINTS.length;
    py /= PALM_POINTS.length;

    let extSum = 0;
    let wSum = 0;
    const ext = []; // 每根手指的伸直程度：0 弯曲，1 伸直
    for (const f of FINGERS) {
      const [a, b, c, d] = f.chain;
      const seg = dist(lm[a], lm[b]) + dist(lm[b], lm[c]) + dist(lm[c], lm[d]);
      const span = dist(lm[a], lm[d]);
      const ratio = seg > 1e-6 ? span / seg : 0;
      const e = clamp((ratio - 0.55) / 0.35, 0, 1);
      ext.push(e);
      extSum += e * f.weight;
      wSum += f.weight;
    }
    const openness = wSum > 0 ? extSum / wSum : 0;

    // OK 手势：拇指尖(4) 与食指尖(8) 捏合，且中/无名/小指伸直
    // 用「掌长」（腕 0 → 中指根 9）归一化，和手离镜头远近无关
    const palmSize = dist(lm[0], lm[9]) || 1e-6;
    const pinch = dist(lm[4], lm[8]) / palmSize;
    const othersExtended = (ext[2] + ext[3] + ext[4]) / 3;

    // 镜像：预览窗是镜像的，控制方向也要跟着镜像，否则左右相反
    const mx = 1 - px;
    const my = py;

    // 掌心朝向：腕(0) → 中指根(9)，手指朝上时角度为 0
    const dx = lm[0].x - lm[9].x;
    const dy = lm[9].y - lm[0].y;
    const angle = Math.atan2(dx, -dy);

    return {
      palm: { x: mx, y: my },
      openness,
      angle,
      pinch,
      othersExtended,
      score: hand.score ?? 0,
    };
  }

  /**
   * 每帧调用（渲染帧率），hands 是最近一次识别结果，dt 单位秒。
   */
  update(hands, dt, now = performance.now()) {
    const cfg = this.cfg;
    const s = this.state;

    const valid = (hands || []).filter((h) => h?.landmarks?.length >= 21);
    if (valid.length > 0) this._lastSeen = now;
    this._twoHands = valid.length > 1;

    /* ---------------- 没有手：平滑回中性，再交还鼠标 ---------------- */
    if (!valid.length) {
      const releasing = now - this._lastSeen < (cfg.releaseMs ?? 600);

      s.spread = damp(s.spread, 0, dt, cfg.shapeSmooth);
      s.rotZ = damp(s.rotZ, 0, dt, cfg.rotSmooth);
      s.scale = damp(s.scale, 1, dt, cfg.scaleSmooth);
      s.x = damp(s.x, 0, dt, cfg.posSmooth);
      s.y = damp(s.y, 0, dt, cfg.posSmooth);
      s.openness = damp(s.openness, 0, dt, cfg.shapeSmooth);
      s.ok = false;

      const busy =
        releasing ||
        s.spread > 0.02 ||
        Math.abs(s.scale - 1) > 0.02 ||
        Math.abs(s.rotZ) > 0.02;

      if (busy) {
        if (s.open !== null) s.open = damp(s.open, 0.25, dt, cfg.shapeSmooth);
        s.present = true;
      } else {
        s.open = null; // 完全回位后交还给自动呼吸
        s.present = false;
      }
      return this._output();
    }

    /* --------------------------- 有手 --------------------------- */

    // 双手时按置信度排序：主手决定位置 / 旋转 / 张开度
    const sorted = [...valid].sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
    const main = this.handMetrics(sorted[0]);
    const second = sorted[1] ? this.handMetrics(sorted[1]) : null;

    // ---- 张开度（双手取最大，任一只手张开都会让粒子扩散）----
    const opennessTarget = second ? Math.max(main.openness, second.openness) : main.openness;
    s.openness = damp(s.openness, opennessTarget, dt, cfg.shapeSmooth);

    // ---- 位置：取所有手掌心的平均 ----
    let mx = main.palm.x;
    let my = main.palm.y;
    if (second) {
      mx = (main.palm.x + second.palm.x) / 2;
      my = (main.palm.y + second.palm.y) / 2;
    }
    s.x = damp(s.x, clamp((mx - 0.5) * 2 * cfg.followX, -1.35, 1.35), dt, cfg.posSmooth);
    s.y = damp(s.y, clamp(-(my - 0.5) * 2 * cfg.followY, -1.0, 1.0), dt, cfg.posSmooth);

    // ---- 旋转：手掌倾斜 → 花朵自转 ----
    const rotTarget = clamp(-main.angle * cfg.rotGain, -cfg.maxRotZ, cfg.maxRotZ);
    s.rotZ = damp(s.rotZ, rotTarget, dt, cfg.rotSmooth);

    // ---- 双手距离 → 整体缩放 ----
    let scaleTarget = 1;
    if (second) {
      const d = dist(main.palm, second.palm);
      const [near, far] = cfg.scaleRange;
      const t = clamp((d - near) / (far - near), 0, 1);
      scaleTarget = cfg.scaleNear + t * (cfg.scaleFar - cfg.scaleNear);
    }
    s.scale = damp(s.scale, scaleTarget, dt, cfg.scaleSmooth);

    // ---- 张开度 → 扩散 / 花瓣开合 ----
    const o = s.openness;
    s.spread = damp(s.spread, Math.pow(o, 1.15) * cfg.maxSpread, dt, cfg.shapeSmooth);

    // 握拳 -0.3（合拢），张手 0.85（打开）
    const openTarget = clamp(-0.3 + o * 1.15, -0.3, 0.85);
    s.open = s.open === null ? openTarget : damp(s.open, openTarget, dt, cfg.shapeSmooth);

    /* ---- OK 手势判定（滞回：捏合进入，松开退出，避免抖动）---- */
    const pinchOn = main.pinch < (cfg.okPinchOn ?? 0.34);
    const pinchOff = main.pinch > (cfg.okPinchOff ?? 0.48);
    const fingersUp = main.othersExtended > (cfg.okExtend ?? 0.5);
    s.ok = s.ok ? !pinchOff && main.othersExtended > 0.3 : pinchOn && fingersUp;

    s.present = true;
    return this._output();
  }

  _output() {
    // 复用同一个对象，避免每帧（60fps）产生垃圾
    const s = this.state;
    const o = this._out;
    o.present = s.present;
    o.openness = s.openness;
    o.spread = s.spread;
    o.open = s.open;
    o.x = s.x;
    o.y = s.y;
    o.rotZ = s.rotZ;
    o.scale = s.scale;
    o.ok = s.ok;
    o.two = this._twoHands;
    o.label = this.label();
    return o;
  }

  label() {
    const s = this.state;
    if (!s.present) return 'NONE';
    if (s.ok) return 'OK';
    const o = s.openness;
    const two = this._twoHands;
    if (o < 0.22) return two ? 'FIST x2' : 'FIST';
    if (o > 0.65) return two ? 'OPEN x2' : 'OPEN';
    return two ? 'TWO HANDS' : 'HALF';
  }
}