/**
 * main.js
 * ---------------------------------------------------------------
 * 应用入口：创建 renderer / scene / camera，装配粒子花，跑渲染循环。
 * 第一阶段只负责：黑色背景 + 3D 粒子花 + 左上角标题 / 粒子数 / FPS。
 * 第三阶段才会在这里接入摄像头与手势（handTracking.js / gestures.js）。
 */

import * as THREE from 'three';
import './style.css';
import { CONFIG } from './config.js';
import { ParticleFlower } from './particles.js';
import { HandTracker } from './handTracking.js';
import { GestureEngine } from './gestures.js';
import { SHAPE_MAP } from './shapes.js';
import { AmbientPad } from './audio.js';
import { PhotoStage } from './photos.js';
import { Snowfall } from './snow.js';
import { StarFlare } from './starflare.js';
import { SpaceMode } from './spacemode.js';
import { detectTier, PerfGuard, PRESETS } from './performance.js';

/* ------------------------------ DOM ------------------------------ */

const host = document.getElementById('app');
const statCount = document.getElementById('stat-count');
const statFps = document.getElementById('stat-fps');
const statMode = document.getElementById('stat-mode');
const statSpread = document.getElementById('stat-spread');
const statQuality = document.getElementById('stat-quality');
const loader = document.getElementById('loader');

/* --------------------------- 设备性能分级 --------------------------- */

const device = detectTier();

// 调试 / 强制画质：在网址后加 ?tier=high|mid|low
const forcedTier = new URLSearchParams(window.location.search).get('tier');
if (forcedTier && PRESETS[forcedTier]) {
  device.tier = forcedTier;
  device.preset = PRESETS[forcedTier];
  console.info(`[particle-flower] 画质被开关强制为 ${forcedTier}`);
}

const preset = device.preset;

let dprCap = preset.maxPixelRatio; // 当前像素比上限（降级会改它）
let qualityStep = 0; // 0 完整 / 1 降一档 / 2 最低
let userCount = Math.min(CONFIG.particleCount, preset.particleCount); // 用户选择的粒子数
const QUALITY_LABELS = ['高', '中', '低'];

/** 0=高 1=中 2=低，取设备档位与降级档位中较差的一个 */
function qualityLabel() {
  const base = { high: 0, mid: 1, low: 2 }[device.tier] ?? 1;
  return QUALITY_LABELS[Math.min(2, base + qualityStep)];
}

/* --------------------------- WebGL 初始化 --------------------------- */

let renderer;
try {
  renderer = new THREE.WebGLRenderer({
    antialias: false,          // 发光粒子用加色混合，抗锯齿收益低、开销高
    alpha: false,
    depth: true,
    stencil: false,
    powerPreference: 'high-performance', // 优先使用独立显卡
  });
} catch (err) {
  console.error('[particle-flower] WebGL 初始化失败：', err);
  showFatal(
    '无法创建 WebGL 上下文',
    '请确认浏览器已开启硬件加速（chrome://gpu），或换用最新版 Chrome / Edge。'
  );
  throw err;
}

renderer.setClearColor(CONFIG.render.clearColor, 1);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.domElement.setAttribute('aria-label', '3D 粒子花画布');
host.appendChild(renderer.domElement);

// GPU 上下文丢失（驱动崩溃 / 长时间挂起）时不要让页面直接白屏
renderer.domElement.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  console.warn('[particle-flower] WebGL 上下文丢失');
  toast('显卡上下文丢失，正在尝试恢复…', 6000);
});
renderer.domElement.addEventListener('webglcontextrestored', () => {
  console.info('[particle-flower] WebGL 上下文已恢复');
  toast('显卡上下文已恢复', 3000);
});

const scene = new THREE.Scene();
scene.background = new THREE.Color(CONFIG.render.clearColor);
scene.fog = null;

