import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, readIssues, scanViaUi } from './helpers';

const category = (panel: import('@playwright/test').Page, c: string) => panel.locator(`[data-category="${c}"]`);

test('design tokens: adopt from the page, import your own, compare, export, remove', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/cards-badges.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);

  // Nothing to compare with yet: the color category waits for tokens and says so.
  await panel.getByTestId('settings-toggle').click();
  await expect(panel.getByTestId('tokens-from-page')).toBeDisabled(); // not scanned yet
  await panel.getByTestId('settings-done').click();
  await scanViaUi(panel);
  await expect(category(panel, 'color-token')).toHaveAttribute('data-category-score', 'n/a');
  await expect(category(panel, 'color-token')).toContainText('needs tokens');

  // Start from what the page uses; it is only a draft until saved.
  await panel.getByTestId('settings-toggle').click();
  await panel.getByTestId('tokens-from-page').click();
  await expect(panel.getByTestId('tokens-input')).toHaveValue(/--color-/);
  await expect(panel.getByTestId('tokens-current')).toHaveCount(0);
  await panel.getByTestId('tokens-import').click();
  await expect(panel.getByTestId('tokens-current')).toContainText('tokens in use');
  await panel.getByTestId('settings-done').click();
  // Re-scored on screen without a rescan, and the colors now have something to be checked against.
  await expect(category(panel, 'color-token')).not.toHaveAttribute('data-category-score', 'n/a');

  // Your own tokens replace them: the page's colors are not in this set.
  await panel.getByTestId('settings-toggle').click();
  await panel.getByTestId('tokens-input').fill(':root { --color-brand: #ff00ff; --color-ink: #111827; --space-4: 16px; }');
  await panel.getByTestId('tokens-import').click();
  await expect(panel.getByTestId('tokens-note')).toContainText('Saved 3 tokens');
  await panel.getByTestId('settings-done').click();
  await openTab(panel, /^issues/i);
  const issues = await readIssues(panel);
  const offToken = issues.filter((i) => i.ruleId.startsWith('token/'));
  expect(offToken.some((i) => i.ruleId === 'token/off-token-color')).toBe(true);
  expect(offToken.filter((i) => i.ruleId.startsWith('token/off-token')).every((i) => i.severity === 'info' && i.confidence === 'likely')).toBe(true);
  // The page sets #111827 as a plain value and the imported tokens have exactly that value: the stylesheet index makes that claim.
  const hardcoded = offToken.find((i) => i.ruleId === 'token/hardcoded-color')!;
  expect(hardcoded).toMatchObject({ severity: 'warning', confidence: 'likely' });
  expect(hardcoded.text).toContain('#111827 is hardcoded where the color-ink token exists');
  expect(offToken.find((i) => i.ruleId === 'token/off-token-color')!.text).toContain('not in your color tokens');
  await openTab(panel, /^health/i);
  await expect(category(panel, 'color-token')).not.toHaveAttribute('data-category-score', '100');

  // Remembered, and reset to defaults leaves them alone.
  await panel.reload();
  await panel.getByTestId('settings-toggle').click();
  await expect(panel.getByTestId('tokens-current')).toContainText('3 tokens in use');
  await expect(panel.getByTestId('settings-reset')).toBeDisabled();

  // Export in each format, as text on screen and as a file (nothing is put on the clipboard).
  await expect(panel.getByTestId('tokens-export')).toHaveValue(/--color-brand: #ff00ff;/);
  await panel.getByTestId('tokens-format').selectOption('tailwind');
  await expect(panel.getByTestId('tokens-export')).toHaveValue(/module\.exports = /);
  await panel.getByTestId('tokens-format').selectOption('w3c');
  await expect(panel.getByTestId('tokens-export')).toHaveValue(/"\$type": "color"/);
  const download = panel.waitForEvent('download');
  await panel.getByTestId('tokens-download').click();
  expect((await download).suggestedFilename()).toBe('tokens.json');

  // A mistake is explained, and saved tokens survive it.
  await panel.getByTestId('tokens-input').fill('this is not a token file');
  await panel.getByTestId('tokens-import').click();
  await expect(panel.getByTestId('tokens-note')).toHaveAttribute('role', 'alert');
  await expect(panel.getByTestId('tokens-current')).toContainText('3 tokens in use');

  await panel.getByTestId('tokens-remove').click();
  await expect(panel.getByTestId('tokens-current')).toHaveCount(0);
  await panel.getByTestId('settings-done').click();
  // The earlier scan went with the reload; access is already granted, so scan again.
  await panel.getByRole('button', { name: /scan page/i }).click();
  await panel.locator('[data-testid=health-report][data-a11y=done]').waitFor({ timeout: 60_000 });
  await expect(category(panel, 'color-token')).toHaveAttribute('data-category-score', 'n/a');
});
