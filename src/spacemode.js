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
  uniform float uScene;   // 0=行星 1=星云 2=地球（可跨整数滑到 3）
  uniform float uZoom;    // 行星 / 地球的缩放
  uniform float uSpin;    // 星球自转角
  uniform float uBoom;    // 爆炸进度 0..1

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
  /* ---------------- 爆炸：把球面切成碎片，沿径向炸开 ---------------- */
  /**
   * 返回「采样点」和「是否落在碎片内」。
   * 用网格切块，每块按自己的随机量沿径向飞出，块与块之间留缝，
   * 于是看起来像星球碎了而不是简单放大。
   */
  vec2 shatter(vec2 p, float R, float boom, out float cover, out float fade) {
    cover = 1.0;
    fade = 1.0;
    if (boom <= 0.002) return p;

    float cell = R * 0.17;
    vec2 g = p / cell;
    vec2 id = floor(g);
    vec2 f = fract(g) - 0.5;

    float h1 = hash21(id);
    float h2 = hash21(id + 17.0);
    float h3 = hash21(id + 43.0);

    // 碎片之间的缝：越炸越松，每块缝宽不同，避免整齐的网格感
    float half_ = 0.5 - (0.08 + 0.22 * h3) * boom;
    cover = (abs(f.x) < half_ && abs(f.y) < half_) ? 1.0 : 0.0;

    // 越靠外越淡：碎片飞到边缘就消失，不会糊满整屏
    fade = 1.0 - smoothstep(R * 1.25, R * 2.9, length(p));

    vec2 dir = normalize(p + vec2(1e-5));
    float dist = boom * (0.05 + h1 * 0.55) * R * 1.5;
    vec2 drift = vec2(cos(h2 * 6.2831), sin(h2 * 6.2831)) * boom * R * 0.22;
    // 再让碎片各自微微旋转
    float ang = (h3 - 0.5) * boom * 1.6;
    vec2 local = f * cell;
    vec2 rot = vec2(local.x * cos(ang) - local.y * sin(ang),
                    local.x * sin(ang) + local.y * cos(ang));

    return p - dir * dist - drift + rot;
  }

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
    float R = 0.19 * uZoom;
    float r = length(p);

    // 爆炸时把球面切成碎片采样
    float cover;
    float fade;
    vec2 sp = shatter(p, R, uBoom, cover, fade);
    float sr = length(sp);

    // 外层辉光
    col += vec3(1.0, 0.52, 0.26) * exp(-abs(r - R) * 34.0) * 0.22 * (1.0 - uBoom);

    // 冲击波：一圈向外扩张的光环
    col += vec3(1.0, 0.78, 0.5) * exp(-abs(r - R * (1.0 + uBoom * 3.2)) * 26.0) * uBoom * 1.4;

    // 行星环：以行星半径为单位的椭圆，压扁 0.34
    vec2 q = vec2(p.x, p.y / 0.34);
    float rr = length(q) / R;
    float ringMask = smoothstep(1.42, 1.52, rr) * (1.0 - smoothstep(2.02, 2.14, rr));
    // 少量宽环带，避免高频条纹在屏幕上摩尔纹化
    float bands = 0.55 + 0.45 * (0.5 + 0.5 * sin(rr * 6.2 + 1.0));
    bands *= 0.78 + 0.22 * (0.5 + 0.5 * sin(rr * 15.0 + 2.0));
    float gap = 1.0 - 0.85 * smoothstep(0.0, 0.05, abs(rr - 1.86)); // 卡西尼缝
    float ringA = ringMask * bands * gap * 1.35 * (1.0 - uBoom * 0.7);
    vec3 ringCol = vec3(0.95, 0.86, 0.72);

    bool inDisc = sr < R && cover > 0.5;
    bool front = p.y > 0.0;

    // 环的背面
    if (!front && r > R) col += ringCol * ringA;

    // 行星本体
    if (inDisc) {
      float z = sqrt(max(0.0, 1.0 - (sr / R) * (sr / R)));
      vec3 n = vec3(sp / R, z);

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

      // 爆炸时碎片整体提亮一点，像被炸开的岩浆
      c *= (1.0 + uBoom * 0.55) * fade;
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

  /* ---------------- 地球 ---------------- */
  vec3 earthScene(vec2 uv, float t) {
    vec3 col = vec3(0.004, 0.006, 0.014);

    // 背景星 + 一点冷色星云
    col += vec3(1.0) * starLayer(uv, 58.0, 0.05) * 0.9;
    col += vec3(0.85, 0.9, 1.0) * starLayer(uv + 2.0, 112.0, 0.028) * 0.5;
    float neb = fbm(uv * 1.9 + 5.0);
    col += vec3(0.05, 0.08, 0.16) * pow(neb, 2.4) * 1.3;

    vec2 p = uv;
    float R = 0.30 * uZoom;
    float r = length(p);

    // 爆炸：球面切碎片
    float cover;
    float fade;
    vec2 sp = shatter(p, R, uBoom, cover, fade);
    float sr = length(sp);

    // 大气外辉光
    col += vec3(0.34, 0.60, 1.0) * exp(-abs(r - R) * 24.0) * 0.65 * (1.0 - uBoom * 0.8);

    // 爆炸冲击波（偏蓝，因为地球大气是蓝色）
    col += vec3(0.55, 0.78, 1.0) * exp(-abs(r - R * (1.0 + uBoom * 3.0)) * 24.0) * uBoom * 1.6;

    if (sr < R && cover > 0.5) {
      float z = sqrt(max(0.0, 1.0 - (sr / R) * (sr / R)));
      vec3 n = vec3(sp / R, z);

      // 球面坐标（经度跟着 uSpin 转）
      float lon = atan(n.x, n.z) + uSpin;
      float lat = asin(clamp(n.y, -1.0, 1.0));
      vec2 sph = vec2(lon, lat);

      // 大陆
      float landN = fbm(sph * vec2(1.7, 2.3) + 3.0);
      float land = smoothstep(0.50, 0.56, landN);

      // 海洋（深浅）+ 陆地（绿 / 土黄）
      float ocean = fbm(sph * vec2(2.6, 3.2) + 8.0);
      vec3 sea = mix(vec3(0.02, 0.08, 0.22), vec3(0.05, 0.20, 0.42), ocean);
      float groundN = fbm(sph * 5.5 + 1.0);
      vec3 ground = mix(vec3(0.14, 0.28, 0.11), vec3(0.46, 0.40, 0.22), groundN);
      vec3 surface = mix(sea, ground, land);

      // 云层（慢慢飘）
      float cloudN = fbm(sph * vec2(2.9, 3.7) + vec2(t * 0.018, 0.0) + 21.0);
      float cloud = smoothstep(0.54, 0.70, cloudN);
      surface = mix(surface, vec3(0.93, 0.95, 0.99), cloud * 0.88);

      // 光照
      vec3 L = normalize(vec3(-0.52, 0.34, 0.78));
      float diff = max(dot(n, L), 0.0);
      float night = smoothstep(0.12, -0.12, dot(n, L));
      surface *= 0.04 + 1.30 * pow(diff, 0.88);

      // 海面高光
      float spec = pow(max(dot(reflect(-L, n), vec3(0.0, 0.0, 1.0)), 0.0), 46.0);
      surface += vec3(0.78, 0.88, 1.0) * spec * (1.0 - land) * (1.0 - cloud) * 0.75;

      // 夜面城市灯光
      float lights = step(0.74, fbm(sph * 15.0 + 4.0)) * land * night;
      surface += vec3(1.0, 0.84, 0.52) * lights * 0.9;

      // 边缘大气
      surface += vec3(0.36, 0.63, 1.0) * pow(1.0 - z, 3.0) * 0.75;

      // 爆炸时整体提亮，像被撕开的星球
      surface *= (1.0 + uBoom * 0.45) * fade;

      col = surface;
    }

    // 一圈很细的大气弧
    col += vec3(0.42, 0.66, 1.0) * smoothstep(0.018, 0.0, abs(r - R * 1.03)) * 0.28;

    return col;
  }

  void main() {
    vec2 uv = (vUv - 0.5) * vec2(uRes.x / uRes.y, 1.0);
    uv += uOffset;

    float s = uScene;
    vec3 col;
    if (s < 1.0) {
      col = mix(planetScene(uv, uTime), nebulaScene(uv, uTime), s);
    } else if (s < 2.0) {
      col = mix(nebulaScene(uv, uTime), earthScene(uv, uTime), s - 1.0);
    } else {
      col = mix(earthScene(uv, uTime), planetScene(uv, uTime), s - 2.0);
    }

    // 场景切换时压暗一下，避免两个场景叠在一起糊成一团
    float f = fract(clamp(s, 0.0, 3.0));
    col *= 1.0 - 0.42 * sin(3.14159 * f);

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
        uZoom: { value: 1 },
        uSpin: { value: 0 },
        uBoom: { value: 0 },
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

    // 场景轮换：0 行星 → 1 星云 → 2 地球 → 回到行星
    this.sceneIndex = 0;
    this._sceneMix = 0; // 连续值，0..3
    this._sceneTarget = 0; // 单调递增，切换时 +1
    this._sceneTimer = 0;
    this._manualHold = 0;

    // 缩放 / 自转
    this._zoom = 1;
    this._zoomTarget = 1;
    this._spin = 0;

    // 爆炸动画：-1 = 未触发，>=0 表示计时中
    this._boom = 0;
    this._boomT = -1;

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

  /** 切换下一个场景（行星 → 星云 → 地球） */
  nextScene() {
    if (!this.active) return;
    this._sceneTarget += 1;
    this.sceneIndex = Math.round(this._sceneTarget) % 3;
    this._sceneTimer = 0;
    this._manualHold = 14; // 手动切换后 14 秒内不要自动切
  }

  /** 滚轮 / 手势缩放 */
  addZoom(delta) {
    this._zoomTarget = Math.min(2.4, Math.max(0.6, this._zoomTarget + delta));
  }

  setZoomTarget(z) {
    this._zoomTarget = Math.min(2.4, Math.max(0.6, z));
  }

  /** 星球自转（经度偏移） */
  spinBy(radians) {
    this._spin += radians;
  }

  /** 触发爆炸：炸开 → 停一下 → 重新聚合 */
  triggerBoom() {
    if (!this.active) return false;
    this._boomT = 0;
    return true;
  }

  get boomProgress() {
    return this._boom;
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
    if (this._manualHold > 0) {
      this._manualHold -= dt;
    } else if (this._sceneTimer > 16) {
      this._sceneTarget += 1;
      this.sceneIndex = Math.round(this._sceneTarget) % 3;
      this._sceneTimer = 0;
    }

    this._sceneMix += (this._sceneTarget - this._sceneMix) * (1 - Math.exp(-dt * 1.1));
    // 走到一整圈就回绕，避免浮点精度越跑越差
    if (this._sceneMix > 2.999 && this._sceneTarget > 2.999) {
      this._sceneMix -= 3;
      this._sceneTarget -= 3;
    }

    // 缩放平滑
    this._zoom += (this._zoomTarget - this._zoom) * (1 - Math.exp(-dt * 5.0));

    // 爆炸曲线：0.14s 炸开 → 保持 1s → 1.7s 重新聚合
    if (this._boomT >= 0) {
      this._boomT += dt;
      const T = this._boomT;
      if (T < 0.14) this._boom = T / 0.14;
      else if (T < 1.15) this._boom = 1;
      else this._boom = Math.max(0, 1 - (T - 1.15) / 1.7);
      if (T > 2.9) {
        this._boomT = -1;
        this._boom = 0;
      }
    }

    this.material.uniforms.uBoom.value = this._boom;
    this.material.uniforms.uScene.value = this._sceneMix;
    this.material.uniforms.uZoom.value = this._zoom;
    this.material.uniforms.uSpin.value = this._spin;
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