const camera = new THREE.PerspectiveCamera(
  CONFIG.camera.fov,
  window.innerWidth / Math.max(window.innerHeight, 1),
  CONFIG.camera.near,
  CONFIG.camera.far
);
camera.position.set(...CONFIG.camera.position);
camera.lookAt(new THREE.Vector3(...CONFIG.camera.lookAt));

/* ---------------------------- 粒子花 ---------------------------- */

const flower = new ParticleFlower(scene, {
  count: Math.min(CONFIG.particleCount, preset.particleCount),
  palette: CONFIG.palette,
});
flower.setPointScale(preset.pointScale);

// 下雪层（只在圣诞树形态淡入，平时 visible=false，零开销）
const snow = new Snowfall(scene);
snow.setPixelRatio(Math.min(window.devicePixelRatio || 1, dprCap));

// 树顶星芒（同样只在圣诞树形态出现）
const starFlare = new StarFlare();
flower.attach(starFlare.sprite);

// 星空模式：全屏着色器，实时渲染行星 / 星系，和粒子模式互相切换
const spaceMode = new SpaceMode(renderer);
spaceMode.setSize(window.innerWidth, Math.max(window.innerHeight, 1));
renderer.autoClear = false;

/* ------------------------ 鼠标 / 触控交互 ------------------------ */
/**
 * 输入层只负责写“目标值”，平滑交给 ParticleFlower 内部的指数阻尼。
 * 第四阶段接手势时，同样调用 flower.setTarget(...) 即可，粒子代码不用改。
 */

const interactive = CONFIG.interaction;
const input = { spread: 0, rotX: 0, rotY: 0 };
const pointer = { dragging: false, lastX: 0, lastY: 0 };

function followPointer(clientX, clientY) {
  const nx = (clientX / window.innerWidth) * 2 - 1;
  const ny = (clientY / window.innerHeight) * 2 - 1;
  flower.setTarget({ x: nx * interactive.followX, y: -ny * interactive.followY });
}

window.addEventListener('pointermove', (e) => {
  // 星空模式：指针只做视差，不再驱动粒子
  spaceMode.setPointer((e.clientX / window.innerWidth) * 2 - 1, (e.clientY / window.innerHeight) * 2 - 1);
  if (spaceMode.active) return;
  if (gestureActive) return; // 手势接管时，鼠标不再抢控制权
  if (pointer.dragging) {
    input.rotY += (e.clientX - pointer.lastX) * interactive.dragRotate;
    input.rotX += (e.clientY - pointer.lastY) * interactive.dragRotate * 0.8;
    input.rotX = Math.max(-interactive.maxRotX, Math.min(interactive.maxRotX, input.rotX));
    pointer.lastX = e.clientX;
    pointer.lastY = e.clientY;
    flower.setTarget({ rotX: input.rotX, rotY: input.rotY });
  }
  followPointer(e.clientX, e.clientY);
});

window.addEventListener('pointerdown', (e) => {
  pointer.dragging = true;
  pointer.lastX = e.clientX;
  pointer.lastY = e.clientY;
  document.body.classList.add('is-dragging');
});

function endDrag() {
  pointer.dragging = false;
  document.body.classList.remove('is-dragging');
}
window.addEventListener('pointerup', endDrag);
window.addEventListener('pointercancel', endDrag);
window.addEventListener('blur', endDrag);

// 滚轮：向下扩散、向上聚合
window.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    // 星空模式：滚轮缩放星球
    if (spaceMode.active) {
      spaceMode.addZoom(-e.deltaY * 0.0012);
      return;
    }
    if (gestureActive) return;
    const next = input.spread + e.deltaY * interactive.wheelSpread;
    input.spread = Math.max(0, Math.min(interactive.maxSpread, next));
    flower.setTarget({ spread: input.spread });
  },
  { passive: false }
);

// 双击：扩散与旋转复位
window.addEventListener('dblclick', () => {
  input.spread = 0;
  input.rotX = 0;
  input.rotY = 0;
  flower.setTarget({ spread: 0, rotX: 0, rotY: 0 });
});

/* ------------------------ 摄像头 / 手部识别 ------------------------ */

