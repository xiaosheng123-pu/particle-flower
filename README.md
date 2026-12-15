# PARTICLE FLOWER

手势控制的 3D 粒子花 · Three.js + MediaPipe Hands

纯黑背景的沉浸式粒子艺术网页：3 万颗发光粒子组成的花，支持摄像头手势控制、六种形态平滑变形、四套配色、三档粒子数、背景氛围音，并按设备性能自动适配画质。

## 在线演示

**https://particle-flower-xiaosheng.netlify.app**

Netlify 托管，https 环境，手机/电脑打开即用（摄像头画面只在访问者本机处理）。

> 当前进度：**第八阶段（已完成，已上线）**
>
> 1. 3D 粒子花（分层花瓣、漂浮、闪烁、花心光效、自转、呼吸）
> 2. 花瓣开合、扩散 / 聚合、鼠标跟随 / 拖拽旋转
> 3. MediaPipe Hands 本地识别 + 摄像头预览与骨架
> 4. 手势：握拳 / 张手 / 移动 / 旋转 / 双手缩放
> 5. 六种形态平滑变形
> 6. 完整工具栏（摄像头 / 粒子数 / 配色 / 音乐 / 全屏）+ 手机排版
> 7. 性能分级与自动降级、显存/内存检查、GPU 上下文保护
> 8. 生产构建 + Netlify 部署上线

---

## 快速开始

### Windows：双击 `start.bat`（推荐）

便携版 Node.js 已就位（`E:\工作区\tools\node`，v26.14.0 LTS，无需管理员权限）：

1. 双击 `particle-flower\start.bat`；
2. 浏览器打开 <http://localhost:5173>。

> **不要直接双击 `index.html`**（`import 'three'` / `import './style.css'` 必须经 Vite 编译）。
> PowerShell 执行策略为 Restricted，请用 `start.bat` 或 `npm.cmd run dev`。

```bash
cd particle-flower
npm install
npm run dev      # 开发
npm run build    # 打包到 dist/
```

## 性能设计（第七阶段）

### 1. 开屏分级

`src/performance.js` 用 GPU 型号、CPU 核心数、内存、是否移动端打分：

| 档位 | 像素比上限 | 粒子数 | 识别帧率 |
| --- | --- | --- | --- |
| high | 2.0 | 30000 | 15 fps |
| mid | 1.5 | 30000 | 12 fps |
| low | 1.0 | 10000 | 8 fps（点尺寸 ×0.85） |

软件渲染（SwiftShader / llvmpipe）直接判低档。网址加 `?tier=high|mid|low` 可强制指定。

### 2. 运行时看门狗

每 1.5 秒统计一次真实帧率（预热 2.5 秒）：

- 连续 2 个窗口 **< 45fps** → 降一档（先降像素比与点尺寸，再压粒子数到 1 万、识别降到 8fps），并弹提示；
- 降档后连续 8 个窗口 **> 57fps** → 回升一档（只回升一次，防止阈值附近抖动），粒子数恢复成用户自己选的那档。

### 3. 其他保障

- 单次 draw call 渲染全部粒子（实测 `drawCalls: 2`，另 1 个是花心光晕 sprite）；
- 骨架重绘改到识别回调里（15fps），不再按 60fps 画 canvas；
- 手势输出对象复用，每帧零分配；
- 骨架坐标计算去掉临时数组分配；
- 切后台暂停渲染；`webglcontextlost` / 恢复时给出提示而不是白屏；
- 页面关闭 / 热更新时 `dispose()` 几何体、材质、纹理。

### 4. 实测数据

```
压力测试（3 轮 × 6 形态 × 配色 / 粒子数切换）：
  before  : geometries=2  textures=1  heap=9.1MB
  round 3 : geometries=2  textures=1  heap=41.5MB（未 GC）
  强制 GC : heap 8.2MB  ← 回到基线，无泄漏

降级阶梯（注入 30fps 帧时间）：
  step 0 → 2：粒子 30000 → 10000，识别 15 → 8fps，质量 高 → 低
  再注入 60fps：step 2 → 1，粒子恢复 30000，识别 12fps，质量 中
```

调试：控制台执行 `__perf.info()` 可看到档位、GPU、帧率、像素比、绘制次数、几何体与纹理数。

## 界面与操作

| 控件 | 功能 |
| --- | --- |
| ◎ 开启摄像头 | 一键开关；加载中显示「启动中」 |
| 10K / 30K / 50K | 粒子数三档，保持当前形态 |
| 四个色点 | 玫瑰 / 极光 / 鎏金 / 冰晶 |
| ◫ 照片 | 照片彩蛋开关（默认关，见下节） |
| ♪ 音乐 | 背景氛围音（默认关，Web Audio 合成，无音频文件） |
| ⛶ 全屏 | Fullscreen API |
| 形态胶囊 | 花朵 / 圣诞树 / 爱心 / 星球 / 银河 / 球体 / 烟花 |
| 鼠标 | 跟随、拖动旋转、滚轮扩散、双击复位 |

