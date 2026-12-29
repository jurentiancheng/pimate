import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// 后端地址通过环境变量配置（见 .env.example）：
//   VITE_PROXY_TARGET = 后端根地址，dev/preview 把 /api 反代过去（浏览器端无跨域问题）
//   VITE_API_BASE     = 可选：直接指定绝对地址（如生产环境 http://10.0.0.5:8000），为空则走代理
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const target = env.VITE_PROXY_TARGET || 'http://127.0.0.1:8000';
  const port = Number(env.VITE_PORT || 5173);

  // SSE 必须关闭代理侧缓冲，否则 text_delta 会整段到达
  const apiProxy = {
    '/api': {
      target,
      changeOrigin: true,
      configure: (proxy: { on: (event: string, fn: (res: { headers: Record<string, string> }) => void) => void }) => {
        proxy.on('proxyRes', (proxyRes) => {
          proxyRes.headers['cache-control'] = 'no-cache';
        });
      },
    },
  };

  return {
    plugins: [react()],
    server: {
      host: '127.0.0.1',
      port,
      strictPort: false,
      proxy: apiProxy,
    },
    // 走查按 docs/design/04_ui_ux_design.md §7 用 build 产物（vite preview），同样要能打到 /api
    preview: {
      host: '127.0.0.1',
      port: Number(env.VITE_PREVIEW_PORT || 4173),
      strictPort: false,
      proxy: apiProxy,
    },
  };
});