const camPanel = document.getElementById('cam-panel');
const camVideo = document.getElementById('cam-video');
const camCanvas = document.getElementById('cam-canvas');
const camBadge = document.getElementById('cam-badge');
const camStatus = document.getElementById('camera-status');
const camStateText = document.getElementById('camera-state-text');
const camNote = document.getElementById('cam-note');
const statHands = document.getElementById('stat-hands');
const statGesture = document.getElementById('stat-gesture');
const btnCam = document.getElementById('btn-cam');
const btnCamText = btnCam ? btnCam.querySelector('.tool__text') : null;

/* ---------------------------- 手势引擎 ---------------------------- */

const gestures = new GestureEngine();
let gestureActive = false;

/**
 * 提示条：放进一个纵向堆叠的容器里，多条提示不会互相压住。
 * 最多同时显示 3 条，超出时移除最旧的。
 */
const toastStack = (() => {
  const el = document.createElement('div');
  el.className = 'toast-stack';
  document.body.appendChild(el);
  return el;
})();

function toast(message, ms = 6000) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  toastStack.appendChild(el);

  while (toastStack.children.length > 3) {
    toastStack.firstElementChild?.remove();
  }

  requestAnimationFrame(() => el.classList.add('is-in'));
  window.setTimeout(() => {
    el.classList.remove('is-in');
    window.setTimeout(() => el.remove(), 400);
  }, ms);
}

const tracker = new HandTracker({
  video: camVideo,
  canvas: camCanvas,

  onState(state, detail) {
    if (camStatus) camStatus.dataset.state = state;
    if (camPanel) camPanel.hidden = state === 'off';

    // 摄像头按钮：加载中禁用，开启后变成「关闭摄像头」
    if (btnCam) {
      btnCam.disabled = state === 'loading';
      btnCam.classList.toggle('is-busy', state === 'loading');
      btnCam.setAttribute('aria-pressed', state === 'on' ? 'true' : 'false');
    }
    if (btnCamText) {
      btnCamText.textContent =
        state === 'on' ? '关闭摄像头' : state === 'loading' ? '启动中' : '开启摄像头';
    }

    if (state === 'off') {
      if (camStateText) camStateText.textContent = 'OFF';
      if (statHands) statHands.textContent = '0';
      if (camBadge) {
        camBadge.textContent = 'NO HAND';
        camBadge.classList.remove('is-active');
      }
    } else if (state === 'loading') {
      if (camStateText) camStateText.textContent = 'LOADING';
      if (camNote) camNote.textContent = detail || '正在启动…';
    } else if (state === 'on') {
      if (camStateText) camStateText.textContent = 'ON';
      if (camNote) camNote.textContent = '画面仅在本机浏览器处理，不上传';
      // 开启后默认缩成右下角圆形自拍气泡，点一下展开
      if (camPanel) camPanel.classList.add('is-mini');
    } else if (state === 'error') {
      if (camStateText) camStateText.textContent = 'ERROR';
      if (camPanel) camPanel.hidden = true;
      toast(detail || '摄像头启动失败', 8000);
    }
  },

  onResult(hands) {
    if (statHands) statHands.textContent = String(hands.length);
    // 手势标签由 updateGestureHud() 统一更新（避免每帧写 DOM）
  },

  onError(err) {
    console.error('[particle-flower] 摄像头错误：', err);
  },

  onNotice(message) {
    toast(message, 9000);
  },
});

// 右下角自拍气泡：点击在「圆形小窗」和「完整面板」之间切换
if (camPanel) {
  camPanel.title = '点击展开 / 收起摄像头预览';
  camPanel.addEventListener('click', () => {
    camPanel.classList.toggle('is-mini');
  });
}

// 按设备档位设置识别帧率（低配设备少跑几次推理）
tracker.setDetectFps(preset.detectFps);
if (statQuality) statQuality.textContent = qualityLabel();

if (btnCam) {
  btnCam.addEventListener('click', () => {
    if (tracker.state === 'on') tracker.stop();
    else tracker.start();
  });
}