## 照片彩蛋（可选功能）

**对着镜头比一个 OK 手势 👌，随机弹出 `public/photos/` 里的一张照片**：金色相框 + 星星背景 + 周围漂浮一圈照片气泡，几秒后自动淡出。

### 怎么用

1. 点工具栏 **◫ 照片** 开启（再点关闭）；
2. 开启后**比出 OK 手势**（拇指与食指捏成圈、其余三指自然伸开）→ 弹一张；松开再比 → 换一张；
3. 点击背景 / 按 `Esc` / 点右上角 `×` 关闭；
4. 没有摄像头时按 **`P`** 可以手动预览一张。

> 判定逻辑在 `src/gestures.js`：用「拇指尖到食指尖的距离 ÷ 掌长」判断捏合，
> 进入阈值 0.34、退出阈值 0.48（滞回，避免抖一下就误触发），
> 同时要求中指/无名指/小指伸直度 > 0.5，所以普通握拳、张手都不会误弹。

### 怎么增删照片

把图片（`jpg` / `jpeg` / `png` / `webp` / `avif` / `gif`）丢进：

```
public/photos/
```

然后：

```powershell
npm.cmd run build     # 打包时会自动重建清单
```

- 开发模式下（`npm run dev`）**保存/删除文件即自动刷新清单**，不用重启；
- 想手动重建清单：`npm.cmd run photos`；
- `public/photos/manifest.json` 是自动生成的，**不要手改**；
- 目前放了 3 张 `demo-*.jpg` 占位图，删掉换成你自己的照片即可。

### 可调参数（`src/config.js` → `photos`）

| 参数 | 默认 | 说明 |
| --- | --- | --- |
| `holdMs` | 9000 | 自动消失时间，`0` 表示一直显示直到手动关闭 |
| `cooldownMs` | 1500 | 两次弹出最短间隔 |
| `bubbles` | 7 | 相框周围漂浮的照片气泡数量 |

实现要点：`src/photos.js` 在开关关闭时完全不参与渲染与事件；触发用「上膛」状态机——比一次 OK 只弹一张，手势解除后才会再次上膛。叠化不模糊背景（只压暗），相框是 CSS 金色渐变 + 内描边，气泡位置从 8 个站位里随机取。

## 手势控制

| 手势 | 效果 |
| --- | --- |
| 握拳 | 粒子聚合、花瓣合拢 |
| 张手 | 粒子爆散、花瓣打开 |
| 手指逐渐开合 | 扩散量连续变化 |
| 掌心移动 | 花跟随移动 |
| 手掌倾斜 | 花朵自转 |
| 双手靠近 / 分开 | 整体缩放 |
| **OK 手势** | 弹出随机照片（需先在工具栏开启「照片」） |

### 摄像头常见问题

| 现象 | 处理 |
| --- | --- |
| 预览全黑、HANDS 0 | 摄像头物理拨片 / `Fn+F8`、`Fn+F9` 隐私开关 / Lenovo Vantage |
| 权限被拒 | 地址栏相机图标 → 允许 |
| 设备被占用 | 关闭腾讯会议、微信视频 |
| 线上不可用 | 必须 **https** |

## 目录结构

```
particle-flower/
├── index.html            # 骨架 + HUD + 摄像头面板 + 控制坞
├── start.bat             # Windows 一键启动
├── package.json / vite.config.js / preview.png / README.md
├── scripts/copy-wasm.mjs # 复制 MediaPipe WASM
├── public/
│   ├── wasm/             # 自动生成（.gitignore）
│   └── models/hand_landmarker.task
└── src/
    ├── main.js           # 渲染循环、输入层、摄像头 UI、手势接线、工具栏、画质调度
    ├── style.css         # 沉浸式 HUD / 控制坞 / 移动端
    ├── particles.js      # 粒子几何 + 形态缓冲 + 着色器 + 阻尼 API
    ├── shapes.js         # 五个形态生成器
    ├── handTracking.js   # MediaPipe 封装 + 骨架 + 亮度探针
    ├── gestures.js       # 21 关键点 → 手势指标 → 平滑控制量
    ├── performance.js    # 设备分级 + 帧率看门狗
    ├── audio.js          # Web Audio 氛围音
    └── config.js         # 全局配置
```

## 下一阶段

第八阶段：部署 —— GitHub 上传、Netlify 部署流程、生成公开网址、手机与电脑访问验证。

## 已知说明

- 打包后 JS 约 652 KB（gzip 177 KB）；WASM 14 MB、模型 7.5 MB 首次加载后缓存。
- 无头浏览器里全屏会被拒绝、帧率也测不准（软件渲染的 rAF 仍按 60Hz 走），所以降级逻辑用注入帧时间的方式验证。
- 动态拖尾需要后期处理，会额外吃 GPU，暂不引入。