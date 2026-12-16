/**
 * particles.js
 * ---------------------------------------------------------------
 * 3D 粒子花：把「花瓣 / 花心 / 背景尘埃」三种粒子一次性写进一个
 * BufferGeometry，用 Points + 自定义 ShaderMaterial 在 GPU 上完成
 * 漂浮、闪烁、透视衰减 —— 30k 粒子只有 1 次 draw call。
 *
 * 每个粒子带三组位置：
 *   position  当前姿态（第一阶段的花冠）
 *   aOpen     花瓣完全展开时的位置（uOpen 插值，可正可负 = 开 / 合）
 *   aSpread   扩散方向 × 距离（uSpread 线性叠加，带涡旋）
 * 三组都在构建时算好并上传 GPU，动画只改 uniform，CPU 每帧不做粒子运算。
 *
 * 对外接口：
 *   new ParticleFlower(scene, { count, palette })
 *   .setTarget({ spread, open, x, y, rotX, rotY })   // 写目标值（鼠标 / 手势）
 *   .update(dt, elapsed)                            // 阻尼趋近目标 + GPU 动画
 *   .setCount(n) / .setPalette(key) / .setPixelRatio(r) / .dispose()
 */

import * as THREE from 'three';
import { CONFIG, getPalette } from './config.js';
import { buildShapeArray } from './shapes.js';

const TAU = Math.PI * 2;
const WHITE = new THREE.Color(1, 1, 1);

/**
 * 圣诞树专用配色：松针墨绿 + 暖金彩灯 + 星星高光 + 地面反光。
 * 其它形态用调色板，切到圣诞树时由 _applyShapeColors() 临时接管顶点颜色。
 */
const TREE_SHADES = {
  needle: new THREE.Color('#1b6b41'),
  light: new THREE.Color('#ffcf7c'),
  star: new THREE.Color('#fff2c6'),
  ground: new THREE.Color('#8a5c22'),
  trunk: new THREE.Color('#5a3a24'),
};