/* ------------------- 粒子数 / 配色 / 音乐 / 全屏 ------------------- */

// 粒子数量分档
const countButtons = [...document.querySelectorAll('#seg-count [data-count]')];

countButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const count = Number(btn.dataset.count);
    if (!count) return;
    userCount = count; // 记住用户的选择，画质回升时按这个恢复
    flower.setCount(count);
    if (statCount) statCount.textContent = count.toLocaleString('en-US');
    countButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
  });
});

// 配色切换
const swatchButtons = [...document.querySelectorAll('#swatches [data-palette]')];

swatchButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    flower.setPalette(btn.dataset.palette);
    swatchButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
  });
});

/* ------------------------- 照片彩蛋（OK 手势触发） ------------------------- */

const photoStage = new PhotoStage({
  layer: document.getElementById('photo-layer'),
  img: document.getElementById('photo-img'),
  closeBtn: document.getElementById('photo-close'),
  stars: document.getElementById('photo-stars'),
  bubbles: document.getElementById('photo-bubbles'),
  onNotice: (msg) => toast(msg, 6000),
});

// 启动时读一次清单，按钮上能直接知道有多少张
photoStage.load().then((n) => {
  if (n === 0) console.info('[photos] public/photos/ 里还没有图片');
});

const btnPhotos = document.getElementById('btn-photos');

if (btnPhotos) {
  btnPhotos.addEventListener('click', async () => {
    const on = photoStage.setEnabled(!photoStage.enabled);
    btnPhotos.setAttribute('aria-pressed', on ? 'true' : 'false');
    const text = btnPhotos.querySelector('.tool__text');
    if (text) text.textContent = on ? '照片开' : '照片';

    if (!on) return;
    if (!photoStage.ready) await photoStage.load();
    if (photoStage.count === 0) {
      toast('照片功能已开启，但 public/photos/ 里还没有图片', 6000);
    } else {
      toast(`照片彩蛋已开启：对着镜头比个 OK 👌 就弹一张（共 ${photoStage.count} 张，按 P 可手动预览）`, 5000);
    }
  });
}

// 没有摄像头时也能预览：按 P 弹一张
window.addEventListener('keydown', (e) => {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === 'p' || e.key === 'P') {
    if (photoStage.enabled) photoStage.showRandom();
  }
  // 星空模式下按空格切换场景（行星 / 星系）
  if ((e.key === ' ' || e.code === 'Space') && spaceMode.active) {
    e.preventDefault();
    spaceMode.nextScene();
  }
});

/* --------------------------- 模式切换 --------------------------- */

const btnMode = document.getElementById('btn-mode');

function setSpaceMode(on) {
  spaceMode.setActive(on);
  document.body.classList.toggle('space-mode', on);
  if (btnMode) {
    btnMode.setAttribute('aria-pressed', on ? 'true' : 'false');
    const text = btnMode.querySelector('.tool__text');
    if (text) text.textContent = on ? '粒子' : '星空';
  }
  if (statMode) {
    statMode.textContent = on ? '星空' : SHAPE_MAP[flower.shapeName]?.label || '花朵';
  }
  if (on) {
    pad?.chime(0.1);
    spaceBoomArmed = true;
    toast('星空模式：张开手掌炸开星球 · 空格换场景 · 滚轮缩放', 5000);
  }
}

if (btnMode) {
  btnMode.addEventListener('click', () => setSpaceMode(!spaceMode.active));
}

// 星空模式下点击画面也能炸一次（没有摄像头时方便试）
window.addEventListener('click', (e) => {
  if (!spaceMode.active) return;
  if (e.target.closest('.dock, .hud, .cam-panel, button')) return;
  const now = performance.now();
  if (now - lastBoomAt < 900) return;
  if (spaceMode.triggerBoom()) {
    lastBoomAt = now;
    pad?.boom();
  }
});

