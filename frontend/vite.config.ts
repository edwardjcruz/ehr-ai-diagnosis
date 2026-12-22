import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig(({ command }) => ({
  plugins: [react()],
  // Django serves the built files from /static/.
  base: command === 'build' ? '/static/' : '/',
  server: { proxy: { '/api': 'http://localhost:8000' } },
  test: { environment: 'jsdom' },
}));
