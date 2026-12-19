/**
 * spacemode.js
 * ---------------------------------------------------------------
 * 「星空模式」：一块全屏四边形 + 片元着色器，实时渲染
 *   0 = 带环的行星 + 星云背景
 *   1 = 螺旋星系
 * 两个场景之间自动淡切（也可以用空格键手动切）。
 *
 * 为什么用着色器而不是图片：
 *   - 不用下载几 MB 的图，首屏更快；
 *   - 行星的条纹、环的缝、星系的旋臂都是算出来的，放大不糊；
 *   - 可以跟着鼠标 / 手势做视差，和粒子模式的操作手感一致。
 */

import * as THREE from 'three';

const VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  precision highp float;

  varying vec2 vUv;
  uniform vec2  uRes;
  uniform float uTime;
  uniform vec2  uOffset;
  uniform float uFade;
  uniform float uScene;   // 0 = 行星，1 = 星系

  /* ---------------- 噪声 ---------------- */
  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.23);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * vnoise(p);
      p *= 2.03;
      a *= 0.5;
    }
    return v;
  }

  /* 一层星点：格子里放一颗随机偏移的亮星 */
  float starLayer(vec2 uv, float scale, float density) {
    vec2 g = floor(uv * scale);
    vec2 f = fract(uv * scale) - 0.5;
    if (hash21(g) < 1.0 - density) return 0.0;
    vec2 jit = vec2(hash21(g + 7.1), hash21(g + 13.7)) - 0.5;
    float d = length(f - jit * 0.7);
    float bright = 0.3 + 0.7 * hash21(g + 3.3);
    return smoothstep(0.075, 0.0, d) * bright;
  }

  /* ---------------- 行星 ---------------- */
  vec3 planetScene(vec2 uv, float t) {
    vec3 col = vec3(0.006, 0.008, 0.020);

    // 背景星云
    float neb = fbm(uv * 1.7 + vec2(t * 0.008, 0.0));
    col += vec3(0.10, 0.06, 0.17) * pow(neb, 2.2) * 1.8;
    col += vec3(0.15, 0.10, 0.06) * pow(fbm(uv * 3.1 - 2.0), 3.0) * 0.9;

    // 星星两层
    col += vec3(1.0) * starLayer(uv, 55.0, 0.055) * 0.95;
    col += vec3(0.82, 0.88, 1.0) * starLayer(uv + 3.7, 105.0, 0.03) * 0.55;

    vec2 p = uv - vec2(0.04, 0.02);
    float R = 0.19;
    float r = length(p);

    // 外层辉光
    col += vec3(1.0, 0.52, 0.26) * exp(-abs(r - R) * 34.0) * 0.22;

    // 行星环：以行星半径为单位的椭圆，压扁 0.34
    vec2 q = vec2(p.x, p.y / 0.34);
    float rr = length(q) / R;
    float ringMask = smoothstep(1.42, 1.52, rr) * (1.0 - smoothstep(2.02, 2.14, rr));
    // 少量宽环带，避免高频条纹在屏幕上摩尔纹化
    float bands = 0.55 + 0.45 * (0.5 + 0.5 * sin(rr * 6.2 + 1.0));
    bands *= 0.78 + 0.22 * (0.5 + 0.5 * sin(rr * 15.0 + 2.0));
    float gap = 1.0 - 0.85 * smoothstep(0.0, 0.05, abs(rr - 1.86)); // 卡西尼缝
    float ringA = ringMask * bands * gap * 1.35;
    vec3 ringCol = vec3(0.95, 0.86, 0.72);

    bool inDisc = r < R;
    bool front = p.y > 0.0;

    // 环的背面
    if (!front && !inDisc) col += ringCol * ringA;

    // 行星本体
    if (inDisc) {
      float z = sqrt(max(0.0, 1.0 - (r / R) * (r / R)));
      vec3 n = vec3(p / R, z);

      float lat = n.y;
      float turb = fbm(vec2(n.x * 2.2, lat * 6.0) + vec2(t * 0.02, 0.0));
      float band = 0.5 + 0.5 * sin(lat * 21.0 + turb * 4.2);
      vec3 c = mix(vec3(0.52, 0.30, 0.17), vec3(0.94, 0.82, 0.64), band);
      c *= 0.80 + 0.35 * fbm(vec2(n.x * 12.0, n.y * 12.0) + 5.0);

      // 侧上方打光，能看见晨昏线
      vec3 L = normalize(vec3(-0.78, 0.34, 0.52));
      float diff = max(dot(n, L), 0.0);
      float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 26.0);

      c *= 0.05 + 1.45 * pow(diff, 0.85);
      c += vec3(1.0, 0.95, 0.86) * spec * 0.14;
      c += vec3(1.0, 0.55, 0.28) * pow(1.0 - z, 3.6) * 0.60;

      col = c;
    }

    // 环的正面盖在行星上
    if (front) col += ringCol * ringA * (inDisc ? 0.9 : 1.0);

    // 行星投在环上的影子
    if (front && !inDisc) {
      float sx = p.x / R;
      float shadow = smoothstep(1.35, 0.2, abs(sx)) * smoothstep(2.0, 0.4, p.y / R);
      col *= 1.0 - 0.55 * shadow * ringMask;
    }

    return col;
  }

  /* ---------------- 星系 ---------------- */
  vec3 nebulaScene(vec2 uv, float t) {
    vec3 col = vec3(0.004, 0.005, 0.012);

    vec2 q = uv * 1.55 + vec2(0.0, 0.05);
    float n1 = fbm(q * 1.7 + vec2(0.0, t * 0.006));
    float n2 = fbm(q * 3.1 - 1.5 + n1 * 1.4);
    float cloud = smoothstep(0.34, 0.86, n2);

    // 紫 → 青 → 暖橙，三色混出星云的层次
    vec3 c1 = vec3(0.52, 0.18, 0.62);
    vec3 c2 = vec3(0.12, 0.48, 0.72);
    vec3 c3 = vec3(1.00, 0.52, 0.30);
    vec3 neb = mix(c1, c2, smoothstep(0.15, 0.85, n1));
    neb = mix(neb, c3, pow(smoothstep(0.55, 1.0, n2), 2.2));

    col += neb * cloud * 1.05;

    // 暗尘带：把云切出层次，不要一坨糊
    float dust = smoothstep(0.42, 0.72, fbm(q * 4.4 + 9.0));
    col *= 1.0 - dust * 0.55 * cloud;

    // 亮星 + 细碎星点
    col += vec3(1.0) * starLayer(uv, 70.0, 0.05) * 0.95;
    col += vec3(0.85, 0.9, 1.0) * starLayer(uv * 1.9 + 4.0, 140.0, 0.03) * 0.6;

    // 中心一点暖核
    col += vec3(1.0, 0.72, 0.45) * exp(-length(uv + vec2(0.16, 0.06)) * 4.5) * 0.22;

    return col;
  }

  void main() {
    vec2 uv = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
    uv += uOffset;

    vec3 planet = planetScene(uv, uTime);
    vec3 nebula = nebulaScene(uv, uTime);
    vec3 col = mix(planet, nebula, uScene);

    // 场景切换时压暗一下，避免行星和星云叠在一起糊成一团
    col *= 1.0 - 0.42 * sin(3.14159 * clamp(uScene, 0.0, 1.0));

    // 简易色调映射 + 轻微暗角
    col = min(col, vec3(2.2));
    col = col / (col + vec3(1.05));
    float vig = smoothstep(1.25, 0.35, length(vUv - 0.5));
    col *= mix(0.72, 1.0, vig);

    gl_FragColor = vec4(col, uFade);
    #include <colorspace_fragment>
  }