// 背景音乐（默认关闭；纯 Web Audio 合成，不加载音频文件）
const pad = new AmbientPad();
const btnMusic = document.getElementById('btn-music');

if (btnMusic) {
  if (!pad.supported) {
    btnMusic.disabled = true;
    btnMusic.title = '当前浏览器不支持 Web Audio';
  } else {
    btnMusic.addEventListener('click', async () => {
      const on = await pad.toggle();
      btnMusic.setAttribute('aria-pressed', on ? 'true' : 'false');
      const text = btnMusic.querySelector('.tool__text');
      if (text) text.textContent = on ? '音乐开' : '音乐';
    });
  }
}

// 全屏
const btnFullscreen = document.getElementById('btn-fullscreen');
const fsTarget = document.documentElement;

function syncFullscreen() {
  if (!btnFullscreen) return;
  const on = !!document.fullscreenElement;
  btnFullscreen.setAttribute('aria-pressed', on ? 'true' : 'false');
  const text = btnFullscreen.querySelector('.tool__text');
  if (text) text.textContent = on ? '退出全屏' : '全屏';
}

if (btnFullscreen) {
  const canFullscreen = !!(fsTarget.requestFullscreen || fsTarget.webkitRequestFullscreen);
  if (!canFullscreen) {
    btnFullscreen.disabled = true;
    btnFullscreen.title = '当前浏览器不支持全屏 API';
  } else {
    btnFullscreen.addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) {
          await document.exitFullscreen();
        } else {
          await fsTarget.requestFullscreen();
        }
      } catch (err) {
        console.warn('[particle-flower] 全屏切换失败：', err);
        toast('当前环境不允许全屏，可按 F11', 5000);
      }
    });
  }
}

document.addEventListener('fullscreenchange', syncFullscreen);
syncFullscreen();

/* ---------------------------- 形态切换 ---------------------------- */

const shapeBar = document.getElementById('shape-bar');
const shapeButtons = shapeBar ? [...shapeBar.querySelectorAll('[data-shape]')] : [];

function selectShape(key) {
  if (!SHAPE_MAP[key]) return;
  const isTree = key === 'tree';
  const changed = flower.shapeName !== key;
  flower.setShape(key);
  snow?.setActive(isTree); // 只有圣诞树才下雪
  starFlare?.setActive(isTree); // 只有圣诞树才有树顶星芒
  if (isTree && changed) pad?.chime(); // 切到圣诞树时来一声铃铛
  if (statMode) statMode.textContent = SHAPE_MAP[key].label;
  shapeButtons.forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.shape === key);
  });
}

shapeButtons.forEach((btn) => {
  btn.addEventListener('click', () => selectShape(btn.dataset.shape));
});

/* ------------------------- 自适应窗口尺寸 ------------------------- */

function resize() {
  const w = window.innerWidth;
  const h = Math.max(window.innerHeight, 1);
  const aspect = w / h;

  camera.aspect = aspect;
  // 竖屏 / 手机：把镜头拉远，保证花冠完整入画
  camera.position.z = CONFIG.camera.position[2] * (aspect < 1 ? Math.min(1.9, 0.95 / aspect) : 1);
  camera.updateProjectionMatrix();

  const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
  renderer.setPixelRatio(dpr);
  renderer.setSize(w, h);
  flower.setPixelRatio(dpr);
  snow.setPixelRatio(dpr);
  spaceMode.setSize(w * dpr, h * dpr);
}

let resizeTimer = 0;
window.addEventListener('resize', () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(resize, 120);
});
resize();

/* ---------------------------- 渲染循环 ---------------------------- */

let rafId = 0;
let last = performance.now();
let elapsed = 0;
let frames = 0;
let fpsClock = 0;
let hudClock = 0;
let firstFrame = true;
const maxDelta = CONFIG.render.maxDelta;

/* ---------------------- 性能看门狗（自动降级） ---------------------- */

let prevStep = 0;
let photoArmed = true; // 手掌张开「上膛」状态：张开一次只弹一张
let spaceBoomArmed = true; // 星空模式下：张开手掌炸星球，一次一张开
let lastBoomAt = -1e9;

