import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, rescanAndWait, scanViaUi } from './helpers';

test('baselines: save a scan, break the page, see the regression, keep it across a reload', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  // Nothing saved yet.
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-none')).toBeVisible();
  await panel.getByTestId('baseline-name').fill('clean page');
  await panel.getByTestId('baseline-save').click();
  await expect(panel.getByTestId('baseline-select')).toContainText('clean page');
  await expect(panel.getByTestId('baseline-verdict')).toContainText('No changes');
  await expect(panel.getByTestId('baseline-diff')).toHaveAttribute('data-regressed', 'false');

  // What is kept is a summary: no selectors, element ids or page text.
  const stored = await panel.evaluate(async () => JSON.stringify((await chrome.storage.local.get('sde-deslop-baselines'))['sde-deslop-baselines']));
  expect(stored).toContain('clean page');
  expect(stored).not.toMatch(/selector|elementIds|evidence|Layout fixture|truncated/);

  // Break the page: something wider than the screen.
  await site.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div id="wide" style="width: 2400px; height: 12px; background: #94a3b8"></div>'));
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-diff')).toHaveAttribute('data-regressed', 'true');
  await expect(panel.getByTestId('baseline-verdict')).toContainText('Regression');
  await expect(panel.getByTestId('baseline-added')).toContainText(/scrolls sideways|overflow|horizontal/i);
  await expect(panel.getByTestId('baseline-score')).toContainText('→');

  // Put it back: the finding is resolved and nothing got worse.
  await site.evaluate(() => document.getElementById('wide')?.remove());
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-verdict')).toContainText('No changes');

  // Saved in this browser: still there after the panel is reloaded, and removable.
  await panel.reload();
  await panel.getByRole('button', { name: /scan page/i }).click();
  await panel.locator('[data-testid=health-report][data-a11y=done]').waitFor({ timeout: 60_000 });
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-select')).toContainText('clean page');
  await panel.getByTestId('baseline-delete').click();
  await expect(panel.getByTestId('baseline-none')).toBeVisible();
});

test('a baseline does not apply to another page', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const first = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, first.tabId, siteOrigin);
  await scanViaUi(panel);
  await openTab(panel, /^baseline/i);
  await panel.getByTestId('baseline-save').click();
  await expect(panel.getByTestId('baseline-select')).toBeVisible();

  await first.site.goto(`${siteOrigin}/scan.html`);
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-none')).toBeVisible();
});
