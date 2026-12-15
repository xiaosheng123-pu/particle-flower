/**
 * config.js
 * ---------------------------------------------------------------
 * 全局配置中心：粒子数量、相机、渲染、花形参数、配色方案。
 * 第一阶段只用到 flower / palette / camera / render 这几组，
 * 后面阶段（手势、形态、性能降级）会复用同一份配置，避免到处写魔法数字。
 */

/** 三档粒子数量（第六阶段 UI 使用，第一阶段默认 30000） */
export const PARTICLE_COUNTS = [10000, 30000, 50000];

/**
 * 配色方案。
 * gradient 为“按粒子到花心的距离”取色的渐变：
 *   0.0 = 花心（白/金） → 1.0 = 花瓣最外缘（紫）
 * dust 为背景漂浮尘埃色。
 */
export const PALETTES = {
  rose: {
    label: '玫瑰粉紫',
    gradient: [
      [0.0, '#fffefb'],
      [0.1, '#ffedc4'],
      [0.22, '#ffb8d6'],
      [0.45, '#ff74b4'],
      [0.68, '#fb52aa'],
      [0.86, '#b95cff'],
      [1.0, '#7c4bff'],
    ],
    dust: '#6b4bd6',
  },
  aurora: {
    label: '极光青紫',
    gradient: [
      [0.0, '#f4ffff'],
      [0.12, '#b6fff2'],
      [0.3, '#64e2ff'],
      [0.55, '#7c8cff'],
      [0.8, '#b06bff'],
      [1.0, '#ff6fd8'],
    ],
    dust: '#3f6bd6',
  },
  gold: {
    label: '鎏金',
    gradient: [
      [0.0, '#fffdf0'],
      [0.12, '#ffe893'],
      [0.32, '#ffc44d'],
      [0.58, '#ff9a3d'],
      [0.8, '#ff6f61'],
      [1.0, '#a53bff'],
    ],
    dust: '#8a5a1f',
  },
  ice: {
    label: '冰晶',
    gradient: [
      [0.0, '#ffffff'],
      [0.14, '#dff2ff'],
      [0.34, '#9fd6ff'],
      [0.6, '#6aa8ff'],
      [0.82, '#8f7dff'],
      [1.0, '#d78bff'],
    ],
    dust: '#4a6fa8',
  },
};

