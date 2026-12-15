/**
 * shapes.js
 * ---------------------------------------------------------------
 * 粒子形态生成器：每个函数把 count 个粒子的目标坐标写进 out（Float32Array）。
 *
 * 设计约定：
 * - 所有形态的尺度都控制在半径 ~2 以内，和花冠一致，切换时视觉体积不会突变；
 * - 只用纯数学分布，没有外部模型文件，30k 粒子生成耗时 ~5ms；
 * - 结果会被 particles.js 缓存，只在切到该形态时上传一次 GPU。
 */

const TAU = Math.PI * 2;

/**
 * 爱心：用隐式心形方程 (x²+y²-1)³ - x²y³ ≤ 0 做拒绝采样。
 * 相比沿参数曲线扫点，内部填充更均匀，不会在 x=0 处留下一条亮缝。
 */
function buildHeart(count, out) {
  const scale = 1.42;
  for (let i = 0; i < count; i += 1) {
    let x = 0;
    let y = 0;
    for (let guard = 0; guard < 24; guard += 1) {
      x = (Math.random() * 2 - 1) * 1.25;
      y = (Math.random() * 2 - 1) * 1.15 - 0.05;
      const a = x * x + y * y - 1;
      if (a * a * a - x * x * y * y * y <= 0) break;
    }

    // 中间厚、边缘薄
    const r = Math.min(1, Math.hypot(x, y) / 1.2);
    const thick = 0.5 * Math.sqrt(Math.max(0, 1 - r * r));

    out[i * 3] = x * scale;
    out[i * 3 + 1] = y * scale + 0.1;
    out[i * 3 + 2] = (Math.random() * 2 - 1) * thick;
  }
}

/** 星球：实心球 + 一圈倾斜的行星环 */
function buildPlanet(count, out) {
  const nRing = Math.floor(count * 0.32);
  const tilt = 1.0; // 环的倾角（弧度），倾斜明显才像土星环
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);

  for (let i = 0; i < count; i += 1) {
    if (i < nRing) {
      // 环：半径 1.25 ~ 1.95 的薄盘
      const r = 1.25 + Math.random() * 0.7;
      const a = Math.random() * TAU;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      const z = (Math.random() - 0.5) * 0.05;
      // 绕 X 轴倾斜
      out[i * 3] = x;
      out[i * 3 + 1] = y * ct - z * st;
      out[i * 3 + 2] = y * st + z * ct;
    } else {
      // 球体：球面为主，15% 落在内部
      const z = Math.random() * 2 - 1;
      const a = Math.random() * TAU;
      const s = Math.sqrt(Math.max(0, 1 - z * z));
      const radius =
        Math.random() < 0.15 ? 0.95 * Math.cbrt(Math.random()) : 0.95;
      out[i * 3] = Math.cos(a) * s * radius;
      out[i * 3 + 1] = Math.sin(a) * s * radius;
      out[i * 3 + 2] = z * radius;
    }
  }
}

/** 银河：3 条旋臂 + 明亮核心 + 薄盘厚度，整体倾斜以显出立体感 */
function buildGalaxy(count, out) {
  const arms = 3;
  const tilt = 0.82; // 盘面倾角：正对会像靶子，倾斜后才像银河
  const ct = Math.cos(tilt);
  const st = Math.sin(tilt);

  for (let i = 0; i < count; i += 1) {
    let x;
    let y;
    let z;

    // 20% 粒子落进核心，形成亮核
    if (Math.random() < 0.2) {
      const r = Math.pow(Math.random(), 1.8) * 0.5;
      const a = Math.random() * TAU;
      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
      z = (Math.random() - 0.5) * 0.18;
    } else {
      const arm = Math.floor(Math.random() * arms);
      const r = 0.18 + Math.pow(Math.random(), 0.62) * 1.85;
      const spin = r * 2.4;
      const spread = (0.15 + r * 0.22) * (Math.random() - 0.5) * 2;
      const a = (arm / arms) * TAU + spin + spread;
      const thick = 0.04 + 0.18 * Math.exp(-r * 1.1);

      x = Math.cos(a) * r;
      y = Math.sin(a) * r;
      z = (Math.random() * 2 - 1) * thick;
    }

    // 绕 X 轴倾斜盘面
    out[i * 3] = x;
    out[i * 3 + 1] = y * ct - z * st;
    out[i * 3 + 2] = y * st + z * ct;
  }
}

/** 粒子球：均匀球壳（5% 落在内部制造体积感） */
function buildSphere(count, out) {
  for (let i = 0; i < count; i += 1) {
    const z = Math.random() * 2 - 1;
    const a = Math.random() * TAU;
    const s = Math.sqrt(Math.max(0, 1 - z * z));
    const radius = Math.random() < 0.05 ? 1.5 * Math.cbrt(Math.random()) : 1.5;
    out[i * 3] = Math.cos(a) * s * radius;
    out[i * 3 + 1] = Math.sin(a) * s * radius;
    out[i * 3 + 2] = z * radius;
  }
}

