/**
 * scripts/copy-wasm.mjs
 * ---------------------------------------------------------------
 * 把 @mediapipe/tasks-vision 的 WASM 运行时复制到 public/wasm，
 * 让页面从自己的域名加载，不依赖任何 CDN（离线 / Netlify 都能跑）。
 *
 * 由 package.json 的 predev / prebuild 自动调用：
 *   npm run dev   → 先执行本脚本
 *   npm run build → 先执行本脚本
 */

import { copyFile, mkdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const srcDir = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const outDir = join(root, 'public', 'wasm');

// 只需要非 module 版本（FilesetResolver.forVisionTasks 默认加载这两个）
const FILES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'];

async function sizeOf(path) {
  try {
    return (await stat(path)).size;
  } catch {
    return -1;
  }
}

await mkdir(outDir, { recursive: true });

let copied = 0;
for (const name of FILES) {
  const from = join(srcDir, name);
  const to = join(outDir, name);
  const [a, b] = await Promise.all([sizeOf(from), sizeOf(to)]);
  if (a <= 0) {
    console.warn(`[copy-wasm] 缺少 ${name}，请先执行 npm install`);
    continue;
  }
  if (a === b) continue; // 已是最新，跳过（避免每次启动都拷 15MB）
  await copyFile(from, to);
  copied += 1;
  console.log(`[copy-wasm] ${name} → public/wasm (${(a / 1048576).toFixed(1)} MB)`);
}

console.log(copied ? `[copy-wasm] 完成，复制 ${copied} 个文件` : '[copy-wasm] WASM 已就绪');