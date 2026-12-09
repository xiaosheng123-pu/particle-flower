import { defineConfig } from 'vite';
import { regeneratePhotosManifest } from './scripts/photos-manifest.mjs';

/**
 * 开发时监听 public/photos/：增删图片后自动重写 manifest.json，
 * 免去手动跑脚本或重启 dev server。
 */
function photosManifestPlugin() {
  let timer = null;
  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(() => regeneratePhotosManifest(), 150);
  };

  return {
    name: 'photos-manifest',
    async buildStart() {
      await regeneratePhotosManifest();
    },
    configureServer(server) {
      server.watcher.on('add', (file) => {
        if (/photos[\\/].*\.(jpe?g|png|webp|avif|gif)$/i.test(file)) schedule();
      });
      server.watcher.on('unlink', (file) => {
        if (/photos[\\/].*\.(jpe?g|png|webp|avif|gif)$/i.test(file)) schedule();
      });
    },
  };
}

// base: './' 让打包产物可以放在任意子路径（Netlify / GitHub Pages 都能直接用）
export default defineConfig({
  base: './',
  plugins: [photosManifestPlugin()],
  server: {
    host: true, // 允许局域网手机访问：http://<你的IPv4>:5173
    port: 5173,
    strictPort: false,
    open: false,
  },
  preview: {
    host: true,
    port: 4173,
  },
  build: {
    target: 'es2020',
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
  },
});