export const CONFIG = {
  /** 默认粒子数（目标：拯救者 Y7000P 独立显卡 60fps） */
  particleCount: 30000,
  particleCounts: PARTICLE_COUNTS,

  /** 默认配色 */
  palette: 'rose',

  camera: {
    fov: 50,
    near: 0.1,
    far: 200,
    position: [0, 0.35, 6.6],
    lookAt: [0, 0, 0],
  },

  render: {
    /** 高分屏最多按 2 倍像素比渲染，再高对画质提升极小但很吃 GPU */
    maxPixelRatio: 2,
    clearColor: 0x000000,
    /** 单帧最大步长，防止切标签页回来时“瞬移” */
    maxDelta: 0.05,
    /** 自适应像素比的下限（第七阶段降级用，当前先固定） */
    minPixelRatio: 0.75,
  },

  /**
   * 花形几何参数（单位：世界坐标，花冠半径约 2.1）
   * 三圈花瓣：外圈大而平铺、中圈错位、内圈小而立起，
   * 每片花瓣都是参数化曲面，边缘粒子更密 → 轮廓清晰、有层次。
   */
  flower: {
    rings: [
      // 外圈：6 片，平铺、微翘
      { petals: 6, share: 0.44, angle: 0.0, radius: 0.34, length: 1.85, halfWidth: 0.6, tilt: 0.22, curve: 0.42, z: -0.3 },
      // 中圈：6 片，旋转 30°，更直立
      { petals: 6, share: 0.34, angle: 0.52, radius: 0.26, length: 1.35, halfWidth: 0.46, tilt: 0.3, curve: 0.5, z: -0.02 },
      // 内圈：5 片，小而收拢
      { petals: 5, share: 0.22, angle: 1.02, radius: 0.16, length: 0.85, halfWidth: 0.3, tilt: 0.38, curve: 0.55, z: 0.14 },
    ],
    radiusNorm: 1.95, // 颜色归一化半径（越接近 1 越偏紫）
    rimRatio: 0.09,   // 轮廓边缘粒子占比（让花瓣有清晰亮边）
    coreRatio: 0.08,  // 花心粒子占比
    coreRadius: 0.3,  // 花心半径
    dustRatio: 0.05,  // 背景漂浮尘埃占比
    dustNear: 2.7,
    dustFar: 5.2,
    spin: 0.13,       // 自转角速度（弧度/秒）
    breathe: 0.014,   // 呼吸缩放幅度
  },

  /** 点精灵基础尺寸（像素级的缩放系数） */
  pointSize: 36,

  /** 形态切换（第五阶段） */
  morph: {
    duration: 1.25, // 两种形态之间的过渡时长（秒）
  },

  /**
   * 鼠标 / 触控交互参数（第二阶段的输入层，第四阶段手势复用同一套目标值）
   * damping 越小越“飘”，越大越跟手；指数阻尼与帧率无关。
   */
  interaction: {
    damping: 5.5,         // 目标值趋近速度（每秒）
    followX: 0.62,        // 指针左右移动 → 花横向偏移（世界单位）
    followY: 0.42,        // 指针上下移动 → 花纵向偏移
    dragRotate: 0.0055,   // 拖拽 1px 对应的旋转弧度
    maxRotX: 0.85,        // 上下旋转限幅
    wheelSpread: 0.00055, // 滚轮 1 单位 → 扩散量
    maxSpread: 1.05,      // 扩散上限
    idleOpenBase: 0.3,    // 花瓣自动开合基准
    idleOpenAmp: 0.16,    // 自动开合幅度
    idleOpenSpeed: 0.36,  // 自动开合速度
  },

  /**
   * 手势参数（第四阶段）
   * shapeSmooth / posSmooth / rotSmooth / scaleSmooth 都是“每秒趋近速度”，
   * 与帧率无关：值越大越跟手，越小越稳。
   */
  gesture: {
    shapeSmooth: 8.5,   // 张开度 / 扩散 / 开合
    posSmooth: 12,      // 掌心位置
    rotSmooth: 6.5,     // 手掌旋转
    scaleSmooth: 5.5,   // 双手缩放
    followX: 1.45,      // 掌心横向 0~1 → 世界坐标偏移
    followY: 0.95,      // 掌心纵向
    rotGain: 1.15,      // 手掌倾角 → 旋转角度的倍率
    maxRotZ: 1.25,      // 旋转限幅（弧度）
    maxSpread: 1.05,    // 张手时的扩散上限
    scaleNear: 0.55,    // 双手最近时的大小
    scaleFar: 1.55,     // 双手最远时的大小
    scaleRange: [0.12, 0.55], // 双掌归一化距离映射区间
    releaseMs: 600,     // 手离开后继续接管的时长（毫秒）

    // OK 手势（拇指与食指捏合、其余三指伸直）判定阈值，带滞回
    okPinchOn: 0.34,    // 捏合比例小于它 → 进入 OK
    okPinchOff: 0.48,   // 大于它 → 退出 OK
    okExtend: 0.5,      // 中/无名/小指平均伸直度大于它才算 OK
  },

  /**
   * 照片彩蛋：比出 OK 手势随机弹一张 public/photos/ 里的图片。
   * 默认关闭，工具栏「照片」按钮控制；关闭时对粒子流程零影响。
   */
  photos: {
    holdMs: 9000,       // 自动消失时间（0 = 一直显示，手动关闭）
    cooldownMs: 1500,   // 两次弹出之间的最短间隔
    bubbles: 7,         // 相框周围漂浮的照片小气泡数量
  },
};

/** 按 key 取配色，取不到回退到默认 */
export function getPalette(key) {
  return PALETTES[key] || PALETTES[CONFIG.palette];
}