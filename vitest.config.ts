import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['tests/analyzers/**/*.test.ts', 'src/**/*.test.ts'], environment: 'node' },
});
