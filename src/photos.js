/**
 * photos.js
 * ---------------------------------------------------------------
 * 「比出 OK 手势随机弹一张照片」的小功能。
 *
 * 数据来源：public/photos/ 里的图片，构建时由 scripts/photos-manifest.mjs
 * 生成 manifest.json；运行时不列目录、不写死文件名，增删图片无需改代码。
 *
 * 视觉：金色相框 + 星星背景 + 周围一圈漂浮的照片气泡（那种“回忆相册”效果）。
 *
 * 设计原则（和摄像头一致）：
 * - 默认关闭，工具栏开关控制；
 * - 关闭时完全不参与渲染与事件，不影响粒子流程；
 * - 触发有冷却时间，手势一直保持也不会疯狂弹图。
 */

import { CONFIG } from './config.js';

// 气泡的环形站位（百分比），加一点随机抖动，像随手散落
const BUBBLE_SLOTS = [
  [14, 24],
  [85, 20],
  [8, 55],
  [91, 60],
  [20, 78],
  [80, 79],
  [44, 12],
  [64, 87],
];

export class PhotoStage {
  constructor({ layer, img, closeBtn, stars, bubbles, onNotice } = {}) {
    this.layer = layer;
    this.img = img;
    this.closeBtn = closeBtn;
    this.stars = stars;
    this.bubbleLayer = bubbles;
    this.onNotice = onNotice || (() => {});

    this.files = [];
    this.enabled = false;
    this.ready = false;

    this._lastIndex = -1;
    this._lastShowAt = 0;
    this._hideTimer = 0;
    this._starsBuilt = false;
    this._base = import.meta.env.BASE_URL; // './'

    if (this.closeBtn) {
      this.closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.hide();
      });
    }
    if (this.layer) {
      this.layer.addEventListener('click', (e) => {
        if (e.target === this.layer) this.hide();
      });
    }
  }

  /** 读取清单（只读一次） */
  async load() {
    try {
      const res = await fetch(`${this._base}photos/manifest.json`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      this.files = Array.isArray(data.files) ? data.files : [];
    } catch (err) {
      console.warn('[photos] 读取照片清单失败：', err);
      this.files = [];
    }
    this.ready = true;
    return this.files.length;
  }

  /** 开关 */
  setEnabled(on) {
    this.enabled = !!on;
    if (!this.enabled) this.hide();
    return this.enabled;
  }

  /** 随机弹一张；返回是否真的显示 */
  showRandom() {
    if (!this.enabled) return false;
    if (!this.ready) return false;

    if (this.files.length === 0) {
      this.onNotice('照片功能已开启，但 public/photos/ 里还没有图片');
      return false;
    }

    const now = performance.now();
    if (now - this._lastShowAt < CONFIG.photos.cooldownMs) return false;
    this._lastShowAt = now;

    const index = this._pickIndex();
    this._lastIndex = index;
    this._show(index, 0);

    return true;
  }

  _pickIndex() {
    if (this.files.length === 1) return 0;
    let i = Math.floor(Math.random() * this.files.length);
    if (i === this._lastIndex) i = (i + 1) % this.files.length;
    return i;
  }

  _url(file) {
    return `${this._base}photos/${encodeURIComponent(file)}`;
  }

  /** 加载失败时换下一张，最多重试 3 次 */
  _show(index, attempt) {
    const file = this.files[index];
    if (!file || !this.img) return;

    const image = this.img;
    image.onerror = () => {
      if (attempt < 3) {
        this._show((index + 1) % this.files.length, attempt + 1);
      } else {
        console.warn('[photos] 图片加载失败：', this._url(file));
        this.hide();
      }
    };
    image.onload = () => {
      image.onerror = null;
      image.onload = null;
    };
    image.src = this._url(file);

    this._buildStars();
    this._buildBubbles(index);

    // 相框轻微倾斜，像摆在桌上的相片
    const tilt = (Math.random() * 2 - 1) * 1.2;
    this.layer.style.setProperty('--tilt', `${tilt.toFixed(2)}deg`);

    this.layer.hidden = false;
    void this.layer.offsetWidth; // 强制回流，保证过渡动画生效
    this.layer.classList.add('is-open');
    document.body.classList.add('photo-open');

    clearTimeout(this._hideTimer);
    if (CONFIG.photos.holdMs > 0) {
      this._hideTimer = window.setTimeout(() => this.hide(), CONFIG.photos.holdMs);
    }
  }

  /** 星星背景只生成一次 */
  _buildStars() {
    if (this._starsBuilt || !this.stars) return;
    const frag = document.createDocumentFragment();
    for (let i = 0; i < 46; i += 1) {
      const s = document.createElement('i');
      s.className = 'photo-star';
      const size = 1 + Math.random() * 2.4;
      s.style.left = `${Math.random() * 100}%`;
      s.style.top = `${Math.random() * 100}%`;
      s.style.setProperty('--s', `${size.toFixed(1)}px`);
      s.style.setProperty('--dur', `${(2.2 + Math.random() * 3.4).toFixed(2)}s`);
      s.style.setProperty('--delay', `${(Math.random() * 3).toFixed(2)}s`);
      frag.appendChild(s);
    }
    this.stars.appendChild(frag);
    this._starsBuilt = true;
  }

  /** 每次弹图重建气泡：主图之外的其它照片随机散在四周 */
  _buildBubbles(mainIndex) {
    if (!this.bubbleLayer) return;
    this.bubbleLayer.textContent = '';

    const others = this.files.map((f, i) => i).filter((i) => i !== mainIndex);
    const pool = others.length ? others : [mainIndex];
    const count = CONFIG.photos.bubbles ?? 7;

    const slots = [...BUBBLE_SLOTS].sort(() => Math.random() - 0.5);

    for (let i = 0; i < count; i += 1) {
      const fileIndex = pool[i % pool.length];
      const slot = slots[i % slots.length];
      const el = document.createElement('i');
      el.className = 'photo-bubble';
      const size = 66 + Math.random() * 40;
      const jx = (Math.random() * 2 - 1) * 4;
      const jy = (Math.random() * 2 - 1) * 4;
      el.style.left = `${slot[0] + jx}%`;
      el.style.top = `${slot[1] + jy}%`;
      el.style.setProperty('--size', `${size.toFixed(0)}px`);
      el.style.setProperty('--dur', `${(4.5 + Math.random() * 3.5).toFixed(2)}s`);
      el.style.setProperty('--delay', `${(i * 0.06).toFixed(2)}s`);
      el.style.backgroundImage = `url("${this._url(this.files[fileIndex])}")`;
      this.bubbleLayer.appendChild(el);
    }
  }

  hide() {
    clearTimeout(this._hideTimer);
    document.body.classList.remove('photo-open');
    if (!this.layer || this.layer.hidden) return;

    this.layer.classList.remove('is-open');
    window.setTimeout(() => {
      if (!this.layer.classList.contains('is-open')) {
        this.layer.hidden = true;
        if (this.img) this.img.removeAttribute('src');
        if (this.bubbleLayer) this.bubbleLayer.textContent = '';
      }
    }, 340);
  }

  get count() {
    return this.files.length;
  }
}