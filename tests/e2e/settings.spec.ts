import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, readIssues, scanViaUi } from './helpers';

test('switching a rule off re-scores the scan on screen and is remembered', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-text.html`, { width: 800, height: 600 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const before = await scanViaUi(panel);
  expect(before.some((i) => i.ruleId === 'layout/clipped-text')).toBe(true);
  const scoreBefore = Number(await panel.getByTestId('score').getAttribute('data-score'));

  await panel.getByTestId('settings-toggle').click();
  await expect(panel.getByTestId('settings')).toBeVisible();
  const rule = panel.locator('[data-rule="layout/clipped-text"]');
  await expect(rule).toBeChecked();
  await rule.uncheck();
  await panel.getByTestId('settings-done').click();

  // No rescan: the same scan is re-scored, and the tab you were on is still there.
  await expect(panel.getByTestId('settings')).toHaveCount(0);
  await openTab(panel, /^issues/i);
  expect((await readIssues(panel)).some((i) => i.ruleId === 'layout/clipped-text')).toBe(false);
  await openTab(panel, /^health/i);
  expect(Number(await panel.getByTestId('score').getAttribute('data-score'))).toBeGreaterThanOrEqual(scoreBefore);

  // Remembered: a fresh panel starts with the rule off, and "Reset to defaults" turns it back on.
  await panel.reload();
  await panel.getByTestId('settings-toggle').click();
  await expect(panel.locator('[data-rule="layout/clipped-text"]')).not.toBeChecked();
  await panel.getByTestId('settings-reset').click();
  await expect(panel.locator('[data-rule="layout/clipped-text"]')).toBeChecked();
  await expect(panel.getByTestId('settings-reset')).toBeDisabled();
});

test('the font-scale rule ships switched off and can be switched on', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-text.html`, { width: 800, height: 600 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByTestId('settings-toggle').click();
  await expect(panel.locator('[data-rule="typography/off-scale-font-size"]')).not.toBeChecked();
  await panel.locator('[data-rule="typography/off-scale-font-size"]').check();
  await expect(panel.locator('[data-rule="typography/off-scale-font-size"]')).toBeChecked();
  await panel.locator('#threshold-maxFontFamilies').fill('5');
  await expect(panel.locator('#threshold-maxFontFamilies')).toHaveValue('5');
});

test('score caps: a lower cap lowers the score, switching them off lifts it, and the choice is remembered', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-critical.html`, { width: 800, height: 600 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  const score = async () => Number(await panel.getByTestId('score').getAttribute('data-score'));
  const capped = await score();
  expect(capped).toBeLessThanOrEqual(80);
  await panel.getByText('How this score was calculated').click();
  await expect(panel.getByTestId('score-explanation')).toContainText('Cap 80: 1 critical layout issue');

  // A lower cap re-scores the scan on screen, without a rescan.
  await panel.getByTestId('settings-toggle').click();
  await panel.locator('#cap-layoutOne').fill('50');
  await panel.getByTestId('settings-done').click();
  await expect(panel.getByTestId('score')).toHaveAttribute('data-score', '50');
  await expect(panel.getByTestId('score-explanation')).toContainText('Cap 50: 1 critical layout issue');

  // Switched off, nothing holds the score down; the numbers cannot be edited meanwhile.
  await panel.getByTestId('settings-toggle').click();
  await panel.getByTestId('settings-caps-enabled').uncheck();
  await expect(panel.locator('#cap-layoutOne')).toBeDisabled();
  await panel.getByTestId('settings-done').click();
  await expect(panel.getByTestId('score-explanation')).toContainText('Critical caps: turned off');
  expect(await score()).toBeGreaterThanOrEqual(capped);

  // Remembered by a fresh panel, and "Reset to defaults" brings the caps back as they were.
  await panel.reload();
  await panel.getByTestId('settings-toggle').click();
  await expect(panel.getByTestId('settings-caps-enabled')).not.toBeChecked();
  await panel.getByTestId('settings-reset').click();
  await expect(panel.getByTestId('settings-caps-enabled')).toBeChecked();
  await expect(panel.locator('#cap-layoutOne')).toHaveValue('80');
  await expect(panel.getByTestId('settings-reset')).toBeDisabled();
});
