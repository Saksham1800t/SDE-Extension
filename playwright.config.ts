import { defineConfig } from '@playwright/test';

// Extensions need launchPersistentContext; fixtures in tests/e2e/fixtures.ts load dist/.
export default defineConfig({
  testDir: 'tests',
  projects: [
    { name: 'e2e', testDir: 'tests/e2e' },
    { name: 'stress', testDir: 'tests/stress', timeout: 180_000 },
    { name: 'eval', testDir: 'tests/eval', timeout: 120_000 },
    { name: 'store', testDir: 'tests/store', timeout: 120_000 },
    { name: 'bench', testDir: 'tests/bench', timeout: 120_000 },
  ],
  workers: 1,
});