/* ============================ 着色器 ============================ */

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uScale;
  uniform float uOpen;
  uniform float uSpread;
  uniform float uMix;
  uniform float uOpenWeight;

  attribute vec3  aColor;
  attribute vec3  aOpen;
  attribute vec3  aSpread;
  attribute vec3  aShapeA;
  attribute vec3  aShapeB;
  attribute float aSize;
  attribute float aSeed;
  attribute float aPhase;
  attribute float aTwinkle; // 1 = 彩灯/星星，参与更快的专属闪烁

  varying vec3  vColor;
  varying float vAlpha;
  varying float vFade;

  void main() {
    // ---- 形态：两个形态缓冲区交叉插值（切换时从“当前可见位置”出发）----
    vec3 pos = mix(aShapeA, aShapeB, uMix);

    // ---- 花瓣开合：只对“花朵”形态生效 ----
    pos = mix(pos, aOpen, clamp(uOpen, -0.45, 1.2) * uOpenWeight);

    // ---- 扩散：沿预计算的涡旋方向飞出 ----
    pos += aSpread * uSpread;

    // ---- 自然漂浮：每个粒子有自己的方向与相位 ----
    vec3 driftDir = vec3(
      sin(aSeed * 41.73),
      cos(aSeed * 63.17),
      sin(aSeed * 87.31)
    );
    float t = uTime * 0.55 + aPhase;
    float driftAmp = 1.0 + uSpread * 0.9;
    pos += driftDir * (sin(t) * 0.05 + sin(t * 2.17 + 1.3) * 0.016) * driftAmp;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    // ---- 闪烁 ----
    float twinkle = 0.70 + 0.30 * sin(uTime * 2.1 + aPhase * 3.7 + aSeed * 24.0);

    // 彩灯 / 星星：呼吸更快更深，像灯泡在忽明忽暗
    float pulse = 0.52 + 0.48 * sin(uTime * 2.6 + aPhase * 6.2831 + aSeed * 11.0);
    twinkle = mix(twinkle, pulse, aTwinkle);

    // ---- 点尺寸：带透视衰减（彩灯会随呼吸一起放大缩小）----
    float sizePulse = 1.0 + aTwinkle * 0.45 * (pulse - 0.5);
    float pSize =
      uSize * aSize * uScale * sizePulse * uPixelRatio / max(-mvPosition.z, 0.001);
    gl_PointSize = clamp(pSize, 0.8 * uPixelRatio, 40.0 * uPixelRatio);

    vColor = aColor;
    // 扩散时略微降低单颗亮度，让画面被“摊开”而不是整片过曝
    vAlpha = twinkle * mix(1.0, 0.8, clamp(uSpread, 0.0, 1.0));
    vFade  = smoothstep(0.6, 2.4, -mvPosition.z);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying vec3  vColor;
  varying float vAlpha;
  varying float vFade;

  void main() {
    // 圆形软边光点，避免方块感
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float soft = 1.0 - d * 2.0;
    float core = pow(soft, 4.0);        // 亮核
    float halo = pow(soft, 1.6) * 0.5;  // 外发光

    vec3 color = vColor * (0.45 + core * 1.6);
    float alpha = (core + halo) * vAlpha * mix(1.0, 0.6, vFade);

    gl_FragColor = vec4(color, alpha);
    #include <colorspace_fragment>
  }
`;

/* ========================= 颜色工具 ========================= */

function toStops(gradient) {
  return gradient.map(([t, hex]) => ({ t, color: new THREE.Color(hex) }));
}

/** 在渐变条上取色（结果写入 out，避免 30k 次对象分配） */
function sampleGradient(stops, t, out) {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
  for (let i = 1; i < stops.length; i += 1) {
    const b = stops[i];
    if (x <= b.t) {
      const a = stops[i - 1];
      const span = Math.max(b.t - a.t, 1e-6);
      return out.lerpColors(a.color, b.color, (x - a.t) / span);
    }
  }
  return out.copy(stops[stops.length - 1].color);
}

/**
 * 计算扩散向量：径向飞散 + 一点切向涡旋 + 随机扰动。
 * 这样扩散不是简单的“等比放大”，而是有旋涡感和空间纵深。
 */
function writeSpread(x, y, z, scale, arr, i) {
  const len = Math.hypot(x, y, z) || 1e-4;
  const nx = x / len;
  const ny = y / len;
  const nz = z / len;

  // 切向（绕 Z 轴旋转 90°）→ 扩散时轻微打旋
  const swirl = (0.25 + Math.random() * 0.3) * scale;

  arr[i * 3] = nx * scale + -ny * swirl + (Math.random() - 0.5) * 0.45;
  arr[i * 3 + 1] = ny * scale + nx * swirl + (Math.random() - 0.5) * 0.45;
  arr[i * 3 + 2] = nz * scale * 1.15 + (Math.random() - 0.5) * 0.5;
}

/* ====================== 粒子几何数据生成 ====================== */

/**
 * 生成全部粒子的位置 / 展开位置 / 扩散向量 / 颜色 / 尺寸 / 随机种子。
 * 只在「创建」或「改数量 / 改配色」时执行一次，不在渲染循环里。
 */
function buildParticleData(count, palette, f) {
  const stops = toStops(palette.gradient);
  const dustColor = new THREE.Color(palette.dust);

  const nCore = Math.max(1, Math.round(count * f.coreRatio));
  const nDust = Math.max(1, Math.round(count * f.dustRatio));
  const nPetal = Math.max(1, count - nCore - nDust);

  const positions = new Float32Array(count * 3);
  const openPos = new Float32Array(count * 3);
  const spreads = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const seeds = new Float32Array(count);
  const phases = new Float32Array(count);

  const color = new THREE.Color();
  let i = 0;

  /* ---------- 1. 花瓣：三圈参数化花瓣曲面 ---------- */
  const ringCounts = [];
  let assigned = 0;
  for (let ri = 0; ri < f.rings.length; ri += 1) {
    const isLast = ri === f.rings.length - 1;
    const n = isLast ? nPetal - assigned : Math.round(nPetal * f.rings[ri].share);
    ringCounts.push(n);
    assigned += n;
  }

  for (let ri = 0; ri < f.rings.length; ri += 1) {
    const ring = f.rings[ri];
    const n = ringCounts[ri];

    for (let k = 0; k < n; k += 1, i += 1) {
      // 花瓣序号 + 微小角度抖动，避免花瓣像齿轮一样整齐排列
      const petalIndex = Math.floor(Math.random() * ring.petals);
      const angle =
        ring.angle + (petalIndex / ring.petals) * TAU + (Math.random() - 0.5) * 0.05;

      // v：沿花瓣长度 0=根部 → 1=瓣尖；s：横向 -1 ~ 1
      const isRim = Math.random() < f.rimRatio;
      const v = isRim ? 0.25 + Math.random() * 0.75 : Math.pow(Math.random(), 0.82);
      const s = isRim
        ? (Math.random() < 0.5 ? -1 : 1) * (0.88 + Math.random() * 0.12)
        : Math.random() * 2 - 1;

      // 瓣形：中段最宽，根部与瓣尖圆润收拢
      const shape = Math.pow(Math.sin(Math.PI * Math.min(v, 0.999)), 0.45);
      const along = v * ring.length;
      const phi = ring.tilt + ring.curve * v * v; // 越靠瓣尖越向镜头卷起

      const R = ring.radius + along * Math.cos(phi);
      const lateral = s * ring.halfWidth * shape;
      const cup = s * s * 0.18 * (0.3 + 0.7 * v); // 横向杯状弯曲，花瓣有立体感

      const ca = Math.cos(angle);
      const sa = Math.sin(angle);

      const jx = (Math.random() - 0.5) * 0.025;
      const jy = (Math.random() - 0.5) * 0.025;
      const jz = (Math.random() - 0.5) * 0.035;

      const px = ca * R - sa * lateral + jx;
      const py = sa * R + ca * lateral + jy;
      const pz = ring.z + along * Math.sin(phi) * 0.85 + cup + jz;

      positions[i * 3] = px;
      positions[i * 3 + 1] = py;
      positions[i * 3 + 2] = pz;

      // 展开姿态：花瓣放平、外扩、杯状加深 → 花“打开”
      const phiOpen = Math.max(0.02, ring.tilt * 0.55 + ring.curve * v * v * 0.45);
      const alongOpen = along * 1.06;
      const ROpen = ring.radius + alongOpen * Math.cos(phiOpen);
      const zOpen = ring.z - 0.12 + alongOpen * Math.sin(phiOpen) * 0.85 + cup * 1.25;

      openPos[i * 3] = ca * ROpen - sa * lateral + jx;
      openPos[i * 3 + 1] = sa * ROpen + ca * lateral + jy;
      openPos[i * 3 + 2] = zOpen + jz;

      writeSpread(px, py, pz, 0.42 + Math.random() * 0.62, spreads, i);

      // 颜色：根部金白 → 中段粉 → 瓣尖紫
      const nr = Math.min(1, R / f.radiusNorm);
      let t = nr * 0.72 + v * 0.28 + (Math.random() - 0.5) * 0.08;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      sampleGradient(stops, t, color);

      let gain = 1.0 + Math.random() * 0.45;
      if (isRim) {
        color.lerp(WHITE, 0.2); // 轮廓轻微提亮，让花瓣边界清晰又不刺眼
        gain *= 1.04;
      }
      const isSparkle = Math.random() < 0.03;
      if (isSparkle) color.lerp(WHITE, 0.85);

      colors[i * 3] = Math.min(1.6, color.r * gain);
      colors[i * 3 + 1] = Math.min(1.6, color.g * gain);
      colors[i * 3 + 2] = Math.min(1.6, color.b * gain);

      // 外圈花瓣面积大、粒子稀，用更大的点把花瓣“填实”
      const sizeGrow = 0.82 + 0.5 * nr;
      sizes[i] =
        (isRim ? 0.85 + Math.random() * 0.6 : 0.78 + Math.random() * 0.6) *
        sizeGrow *
        (isSparkle ? 1.7 : 1);

      seeds[i] = Math.random();
      phases[i] = Math.random() * TAU;
    }
  }

  /* ---------- 2. 花心（明亮光效） ---------- */
  for (let k = 0; k < nCore; k += 1, i += 1) {
    // 球内均匀采样
    const rr = f.coreRadius * Math.cbrt(Math.random());
    const zz = Math.random() * 2 - 1;
    const phi = Math.random() * TAU;
    const s = Math.sqrt(Math.max(0, 1 - zz * zz));

    const px = Math.cos(phi) * s * rr * 0.95;
    const py = Math.sin(phi) * s * rr * 0.95;
    const pz = 0.14 + zz * rr * 0.8;

    positions[i * 3] = px;
    positions[i * 3 + 1] = py;
    positions[i * 3 + 2] = pz;

    // 花心几乎不参与开合，只略微前移
    openPos[i * 3] = px * 1.06;
    openPos[i * 3 + 1] = py * 1.06;
    openPos[i * 3 + 2] = pz + 0.04;

    writeSpread(px, py, pz, 0.62 + Math.random() * 0.9, spreads, i);

    // 花心：白 → 金
    const t = Math.random() * 0.2;
    sampleGradient(stops, t, color);
    const gain = 0.9 + Math.random() * 0.55;
    colors[i * 3] = Math.min(1.6, color.r * gain);
    colors[i * 3 + 1] = Math.min(1.6, color.g * gain);
    colors[i * 3 + 2] = Math.min(1.6, color.b * gain);

    sizes[i] = 0.7 + Math.random() * 1.0;
    seeds[i] = Math.random();
    phases[i] = Math.random() * TAU;
  }

  /* ---------- 3. 背景漂浮尘埃（空间感） ---------- */
  for (let k = 0; k < nDust; k += 1, i += 1) {
    const rr = f.dustNear + Math.random() * (f.dustFar - f.dustNear);
    const zz = Math.random() * 2 - 1;
    const phi = Math.random() * TAU;
    const s = Math.sqrt(Math.max(0, 1 - zz * zz));

    const px = Math.cos(phi) * s * rr;
    const py = Math.sin(phi) * s * rr * 0.85;
    const pz = zz * rr * 0.9 - 1.2;

    positions[i * 3] = px;
    positions[i * 3 + 1] = py;
    positions[i * 3 + 2] = pz;

    // 尘埃不参与开合，只做轻微外扩
    openPos[i * 3] = px * 1.05;
    openPos[i * 3 + 1] = py * 1.05;
    openPos[i * 3 + 2] = pz;

    writeSpread(px, py, pz, 0.32 + Math.random() * 0.45, spreads, i);

    const dim = 0.32 + Math.random() * 0.5;
    colors[i * 3] = dustColor.r * dim;
    colors[i * 3 + 1] = dustColor.g * dim;
    colors[i * 3 + 2] = dustColor.b * dim;

    sizes[i] = 0.3 + Math.random() * 0.55;
    seeds[i] = Math.random();
    phases[i] = Math.random() * TAU;
  }

  return { positions, openPos, spreads, colors, sizes, seeds, phases };
}

/* ========================= 花心光晕 ========================= */

function makeGlowTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255, 252, 240, 0.9)');
  g.addColorStop(0.18, 'rgba(255, 224, 190, 0.42)');
  g.addColorStop(0.46, 'rgba(255, 130, 195, 0.12)');
  g.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/* ========================= 粒子花主类 ========================= */

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export class ParticleFlower {
  constructor(scene, options = {}) {
    this.scene = scene;
    this.count = options.count || CONFIG.particleCount;
    this.paletteKey = options.palette || CONFIG.palette;
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, CONFIG.render.maxPixelRatio);

    // tilt：整体微微俯仰（形成 3D 透视感）；spin：自转
    this.tilt = new THREE.Group();
    this.spin = new THREE.Group();
    this.tilt.add(this.spin);
    scene.add(this.tilt);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSize: { value: CONFIG.pointSize },
        uPixelRatio: { value: this.pixelRatio },
        uScale: { value: 1 },
        uOpen: { value: 0 },
        uSpread: { value: 0 },
        // 形态插值：uMix 0→1 表示从 aShapeA 变形到 aShapeB
        uMix: { value: 0 },
        // 花瓣开合权重：只有“花朵”形态为 1，其它形态自动淡出
        uOpenWeight: { value: 1 },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });

    // 目标值（鼠标 / 手势写入）与平滑后的当前值
    // rotZ：花朵自转偏移（手势旋掌）；scale：整体缩放（双手距离）
    this.target = { spread: 0, open: null, x: 0, y: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 };
    this.state = { spread: 0, open: 0.25, x: 0, y: 0, rotX: 0, rotY: 0, rotZ: 0, scale: 1 };

    // 形态状态
    this.shapeName = 'flower';
    this._shapeCache = new Map(); // key → Float32Array（按当前粒子数缓存）
    this._mixProgress = 1;
    this._mixDuration = CONFIG.morph.duration;
    this._openWeight = 1;
    this._openWeightTarget = 1;
    // 自转角度单独累积：花朵持续自转，其它形态回正后静止（否则会被拧歪）
    this._spinAngle = 0;
    this._renderSpin = 0;

    this.points = null;
    this.geometry = null;

    this._build();
    this._buildGlow();
  }

  /* ------------------------- 构建 / 重建 ------------------------- */

  _build() {
    const palette = getPalette(this.paletteKey);
    const data = buildParticleData(this.count, palette, CONFIG.flower);

    // 记下「调色板原色 / 原尺寸」，切回花朵等形态时要还原
    this._baseColors = new Float32Array(data.colors);
    this._baseSizes = new Float32Array(data.sizes);

    // 形态缓冲：A = 当前形态起点，B = 目标形态；uMix 0→1 完成变形
    const shapeA = new Float32Array(data.positions);
    const shapeB = new Float32Array(data.positions);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
    geometry.setAttribute('aOpen', new THREE.BufferAttribute(data.openPos, 3));
    geometry.setAttribute('aSpread', new THREE.BufferAttribute(data.spreads, 3));
    geometry.setAttribute('aShapeA', new THREE.BufferAttribute(shapeA, 3));
    geometry.setAttribute('aShapeB', new THREE.BufferAttribute(shapeB, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(data.colors, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(data.sizes, 1));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(data.seeds, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(data.phases, 1));
    this._twinkle = new Float32Array(this.count);
    geometry.setAttribute('aTwinkle', new THREE.BufferAttribute(this._twinkle, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 14);

    if (this.points) {
      this.spin.remove(this.points);
      this.points.geometry.dispose();
      this.points = null;
    }
    if (this.geometry) this.geometry.dispose();

    // 重建后形态缓存作废（粒子数可能变了）
    this._shapeCache.clear();
    this._mixProgress = 1;
    this.material.uniforms.uMix.value = 0;
    this._openWeight = this.shapeName === 'flower' ? 1 : 0;
    this._openWeightTarget = this._openWeight;

    this.geometry = geometry;
    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false; // 顶点着色器里有位移，直接交给 GPU 画
    this.spin.add(this.points);

    // 重建后保住当前形态：A / B 都写成目标形态，uMix 归零，
// 否则切配色或改粒子数时画面会跳回花冠
    if (this.shapeName !== 'flower') {
      const entry = this._shapeArray(this.shapeName);
      if (entry) {
        this.geometry.attributes.aShapeA.array.set(entry.positions);
        this.geometry.attributes.aShapeB.array.set(entry.positions);
        this.geometry.attributes.aShapeA.needsUpdate = true;
        this.geometry.attributes.aShapeB.needsUpdate = true;
      }
    }

    this._applyShapeColors(this.shapeName);
  }

  /** 取某个形态的坐标数组（带缓存；flower 用花冠顶点） */
  _shapeArray(name) {
    if (name === 'flower') {
      const src = this.geometry.attributes.position.array;
      return { positions: new Float32Array(src), kinds: null };
    }
    let entry = this._shapeCache.get(name);
    if (!entry) {
      entry = buildShapeArray(name, this.count);
      if (!entry) return null;
      this._shapeCache.set(name, entry);
    }
    return entry;
  }

  /**
   * 按形态改写顶点颜色 / 尺寸。
   * 圣诞树用松针绿 + 暖金彩灯；其它形态还原调色板原色。
   */
  _applyShapeColors(name) {
    if (!this.geometry || !this._baseColors) return;
    const colorAttr = this.geometry.attributes.aColor;
    const sizeAttr = this.geometry.attributes.aSize;
    const twAttr = this.geometry.attributes.aTwinkle;
    if (!colorAttr || !sizeAttr) return;

    const colors = colorAttr.array;
    const sizes = sizeAttr.array;
    const twinkle = twAttr ? twAttr.array : null;
    const entry = name === 'tree' ? this._shapeArray('tree') : null;
    const kinds = entry ? entry.kinds : null;

    if (!kinds) {
      colors.set(this._baseColors);
      sizes.set(this._baseSizes);
      if (twinkle) twinkle.fill(0);
      colorAttr.needsUpdate = true;
      sizeAttr.needsUpdate = true;
      if (twAttr) twAttr.needsUpdate = true;
      return;
    }

    const seeds = this.geometry.attributes.aSeed.array;
    const c = new THREE.Color();

    for (let i = 0; i < this.count; i += 1) {
      const s = seeds[i];
      const k = kinds[i];
      let gain = 1;
      let sizeMul = 1;

      if (k === 1) {
        c.copy(TREE_SHADES.light);
        gain = 0.95 + s * 0.55;
        sizeMul = 1.3;
      } else if (k === 2) {
        c.copy(TREE_SHADES.star);
        gain = 0.95 + s * 0.3;
        sizeMul = 1.15;
      } else if (k === 3) {
        c.copy(TREE_SHADES.ground);
        gain = 0.3 + s * 0.35;
        sizeMul = 0.85;
      } else if (k === 4) {
        c.copy(TREE_SHADES.trunk);
        gain = 0.4;
        sizeMul = 0.8;
      } else {
        c.copy(TREE_SHADES.needle);
        gain = 0.36 + s * 0.6;
        sizeMul = 0.9 + s * 0.3;
      }

      colors[i * 3] = Math.min(1.8, c.r * gain);
      colors[i * 3 + 1] = Math.min(1.8, c.g * gain);
      colors[i * 3 + 2] = Math.min(1.8, c.b * gain);
      sizes[i] = this._baseSizes[i] * sizeMul;
      if (twinkle) twinkle[i] = k === 1 || k === 2 ? 1 : 0;
    }

    colorAttr.needsUpdate = true;
    sizeAttr.needsUpdate = true;
    if (twAttr) twAttr.needsUpdate = true;
  }

  _buildGlow() {
    this.glowTexture = makeGlowTexture();
    this.glowMaterial = new THREE.SpriteMaterial({
      map: this.glowTexture,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      opacity: 0.3,
    });
    this.glow = new THREE.Sprite(this.glowMaterial);
    this.glow.scale.set(2.2, 2.2, 1);
    this.spin.add(this.glow);
  }

  /* ---------------------------- 对外 API ---------------------------- */

  /**
   * 写入目标值。鼠标、以及第三阶段的手势都走这里：
   *   spread  0 → 聚合，1.5 → 完全爆散
   *   open    null = 跟随自动呼吸；0 → 合拢，1 → 完全打开
   *   x / y   整体平移（世界单位）
   *   rotX / rotY  拖拽旋转（弧度）
   */
  setTarget(patch) {
    Object.assign(this.target, patch);
  }

  /** 每帧更新：阻尼趋近目标值 + 只改 uniform / group 变换 */
  update(dt, elapsed) {
    const f = CONFIG.flower;
    const g = CONFIG.interaction;
    const s = this.state;
    const t = this.target;

    // 指数阻尼：与帧率无关，镜头/手势抖动会被自然抹平
    const k = 1 - Math.exp(-dt * g.damping);

    s.spread += (t.spread - s.spread) * k;
    s.x += (t.x - s.x) * k;
    s.y += (t.y - s.y) * k;
    s.rotX += (t.rotX - s.rotX) * k;
    s.rotY += (t.rotY - s.rotY) * k;
    s.rotZ += (t.rotZ - s.rotZ) * k;
    s.scale += (t.scale - s.scale) * k;

    // 开合：没被外部接管时，跟随缓慢呼吸 + 受扩散影响
    const idleOpen =
      g.idleOpenBase + Math.sin(elapsed * g.idleOpenSpeed) * g.idleOpenAmp + s.spread * 0.42;
    const openTarget = t.open === null ? idleOpen : t.open;
    s.open += (openTarget - s.open) * k;

    // 自转：花朵持续转，其它形态缓缓回正后停住，避免爱心 / 星球被拧歪
    this._spinAngle += dt * f.spin * (this.shapeName === 'flower' ? 1 : 0);
    const upright = Math.round(this._spinAngle / (Math.PI * 2)) * Math.PI * 2;
    const spinTarget = this.shapeName === 'flower' ? this._spinAngle : upright;
    this._renderSpin += (spinTarget - this._renderSpin) * (1 - Math.exp(-dt * 1.6));

    this.spin.rotation.z = this._renderSpin + s.rotZ;
    this.tilt.rotation.x = -0.16 + Math.sin(elapsed * 0.24) * 0.035 + s.rotX;
    this.tilt.rotation.y = 0.09 + Math.cos(elapsed * 0.19) * 0.05 + s.rotY;
    this.tilt.position.set(s.x, s.y, 0);

    // 呼吸：整体缓慢缩放（扩散时略微收一点，避免画面过满）
    const breathe = 1 + Math.sin(elapsed * 0.55) * f.breathe - Math.min(s.spread, 1) * 0.05;
    this.spin.scale.setScalar(breathe * s.scale);

    const u = this.material.uniforms;
    u.uTime.value = elapsed;
    u.uScale.value = 1 + Math.sin(elapsed * 0.8) * 0.02;
    u.uOpen.value = clamp(s.open, -0.45, 1.2);
    u.uSpread.value = clamp(s.spread, 0, g.maxSpread);

    // ---- 形态过渡：smoothstep 缓动，切换时不会突然加速 ----
    if (this._mixProgress < 1) {
      this._mixProgress = Math.min(1, this._mixProgress + dt / this._mixDuration);
      const m = this._mixProgress;
      u.uMix.value = m * m * (3 - 2 * m);
    }

    // ---- 花瓣开合权重：只有花朵形态才吃 uOpen ----
    this._openWeight += (this._openWeightTarget - this._openWeight) * k;
    u.uOpenWeight.value = this._openWeight;

    // 花心光晕：扩散 / 非花朵形态时淡出，避免中间留一个突兀的亮斑
    this.glowMaterial.opacity =
      (0.26 + Math.sin(elapsed * 0.9) * 0.05) *
      (1 - Math.min(s.spread / 1.2, 0.85)) *
      this._openWeight;
  }

  /**
   * 切换形态（花朵 / 爱心 / 星球 / 银河 / 球体 / 烟花）。
   * 关键点：先把「当前可见位置」= mix(A, B, uMix) 算出来写回 A，
   * 再把目标形态写进 B，然后把 uMix 清零重新推到 1。
   * 这样即使在上一次变形的中途再切，也是从眼前的画面继续变，不会闪回。
   */
  setShape(name, duration = CONFIG.morph.duration) {
    if (name === this.shapeName || !this.geometry) return;
    const target = this._shapeArray(name);
    if (!target) return;

    const attrA = this.geometry.attributes.aShapeA;
    const attrB = this.geometry.attributes.aShapeB;
    const a = attrA.array;
    const b = attrB.array;
    const mix = this.material.uniforms.uMix.value;

    if (mix > 0) {
      for (let i = 0; i < a.length; i += 1) {
        a[i] += (b[i] - a[i]) * mix;
      }
    } else {
      // uMix 为 0 时 A 就是当前形态
      a.set(b);
    }
    b.set(target.positions);

    attrA.needsUpdate = true;
    attrB.needsUpdate = true;

    this.material.uniforms.uMix.value = 0;
    this._mixProgress = 0;
    this._mixDuration = duration;
    this.shapeName = name;
    this._openWeightTarget = name === 'flower' ? 1 : 0;
    this._applyShapeColors(name);
  }

  /** 切换粒子数量（重建几何，约 30ms，只在用户操作时发生） */
  setCount(count) {
    if (count === this.count) return;
    this.count = count;
    this._build();
  }

  /** 切换配色（重建顶点颜色，几何结构不变） */
  setPalette(key) {
    if (key === this.paletteKey) return;
    this.paletteKey = key;
    this._build();
  }

  /** 把外部的可视化对象（如树顶星芒）挂到花朵的旋转组里，跟随呼吸缩放 */
  attach(object) {
    if (object && this.spin) this.spin.add(object);
  }

  /** 高分屏 / 性能降级时调整点精灵的像素比 */
  setPixelRatio(ratio) {
    this.pixelRatio = ratio;
    this.material.uniforms.uPixelRatio.value = ratio;
  }

  /** 性能降级时整体缩放点尺寸（少画点像素，填充率立刻下来） */
  setPointScale(scale) {
    this._pointScale = scale;
    this.material.uniforms.uSize.value = CONFIG.pointSize * scale;
  }

  /** 释放全部 GPU 资源，避免热更新 / 反复切换造成显存增长 */
  dispose() {
    this.scene.remove(this.tilt);
    if (this.points) {
      this.spin.remove(this.points);
      this.points.geometry.dispose();
      this.points = null;
    }
    if (this.glow) {
      this.spin.remove(this.glow);
      this.glow = null;
    }
    this.material.dispose();
    this.glowMaterial.dispose();
    this.glowTexture.dispose();
    this.geometry = null;
  }
}