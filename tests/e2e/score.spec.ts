import { test, expect } from './fixtures';
import { openPanel, openSite, scanViaUi } from './helpers';

const VIEW = { width: 800, height: 600 };

test('a clean page scores 100 and shows how the score was derived', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await expect(panel.getByTestId('score')).toHaveAttribute('data-score', '100');
  // Categories with nothing to check are shown as n/a, not as a perfect score
  await expect(panel.locator('[data-category="typography"]')).toHaveAttribute('data-category-score', '100');
  await expect(panel.locator('[data-category="color-token"]')).toHaveAttribute('data-category-score', 'n/a'); // no checks for it in this version
  await expect(panel.locator('[data-category="accessibility"]')).toHaveAttribute('data-category-score', '100'); // axe ran and found nothing
  await expect(panel.locator('[data-category="layout-responsive"]')).toHaveAttribute('data-category-score', '100');

  const explanation = panel.getByTestId('score-explanation');
  await expect(explanation).toBeHidden(); // folded until opened
  await panel.getByText('How this score was calculated').click();
  await expect(explanation).toContainText('color-token: not applicable on this page');
  await expect(explanation).toContainText('Final score: 100');
});

test('a critical layout issue caps the score at 80 and the issue states its impact', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-critical.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = await scanViaUi(panel);

  const score = Number(await panel.getByTestId('score').getAttribute('data-score'));
  expect(score).toBeLessThanOrEqual(80);
  expect(issues[0]!.text).toMatch(/Score impact: −\d+(\.\d)? points in layout-responsive/);
  await panel.getByText('How this score was calculated').click();
  await expect(panel.getByTestId('score-explanation')).toContainText('Cap 80: 1 critical layout issue');
});

test('component outliers lower only the component category', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/components.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await expect(panel.locator('[data-category="component-consistency"]')).toHaveAttribute('data-category-score', '90.4'); // 2 x (8 x 0.6)
  await expect(panel.locator('[data-category="layout-responsive"]')).toHaveAttribute('data-category-score', '100');
  const score = Number(await panel.getByTestId('score').getAttribute('data-score'));
  expect(score).toBe(98); // (100 x .2 + 90.4 x .2 + 100 x .3 + typography 100 x .1 + spacing 100 x .05) / .85
});

test('only the real overflow culprit costs points, not the clipped box next to it', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-overflow.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  // One real culprit (warning, definite = 8 points in layout) and a clean accessibility category: (92 x .2 + 100 x .3) / .5
  await expect(panel.locator('[data-category="layout-responsive"]')).toHaveAttribute('data-category-score', '92');
  await expect(panel.getByTestId('score')).toHaveAttribute('data-score', '97');
});