const guard = new PerfGuard({
  onStep(step, fps) {
    const degrading = step > prevStep;
    prevStep = step;
    qualityStep = step;
    applyQuality();
    if (degrading) {
      toast(`帧率 ${fps.toFixed(0)}fps，已自动降低画质（${qualityLabel()}）`, 4000);
    }
  },
});

function syncCountButtons(count) {
  countButtons.forEach((b) => {
    b.classList.toggle('is-active', Number(b.dataset.count) === count);
  });
}

/** 把当前档位的画质应用到渲染器 / 粒子 / 识别帧率 */
function applyQuality() {
  if (qualityStep === 0) {
    dprCap = preset.maxPixelRatio;
    flower.setPointScale(preset.pointScale);
    tracker.setDetectFps(preset.detectFps);
  } else if (qualityStep === 1) {
    dprCap = Math.max(1, preset.maxPixelRatio * 0.75);
    flower.setPointScale(preset.pointScale * 0.9);
    tracker.setDetectFps(Math.max(8, preset.detectFps - 3));
  } else {
    dprCap = Math.max(0.75, preset.maxPixelRatio * 0.6);
    flower.setPointScale(preset.pointScale * 0.8);
    tracker.setDetectFps(8);
  }

  // 粒子数：最低档强压到 1 万，回升时恢复用户自己选的数量
  let target = Math.min(userCount, preset.particleLimit);
  if (qualityStep >= 2) target = Math.min(target, 10000);
  if (flower.count !== target) {
    flower.setCount(target);
    if (statCount) statCount.textContent = target.toLocaleString('en-US');
    syncCountButtons(target);
  }

  resize();
  if (statQuality) statQuality.textContent = qualityLabel();
}

function tick(now) {
  rafId = requestAnimationFrame(tick);

  const raw = (now - last) / 1000;
  last = now;
  const dt = Math.min(raw, maxDelta); // 切标签页回来时防止粒子“瞬移”
  elapsed += dt;

  guard.frame(raw); // 用真实帧间隔统计，降级判断才准

  /* ---- 手势：每帧把最新关键点翻译成目标值 ---- */
  const g = gestures.update(tracker.hands, dt, now);

  /* ---- 星空模式：手势负责自转 / 缩放 / 视差 ---- */
  if (spaceMode.active) {
    spaceMode.spinBy(dt * 0.05); // 基础自转，让星球一直慢慢转
    if (g.present) {
      spaceMode.spinBy(g.x * dt * 0.9);
      spaceMode.setPointer(g.x * 0.7, g.y * 0.7);
      if (g.two) spaceMode.setZoomTarget(1 / Math.max(0.35, g.scale));

      // 张开手掌 → 炸开星球（每次张开只炸一次，2.4 秒内不重复）
      const wideOpen = g.openness > 0.62;
      if (wideOpen && spaceBoomArmed) {
        spaceBoomArmed = false;
        if (now - lastBoomAt > 2400 && spaceMode.triggerBoom()) {
          lastBoomAt = now;
          pad?.boom();
        }
      } else if (!wideOpen && g.openness < 0.42) {
        spaceBoomArmed = true;
      }
    }
  }

  if (g.present) {
    gestureActive = true;
    flower.setTarget({
      spread: g.spread,
      open: g.open,
      x: g.x,
      y: g.y,
      rotZ: g.rotZ,
      scale: g.scale,
    });
  } else if (gestureActive) {
    // 手离开：把手势控制权交还鼠标
    gestureActive = false;
    flower.setTarget({ open: null, scale: 1, rotZ: 0, spread: 0 });
  }

  /* ---- 照片彩蛋：比出 OK 手势的那一瞬间弹一张（每次 OK 只触发一次）---- */
  if (photoStage.enabled) {
    const isOk = g.present && g.ok;
    if (isOk && photoArmed) {
      photoArmed = false;
      photoStage.showRandom();
    } else if (!isOk) {
      photoArmed = true; // 手势解除后重新上膛
    }
  } else if (!photoArmed) {
    photoArmed = true;
  }

  flower.update(dt, elapsed);
  snow.update(dt, elapsed);
  starFlare.update(dt, elapsed);
  spaceMode.update(dt, elapsed);

  // 星空模式完全盖住画面后就不再画粒子，省一次全屏绘制
  renderer.clear();
  if (spaceMode.fade < 0.98) renderer.render(scene, camera);
  if (spaceMode.fade > 0.01) spaceMode.render();

  frames += 1;
  fpsClock += raw;
  if (fpsClock >= 0.5) {
    if (statFps) statFps.textContent = String(Math.round(frames / fpsClock));
    if (statSpread) statSpread.textContent = flower.state.spread.toFixed(2);
    frames = 0;
    fpsClock = 0;
  }

  // 手势标签单独节流，8fps 足够，避免每帧写 DOM
  hudClock += raw;
  if (hudClock >= 0.12) {
    hudClock = 0;
    updateGestureHud();
  }

  if (firstFrame) {
    firstFrame = false;
    updateHud();
    if (loader) {
      loader.classList.add('is-hidden');
      window.setTimeout(() => loader.remove(), 700);
    }
  }
}

