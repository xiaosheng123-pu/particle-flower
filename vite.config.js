import { defineConfig } from 'vite';

// base: './' 让打包产物可以放在任意子路径（Netlify / GitHub Pages 都能直接用）
export default defineConfig({
  base: './',
  server: {
    host: true,      // 允许局域网手机访问：http://<你的IPv4>:5173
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