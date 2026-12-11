import { defineConfig } from 'vite';

const proxy = {
  '/ws': { target: `ws://127.0.0.1:${process.env.PORT || 8123}`, ws: true }
};

export default defineConfig({
  base: './',
  server: { proxy, strictPort: true },
  preview: { proxy, strictPort: true },
  test: { include: ['tests/unit/**/*.test.js'] }
});
