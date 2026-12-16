/**
 * snow.js
 * ---------------------------------------------------------------
 * 圣诞树下雪的粒子层：独立于粒子花的一层 Points，GPU 里算下落，
 * 只在「圣诞树」形态时淡入，切走就淡出，平时零开销（visible=false）。
 *
 * 之所以不放在 flower.spin 里：雪花不该跟着花朵一起自转 / 缩放。
 */

import * as THREE from 'three';

const COUNT = 1100;
const AREA_X = 9; // 横向范围 ±9
const HEIGHT = 16; // 下落总高度
const BASE_Y = -8; // 起点高度

const VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform float uOpacity;

  attribute float aSeed;
  varying float vAlpha;

  void main() {
    vec3 p = position;

    // 垂直循环下落：mod 让雪花落到底部后回到顶部
    float speed = 0.45 + aSeed * 0.85;
    p.y = mod(p.y - uTime * speed, ${HEIGHT.toFixed(1)}) + ${BASE_Y.toFixed(1)};

    // 左右轻摆，像被风吹
    p.x += sin(uTime * 0.55 + aSeed * 23.0) * (0.16 + aSeed * 0.4);
    p.z += cos(uTime * 0.4 + aSeed * 17.0) * 0.25;

    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;

    float dist = max(-mv.z, 0.001);
    gl_PointSize = clamp((uSize * (0.5 + aSeed * 1.0)) / dist * uPixelRatio, 0.5, 18.0);

    // 近处清楚、远处淡，避免远处一片糊
    float depthFade = smoothstep(0.5, 4.0, dist) * (1.0 - smoothstep(10.0, 16.0, dist));
    vAlpha = uOpacity * depthFade * (0.35 + aSeed * 0.65);
  }
`;

const FRAGMENT_SHADER = /* glsl */ `
  varying float vAlpha;

  void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;

    float soft = 1.0 - d * 2.0;
    float core = pow(soft, 2.2);
    vec3 color = vec3(0.86, 0.93, 1.0) * (0.55 + core * 0.9);

    gl_FragColor = vec4(color, core * vAlpha);
  }
`;

export class Snowfall {
  constructor(scene, { count = COUNT } = {}) {
    const positions = new Float32Array(count * 3);
    const seeds = new Float32Array(count);

    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() * 2 - 1) * AREA_X;
      positions[i * 3 + 1] = Math.random() * HEIGHT;
      positions[i * 3 + 2] = (Math.random() * 2 - 1) * 4.5 - 1.0;
      seeds[i] = Math.random();
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), 30);

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSize: { value: 34 },
        uPixelRatio: { value: 1 },
        uOpacity: { value: 0 },
      },
      vertexShader: VERTEX_SHADER,
      fragmentShader: FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
    this.points.visible = false;
    scene.add(this.points);

    this._opacity = 0;
    this._target = 0;
  }

  setActive(on) {
    this._target = on ? 1 : 0;
  }

  setPixelRatio(ratio) {
    this.material.uniforms.uPixelRatio.value = ratio;
  }

  update(dt, elapsed) {
    const k = 1 - Math.exp(-dt * 2.2);
    this._opacity += (this._target - this._opacity) * k;

    const visible = this._opacity > 0.01;
    this.points.visible = visible;
    if (!visible) return;

    this.material.uniforms.uTime.value = elapsed;
    this.material.uniforms.uOpacity.value = this._opacity;
  }

  dispose() {
    this.points.geometry.dispose();
    this.material.dispose();
    this.points.parent?.remove(this.points);
  }
}