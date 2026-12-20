import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/tests/**/*.test.ts'],
    environment: 'node',
    coverage: {
      provider: 'v8',
      include: ['packages/fog-core/src/**/*.ts'],
      exclude: ['packages/fog-core/src/index.ts'],
      reporter: ['text', 'json-summary', 'html'],
      thresholds: {
        lines: 95
      }
    }
  }
});
