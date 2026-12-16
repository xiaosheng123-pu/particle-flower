/**
 * starflare.js
 * ---------------------------------------------------------------
 * 圣诞树树顶的星芒：一张程序生成的「十字星芒 + 光晕」贴图，
 * 用 Sprite 叠在树顶，缓慢自转 + 呼吸缩放，只在圣诞树形态淡入。
 *
 * 挂在粒子花的 spin 组里，所以会跟着整朵花一起呼吸缩放；
 * 树形态不自转，星芒自己转自己的。
 */

import * as THREE from 'three';

const SIZE = 256;

function makeFlareTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const ctx = canvas.getContext('2d');
  const c = SIZE / 2;

  // 中央光晕
  const glow = ctx.createRadialGradient(c, c, 0, c, c, c);
  glow.addColorStop(0, 'rgba(255, 252, 236, 1)');
  glow.addColorStop(0.1, 'rgba(255, 231, 170, 0.9)');
  glow.addColorStop(0.3, 'rgba(255, 198, 120, 0.32)');
  glow.addColorStop(0.62, 'rgba(255, 176, 90, 0.08)');
  glow.addColorStop(1, 'rgba(255, 160, 70, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, SIZE, SIZE);

  // 星芒：两道长芒 + 两道短芒（对角）
  ctx.globalCompositeOperation = 'lighter';
  const rays = [
    { angle: 0, len: 1.0, width: 0.032, alpha: 0.95 },
    { angle: Math.PI / 2, len: 1.0, width: 0.032, alpha: 0.95 },
    { angle: Math.PI / 4, len: 0.58, width: 0.02, alpha: 0.6 },
    { angle: -Math.PI / 4, len: 0.58, width: 0.02, alpha: 0.6 },
  ];

  for (const ray of rays) {
    ctx.save();
    ctx.translate(c, c);
    ctx.rotate(ray.angle);
    const len = c * ray.len;
    const grad = ctx.createLinearGradient(0, 0, len, 0);
    grad.addColorStop(0, `rgba(255, 250, 232, ${ray.alpha})`);
    grad.addColorStop(0.32, `rgba(255, 216, 146, ${ray.alpha * 0.42})`);
    grad.addColorStop(1, 'rgba(255, 190, 110, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, -c * ray.width);
    ctx.lineTo(len, 0);
    ctx.lineTo(0, c * ray.width);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export class StarFlare {
  /** y 默认对齐 shapes.js 里圣诞树星星的高度 */
  constructor({ y = 1.48 } = {}) {
    this.texture = makeFlareTexture();
    this.material = new THREE.SpriteMaterial({
      map: this.texture,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      opacity: 0,
    });
    this.sprite = new THREE.Sprite(this.material);
    this.sprite.position.set(0, y, 0.05);
    this.sprite.scale.set(1.5, 1.5, 1);
    this.sprite.visible = false;

    this._target = 0;
    this._opacity = 0;
    this._rotation = 0;
  }

  setActive(on) {
    this._target = on ? 1 : 0;
  }

  update(dt, elapsed) {
    const k = 1 - Math.exp(-dt * 2.6);
    this._opacity += (this._target - this._opacity) * k;

    const visible = this._opacity > 0.01;
    this.sprite.visible = visible;
    if (!visible) return;

    // 缓慢自转
    this._rotation += dt * 0.5;
    this.material.rotation = this._rotation;

    // 呼吸：亮度与尺寸一起起伏
    const pulse = 0.76 + Math.sin(elapsed * 2.3) * 0.24;
    this.material.opacity = this._opacity * pulse;
    const scale = 1.35 + Math.sin(elapsed * 1.6) * 0.09;
    this.sprite.scale.set(scale, scale, 1);
  }

  dispose() {
    this.texture.dispose();
    this.material.dispose();
    this.sprite.parent?.remove(this.sprite);
  }
}