`;

export class SpaceMode {
  constructor(renderer) {
    this.renderer = renderer;
    this.scene = new THREE.Scene();
    this.camera = new THREE.Camera();

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uRes: { value: new THREE.Vector2(1, 1) },
        uTime: { value: 0 },
        uOffset: { value: new THREE.Vector2(0, 0) },
        uFade: { value: 0 },
        uScene: { value: 0 },
      },
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      transparent: true,
      depthTest: false,
      depthWrite: false,
    });

    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);

    this.active = false;
    this.fade = 0;
    this._fadeTarget = 0;

    // 场景自动轮换
    this.sceneIndex = 0; // 0 行星 1 星系
    this._sceneMix = 0;
    this._sceneTarget = 0;
    this._sceneTimer = 0;
    this._manualHold = 0;

    this._pointer = new THREE.Vector2(0, 0);
    this._pointerSmooth = new THREE.Vector2(0, 0);
  }

  setSize(width, height) {
    this.material.uniforms.uRes.value.set(width, height);
  }

  setActive(on) {
    this.active = !!on;
    this._fadeTarget = this.active ? 1 : 0;
    if (this.active) {
      this._sceneTimer = 0;
      this._sceneMix = this._sceneTarget = this.sceneIndex;
    }
  }

  toggle() {
    this.setActive(!this.active);
    return this.active;
  }

  /** 手动切换行星 / 星系（空格键或点击） */
  nextScene() {
    if (!this.active) return;
    this.sceneIndex = this.sceneIndex === 0 ? 1 : 0;
    this._sceneTarget = this.sceneIndex;
    this._sceneTimer = 0;
    this._manualHold = 12; // 手动切换后 12 秒内不要自动切
  }

  /** 指针归一化坐标（-1..1），用于视差 */
  setPointer(x, y) {
    this._pointer.set(x, y);
  }

  update(dt, elapsed) {
    const k = 1 - Math.exp(-dt * 3.2);
    this.fade += (this._fadeTarget - this.fade) * k;
    this.material.uniforms.uFade.value = this.fade;

    if (this.fade < 0.01) return;

    // 视差：缓慢跟随指针
    this._pointerSmooth.lerp(this._pointer, 1 - Math.exp(-dt * 2.4));
    this.material.uniforms.uOffset.value.set(
      this._pointerSmooth.x * 0.045,
      -this._pointerSmooth.y * 0.032
    );

    // 自动轮换场景
    this._sceneTimer += dt;
    if (this._manualHold > 0) this._manualHold -= dt;
    else if (this._sceneTimer > 14 && this._sceneTarget === this.sceneIndex) {
      this.sceneIndex = this.sceneIndex === 0 ? 1 : 0;
      this._sceneTarget = this.sceneIndex;
      this._sceneTimer = 0;
    }
    this._sceneMix += (this._sceneTarget - this._sceneMix) * (1 - Math.exp(-dt * 1.1));
    this.material.uniforms.uScene.value = this._sceneMix;
    this.material.uniforms.uTime.value = elapsed;
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}