import { defineConfig } from '@playwright/test';

// Extensions need launchPersistentContext; fixtures in tests/e2e/fixtures.ts load dist/.
export default defineConfig({
  testDir: 'tests',
  projects: [
    { name: 'e2e', testDir: 'tests/e2e' },
    // The same tests in Microsoft Edge (v0.3 exit: Chrome and Edge matrix). Branded Chrome has ignored --load-extension since version 137, so the
    // other half of the matrix is the Chromium build that Chrome is made from, which is the project above.
    { name: 'e2e-edge', testDir: 'tests/e2e', use: { channel: 'msedge' } },
    { name: 'stress', testDir: 'tests/stress', timeout: 180_000 },
    { name: 'eval', testDir: 'tests/eval', timeout: 120_000 },
    { name: 'store', testDir: 'tests/store', timeout: 120_000 },
    { name: 'bench', testDir: 'tests/bench', timeout: 120_000 },
  ],
  workers: 1,
});
