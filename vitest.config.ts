import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const alias = { '@': new URL('./src', import.meta.url).pathname };

export default defineConfig({
  test: {
    projects: [
      { plugins: [react()], resolve: { alias }, test: { name: 'ui', include: ['tests/ui/**'], environment: 'jsdom' } },
      {
        resolve: { alias },
        test: {
          name: 'server',
          include: ['tests/server/**/*.test.ts'],
          globalSetup: 'tests/server/database.ts',
          setupFiles: 'tests/server/setup.ts',
          // The tests share one database.
          fileParallelism: false,
        },
      },
    ],
  },
});
