import { test, expect } from './fixtures';
import { openPanel, openSite, rescanAndWait } from './helpers';

test('Scan page renders the Health Report with discovery results', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/scan.html`);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);

  await expect(panel.getByRole('button', { name: /scan page/i })).toHaveCount(0); // gated until access is granted
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).click();

  const report = panel.getByTestId('health-report');
  await expect(report).toBeVisible();
  await expect(panel.getByTestId('scan-status')).toContainText(/scan complete/i, { timeout: 15_000 });
  await expect(report).toHaveAttribute('data-partial', 'false');

  // Coverage: the fixture has one closed shadow root; the same-origin iframe is scanned through its parent
  await expect(panel.getByTestId('coverage')).toContainText('closed shadow roots');
  const closed = panel.getByTestId('coverage').locator('div', { hasText: /^1closed shadow roots$/ });
  await expect(closed).toHaveCount(1);

  // Discovery: the fixture's blue buttons
  await expect(panel.getByTestId('palette')).toContainText('#2563eb');
  await expect(panel.getByTestId('spacing-base')).toContainText(/% of values fit/); // default browser margins keep this fixture below the 80% threshold
  await expect(panel.getByTestId('type-ratio')).toBeVisible();
  await expect(panel.getByTestId('discovery')).toContainText(/suggestions, never enforced/i);

  // Rescanning works and the button label changes
  await expect(panel.getByRole('button', { name: /rescan/i })).toBeEnabled();
  await rescanAndWait(panel);
});

test('a failed scan shows an error instead of an empty report', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/scan.html`);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await expect(panel.getByRole('button', { name: /scan page/i })).toBeVisible();
  await site.close(); // the inspected tab is gone
  await panel.getByRole('button', { name: /scan page/i }).click();
  await expect(panel.getByRole('alert')).toBeVisible({ timeout: 15_000 });
});