/** 粒子烟花：多个爆点，每个爆点由若干条放射状射线组成（不是实心球） */
function buildFireworks(count, out) {
  const bursts = [
    { x: -1.05, y: 0.45, r: 0.66 },
    { x: 0.8, y: 0.9, r: 0.54 },
    { x: 0.1, y: -0.2, r: 0.8 },
    { x: -0.55, y: -1.0, r: 0.44 },
    { x: 1.2, y: -0.5, r: 0.4 },
  ];
  const RAYS = 24;

  // 每个爆点预生成一组球面均匀的射线方向
  const rayDirs = bursts.map(() => {
    const dirs = [];
    for (let k = 0; k < RAYS; k += 1) {
      const z = Math.random() * 2 - 1;
      const a = Math.random() * TAU;
      const s = Math.sqrt(Math.max(0, 1 - z * z));
      dirs.push([Math.cos(a) * s, Math.sin(a) * s, z]);
    }
    return dirs;
  });

  for (let i = 0; i < count; i += 1) {
    const bi = i % bursts.length;
    const b = bursts[bi];

    // 5% 落在爆心，做成一个亮点
    if (Math.random() < 0.05) {
      const z = Math.random() * 2 - 1;
      const a = Math.random() * TAU;
      const s = Math.sqrt(Math.max(0, 1 - z * z));
      const rad = Math.cbrt(Math.random()) * 0.1;
      out[i * 3] = b.x + Math.cos(a) * s * rad;
      out[i * 3 + 1] = b.y + Math.sin(a) * s * rad;
      out[i * 3 + 2] = z * rad;
      continue;
    }

    const dir = rayDirs[bi][Math.floor(Math.random() * RAYS)];
    // 射线长度集中在远端，形成外亮内暗的爆炸轮廓
    const len = b.r * (0.3 + Math.pow(Math.random(), 0.55) * 0.75);
    const jitter = 0.008 + len * 0.05;

    out[i * 3] = b.x + dir[0] * len + (Math.random() - 0.5) * jitter;
    out[i * 3 + 1] = b.y + dir[1] * len + (Math.random() - 0.5) * jitter;
    out[i * 3 + 2] = dir[2] * len + (Math.random() - 0.5) * jitter;
  }
}

/**
 * 圣诞树：分层锥形树冠（越靠下越宽）+ 树顶五角星 + 一小段树干。
 * 用「层」的锯齿让轮廓有树枝的层次，不会像一个光滑圆锥。
 */
function buildTree(count, out) {
  const baseY = -1.35;
  const topY = 1.05;
  const maxR = 1.24;
  const tierCount = 5.3; // 树冠分几层（非整数让层缝不在同一高度）
  const starY = topY + 0.32;

  for (let i = 0; i < count; i += 1) {
    const roll = Math.random();

    // 5% 树顶星星：实心五角星（三角扇采样），比放射线更像星星
    if (roll < 0.05) {
      const outer = 0.3;
      const inner = 0.115;
      const verts = [];
      for (let k = 0; k < 10; k += 1) {
        const ang = -Math.PI / 2 + (k * Math.PI) / 5;
        const r = k % 2 === 0 ? outer : inner;
        verts.push([Math.cos(ang) * r, Math.sin(ang) * r]);
      }
      const i0 = Math.floor(Math.random() * 10);
      const v0 = verts[i0];
      const v1 = verts[(i0 + 1) % 10];
      let u = Math.random();
      let v = Math.random();
      if (u + v > 1) {
        u = 1 - u;
        v = 1 - v;
      }
      out[i * 3] = u * v0[0] + v * v1[0];
      out[i * 3 + 1] = starY + (u * v0[1] + v * v1[1]);
      out[i * 3 + 2] = (Math.random() - 0.5) * 0.05;
      continue;
    }

    // 4% 树干
    if (roll < 0.09) {
      const a = Math.random() * TAU;
      const r = Math.random() * 0.13;
      out[i * 3] = Math.cos(a) * r;
      out[i * 3 + 1] = baseY - 0.05 - Math.random() * 0.42;
      out[i * 3 + 2] = Math.sin(a) * r;
      continue;
    }

    // 树冠：高度上密下疏，半径随高度线性收窄，再叠加层状起伏
    const t = Math.pow(Math.random(), 0.72); // 底部更多粒子
    const y = baseY + t * (topY - baseY);
    const ratio = t; // 0 底部，1 顶部

    // 层：每一层底部略宽，像一圈圈树枝
    const tierPos = ratio * tierCount;
    const tierFrac = tierPos - Math.floor(tierPos);
    const tierBoost = 0.72 + 0.28 * (1 - tierFrac);

    const radius = maxR * (1 - ratio) * tierBoost;
    const a = Math.random() * TAU;
    // 85% 贴在树冠表面，其余向内填充，避免只有一层壳
    const rr = radius * (Math.random() < 0.85 ? 1 : Math.pow(Math.random(), 0.5));

    out[i * 3] = Math.cos(a) * rr;
    out[i * 3 + 1] = y - 0.06 * (1 - ratio); // 枝条微微下垂
    out[i * 3 + 2] = Math.sin(a) * rr * 0.86; // 略扁，正面看更像树
  }
}

/**
 * 形态注册表。
 * flower 特殊：直接用花冠本身的顶点，不走生成器。
 */
export const SHAPES = [
  { key: 'flower', label: '花朵', build: null },
  { key: 'tree', label: '圣诞树', build: buildTree },
  { key: 'heart', label: '爱心', build: buildHeart },
  { key: 'planet', label: '星球', build: buildPlanet },
  { key: 'galaxy', label: '银河', build: buildGalaxy },
  { key: 'sphere', label: '球体', build: buildSphere },
  { key: 'fireworks', label: '烟花', build: buildFireworks },
];

export const SHAPE_MAP = Object.fromEntries(SHAPES.map((s) => [s.key, s]));

/** 生成某个形态的坐标数组；flower 返回 null（由调用方使用花冠顶点） */
export function buildShapeArray(key, count) {
  const def = SHAPE_MAP[key];
  if (!def || !def.build) return null;

  const out = new Float32Array(count * 3);
  def.build(count, out);
  return out;
}