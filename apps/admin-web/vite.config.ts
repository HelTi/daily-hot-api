import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

/**
 * Nest 端地址。
 *
 * 代理目标只从进程环境变量取，**不**读取仓库根的 `.env`：那是服务端配置
 * （含密钥），前端构建过程不应该把它载入。端口不是默认 6689 时这样启动：
 *
 *   ADMIN_API_TARGET=http://127.0.0.1:6688 pnpm run dev:admin
 */
const apiTarget =
  process.env.ADMIN_API_TARGET?.trim() || 'http://127.0.0.1:6689';

export default defineConfig({
  base: '/admin/',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5173,
    strictPort: true,
    // 保留浏览器发来的 Origin：服务端的 Origin 白名单据此校验，代理不能改写它。
    proxy: {
      '/api/admin': { target: apiTarget, changeOrigin: false },
      '/api/history': { target: apiTarget, changeOrigin: false },
      '/hot-lists/all': { target: apiTarget, changeOrigin: false },
    },
  },
});
