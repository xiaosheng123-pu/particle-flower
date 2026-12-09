/**
 * photos.js
 * ---------------------------------------------------------------
 * “张开手掌随机弹一张照片”的小功能。
 *
 * 数据来源：public/photos/ 里的图片，构建时由 scripts/photos-manifest.mjs
 * 生成 manifest.json；运行时不列目录、不写死文件名，增删图片无需改代码。
 *
 * 设计原则（和摄像头一致）：
 * - 默认关闭，工具栏开关控制；
 * - 关闭时完全不参与渲染与事件，不影响粒子流程；
 * - 触发有冷却时间，手一直张着不会疯狂弹图。
 */

import { CONFIG } from './config.js';

export class PhotoStage {
  constructor({ layer, img, closeBtn, onNotice } = {}) {
    this.layer = layer;
    this.img = img;
    this.closeBtn = closeBtn;
    this.onNotice = onNotice || (() => {});

    this.files = [];
    this.enabled = false;
    this.ready = false;

    this._lastIndex = -1;
    this._lastShowAt = 0;
    this._hideTimer = 0;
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
    if (i === this._lastIndex) i = (i + 1 + Math.floor(Math.random() * (this.files.length - 1))) % this.files.length;
    return i;
  }

  /** 加载失败时换下一张，最多重试 3 次 */
  _show(index, attempt) {
    const file = this.files[index];
    if (!file) return;

    const url = `${this._base}photos/${encodeURIComponent(file)}`;
    const image = this.img;

    image.onerror = () => {
      if (attempt < 3) {
        this._show((index + 1) % this.files.length, attempt + 1);
      } else {
        console.warn('[photos] 图片加载失败：', url);
        this.hide();
      }
    };
    image.onload = () => {
      image.onerror = null;
      image.onload = null;
    };
    image.src = url;

    // 轻微随机倾斜，像随手放的一张照片
    const tilt = (Math.random() * 2 - 1) * CONFIG.photos.tilt;
    if (this.layer) this.layer.style.setProperty('--tilt', `${tilt.toFixed(2)}deg`);

    if (this.layer) {
      this.layer.hidden = false;
      // 强制回流后加 class，保证过渡动画生效
      void this.layer.offsetWidth;
      this.layer.classList.add('is-open');
      document.body.classList.add('photo-open');
    }

    clearTimeout(this._hideTimer);
    if (CONFIG.photos.holdMs > 0) {
      this._hideTimer = window.setTimeout(() => this.hide(), CONFIG.photos.holdMs);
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
      }
    }, 320);
  }

  get count() {
    return this.files.length;
  }
}