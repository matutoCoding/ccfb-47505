import { defineConfig } from 'vite';

export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5180,
  },
  preview: {
    host: '0.0.0.0',
    port: 5180,
  },
  build: {
    target: 'es2020',
    chunkSizeWarningLimit: 1600,
  },
  // 首次 dev 启动即预打包 three，避免首个页面请求时的依赖优化竞态
  optimizeDeps: {
    include: ['three', 'three/examples/jsm/controls/OrbitControls.js', 'three/examples/jsm/lines/Line2.js', 'three/examples/jsm/lines/LineMaterial.js', 'three/examples/jsm/lines/LineGeometry.js'],
  },
});
