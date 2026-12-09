/**
 * scripts/photos-manifest.mjs
 * ---------------------------------------------------------------
 * 扫描 public/photos/ 里的图片，生成 public/photos/manifest.json。
 * 静态站点没法“列目录”，所以把文件名清单提前生成好，
 * 前端只读这个 json —— 增删照片不用改任何代码。
 *
 * 由 package.json 的 predev / prebuild 调用；
 * vite.config.js 里的开发插件也会在增删图片时自动刷新清单。
 */

import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
export const PHOTO_DIR = join(root, 'public', 'photos');
const MANIFEST = join(PHOTO_DIR, 'manifest.json');

const EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp', '.avif', '.gif']);

/** 重新生成清单，返回收录的照片数量 */
export async function regeneratePhotosManifest() {
  let files = [];
  try {
    const entries = await readdir(PHOTO_DIR, { withFileTypes: true });
    files = entries
      .filter((e) => e.isFile() && EXTS.has(extname(e.name).toLowerCase()))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, 'zh-CN'));
  } catch {
    files = [];
  }

  const next = JSON.stringify(
    { generatedAt: new Date().toISOString(), count: files.length, files },
    null,
    2
  );

  // 内容没变就不写，免得开发时触发无意义的刷新
  let prev = '';
  try {
    prev = await readFile(MANIFEST, 'utf8');
  } catch {
    prev = '';
  }
  if (prev.trim() !== next.trim()) {
    await writeFile(MANIFEST, next, 'utf8');
  }

  return files.length;
}

// 直接执行时打印结果（npm run 的 pre 钩子就是这么调用的）
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const n = await regeneratePhotosManifest();
  console.log(`[photos] 清单已更新：${n} 张照片 → public/photos/manifest.json`);
  if (n === 0) {
    console.log('[photos] 把图片放进 public/photos/ 即可自动收录（jpg/png/webp/avif/gif）');
  }
}