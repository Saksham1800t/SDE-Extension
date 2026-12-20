import { test, expect } from './fixtures';

// The Chrome and Edge matrix (PLAN v0.3 exit) runs every e2e test twice, once per project. This makes sure each project really is the
// browser it says it is, so a mistake in the setup cannot make the matrix run one browser twice.
test('the project runs the browser it is named for', async ({ context }, testInfo) => {
  const page = await context.newPage();
  const agent = await page.evaluate(() => navigator.userAgent);
  if (testInfo.project.name === 'e2e-edge') expect(agent).toContain(' Edg/');
  else expect(agent).not.toContain(' Edg/');
  await page.close();
});
