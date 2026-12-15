# 部署指南（第八阶段）

## ✅ 当前线上地址

**https://particle-flower-xiaosheng.netlify.app**

已实测：首页 200 / 标题正常、`/wasm/*.wasm` 返回 `application/wasm`、模型 7,819,105 字节、
https 下摄像头可授权并识别、照片彩蛋（`/photos/manifest.json` + 张开手掌弹图）正常，无控制台报错。

**部署方式：GitHub 自动部署（已连上）**

站点已连接仓库 `xiaosheng123-pu/particle-flower`，分支 `main`：

```powershell
git add -A
git commit -m "改了什么"
git push
```

推送后 Netlify 自动构建（`npm run build` → `dist`，Node 20），1–2 分钟后上线，网址不变。

> 网络提示：这台机器走 Clash 时，`git push` 若报 `Failed to connect` / `Connection was reset`，
> 可临时加代理：`git -c http.proxy=http://127.0.0.1:7890 push origin main`；
> 代理关掉时直接 `git push` 即可。两种方式视当时网络二选一。

> 备选：也可以 `npm.cmd run build` 后把 `particle-flower-dist.zip` 拖到站点的 **Deploys** 页面覆盖发布
> （拖到 `app.netlify.com/drop` 会新建站点，不是更新）。

---

这个项目是纯静态站点（Vite 打包成 `dist/`），可以放在任何静态托管上。下面两条路径任选：

- **A. Netlify Drop 拖拽部署**：30 秒拿到公开网址，不需要 GitHub；
- **B. GitHub + Netlify 自动部署**：以后 `git push` 就自动重新发布（推荐长期用）。

---

## 0. 先确认本地构建没问题

```powershell
cd E:\工作区\particle-flower
npm.cmd run build
```

产物在 `dist/`，约 22.4 MB：

| 文件 | 大小 | 说明 |
| --- | --- | --- |
| `wasm/vision_wasm_internal.wasm` | 14.0 MB | MediaPipe 运行时，**只有点“开启摄像头”时才下载** |
| `models/hand_landmarker.task` | 7.5 MB | 手部模型，同样按需下载 |
| `assets/index-*.js` | 0.65 MB | 页面逻辑（gzip 177 KB） |
| `assets/index-*.css` | 10 KB | 样式 |

> 首次打开页面只加载 ~180 KB（gzip），摄像头相关资源是**点按钮时才拉**，所以不会拖慢首屏。

我已经把构建好的 `dist/` 打成了压缩包：`E:\工作区\particle-flower-dist.zip`（9.8 MB）。

---

## A. Netlify Drop（最快）

1. 打开 <https://app.netlify.com/drop>
2. 把 **`dist` 文件夹**（或 `particle-flower-dist.zip`）直接拖进页面
3. 等 10–30 秒，页面会给出一个网址，例如 `https://silver-lily-1a2b3c.netlify.app`
4. 点 **Site configuration → Change site name** 可以改成 `https://particle-flower-你的名字.netlify.app`

限制：这种方式**不会自动更新**。以后改了代码，要重新 `npm run build` 再拖一次。

---

## B. GitHub + Netlify 自动部署（推荐）

### B1. 在 GitHub 建仓库

1. 登录 <https://github.com> → 右上角 **+** → **New repository**
2. Repository name 填 `particle-flower`
3. 选 **Public**（私有也可以，Netlify 能授权）
4. **不要**勾选 "Add a README file" / ".gitignore" / "license"（本地已经有内容）
5. 点 **Create repository**

### B2. 本地推上去

仓库已经在本地初始化并提交过了（分支 `main`，提交 `02696d2`）。只需加远端并推送：

```powershell
cd E:\工作区\particle-flower
git remote add origin https://github.com/<你的GitHub用户名>/particle-flower.git
git push -u origin main
```

首次推送会弹出登录窗口（浏览器授权），或者在 GitHub **Settings → Developer settings → Personal access tokens** 生成一个 token，把 token 当密码用。

> 如果 `git` 命令找不到，用完整路径：`F:\机器学习课设\Git\cmd\git.exe`，或先执行
> `$env:PATH = "F:\机器学习课设\Git\cmd;$env:PATH"`

### B3. Netlify 连接仓库

1. 登录 <https://app.netlify.com>
2. **Add new site → Import an existing project**
3. 选 **GitHub**，授权后选中 `particle-flower` 仓库
4. 构建设置会自动读取仓库里的 `netlify.toml`：
   - Build command：`npm run build`
   - Publish directory：`dist`
   - Node 版本：20
5. 点 **Deploy site**

1–2 分钟后得到网址，例如 `https://particle-flower.netlify.app`。

之后每次：

```powershell
git add -A
git commit -m "改了什么"
git push
```

Netlify 会自动重新构建并发布，不需要手动拖文件。

---

## 部署后要确认的几件事

| 检查项 | 预期 |
| --- | --- |
| 打开网址 | 黑色背景 + 粒子花，60fps 左右 |
| 点 **开启摄像头** | 浏览器弹权限 → 允许 → 右下角出现预览 + 骨架 |
| HUD 的 `QUALITY` | 独显机器显示「高」、3 万粒子；核显/手机显示「中/低」 |
| 网址协议 | **必须是 https**（Netlify 自动提供），http 下浏览器直接禁用摄像头 |
| 手机访问 | 同网址手机打开即可；竖屏会自动拉远镜头、工具栏变成图标模式 |
| 分享 | 把网址发给别人，对方点“开启摄像头”用的是**他自己的**摄像头，画面只在他本地处理 |

### 常见问题

**构建失败**
- 看 Netlify 的 deploy log；多数是 Node 版本问题，`netlify.toml` 里已固定 `NODE_VERSION = "20"`。
- 如果提示 `Cannot find module 'vite'`，说明 `vite` 被当成生产依赖忽略了 —— 本项目它放在 `devDependencies`，Netlify 默认会安装，无需处理。

**页面能打开但白屏**
- 打开 F12 Console 看报错。若是资源 404，检查 `vite.config.js` 里 `base: './'` 是否被改动。

**摄像头没反应**
- 地址必须是 https；
- 浏览器地址栏左侧的相机图标 → 允许；
- 检查笔记本摄像头的物理拨片 / `Fn+F8`、`Fn+F9` 隐私开关（本项目会自动提示“画面几乎全黑”）。

**首次点摄像头要等几秒**
- 正常：要下载 14 MB WASM + 7.5 MB 模型，之后浏览器会缓存。

**想换域名**
- Netlify：**Domain settings → Add a domain**，按提示改 DNS 即可（自带 https 证书）。

---

## 一句话总结

- 想马上有个网址：**Netlify Drop 拖 `dist` 或 `particle-flower-dist.zip`**；
- 想长期维护：**GitHub 建仓库 → push → Netlify 导入仓库**，之后 `git push` 即发布。