function updateGestureHud() {
  const label = gestureActive ? gestures.label() : 'NONE';
  if (statGesture) statGesture.textContent = label;
  if (!camBadge) return;

  if (tracker.state !== 'on') {
    camBadge.textContent = 'NO HAND';
    camBadge.classList.remove('is-active');
    return;
  }
  camBadge.textContent = gestureActive ? gestures.label() : 'NO HAND';
  camBadge.classList.toggle('is-active', gestureActive);
}

function updateHud() {
  if (statCount) statCount.textContent = flower.count.toLocaleString('en-US');
  if (statMode) statMode.textContent = SHAPE_MAP[flower.shapeName]?.label ?? '花朵';
}

/* ------------------- 切到后台时暂停，省电、省显存 ------------------- */

document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  } else if (!rafId) {
    last = performance.now();
    rafId = requestAnimationFrame(tick);
  }
});

rafId = requestAnimationFrame(tick);

/* ----------------------------- 收尾 ----------------------------- */

function showFatal(title, detail) {
  const box = document.createElement('div');
  box.className = 'fatal';
  box.innerHTML = `<h2>${title}</h2><p>${detail}</p>`;
  document.body.appendChild(box);
  if (loader) loader.remove();
}

window.addEventListener('error', (e) => {
  console.error('[particle-flower] 运行错误：', e.error || e.message);
});

window.addEventListener('pagehide', () => {
  cancelAnimationFrame(rafId);
  tracker.stop();
  renderer.dispose();
  flower.dispose();
});

// Vite 热更新时释放旧资源，避免显存/内存持续增长
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    cancelAnimationFrame(rafId);
    flower.dispose();
    renderer.dispose();
    renderer.domElement.remove();
  });
}

// 调试用（第四阶段接手势时可以 console.log(window.__flower)）
window.__flower = flower;
window.__handTracker = tracker;
window.__photos = photoStage;
window.__snow = snow;
window.__starFlare = starFlare;
window.__pad = pad;
window.__spaceMode = spaceMode;

// 性能诊断：__perf.info() 打印设备档位 / 当前画质 / 帧率 / 绘制次数
window.__perf = {
  device,
  guard,
  get quality() {
    return qualityLabel();
  },
  get step() {
    return qualityStep;
  },
  info() {
    const info = renderer.info;
    return {
      tier: device.tier,
      gpu: device.gpu,
      cores: device.cores,
      memory: device.memory,
      mobile: device.mobile,
      quality: qualityLabel(),
      step: qualityStep,
      fps: Math.round(guard.fps),
      dpr: renderer.getPixelRatio(),
      particles: flower.count,
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      detectFps: Math.round(1000 / tracker._detectInterval),
    };
  },
};