import { defineConfig } from 'vite';

// 前端根目录是 src/client；开发时由游戏服务器以中间件方式挂载 Vite（单进程、单端口）。
export default defineConfig({
  root: 'src/client',
  publicDir: false,
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    chunkSizeWarningLimit: 1200,
  },
});
