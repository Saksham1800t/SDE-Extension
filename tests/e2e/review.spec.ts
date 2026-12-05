import type { BrowserContext, Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, scanAndWait } from './helpers';

const VIEW = { width: 900, height: 700 };
const SENTINEL = 'SENTINEL: nothing was copied yet';
// Built from parts so secret scanners do not flag the repository.
const FAKE_KEY = 'sk-' + 'ant-api03-AbCdEfGhIjKlMnOpQrStUv';

/**
 * Playwright cannot grant clipboard permissions to a chrome-extension:// origin, but the system clipboard is shared
 * by every tab. So the fixture site (a normal origin) writes the sentinel and reads back what the panel copied; the
 * panel itself copies the way it does for a person: from a click, with no extra permission.
 */
async function allowClipboard(context: BrowserContext, siteOrigin: string): Promise<void> {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: siteOrigin });
}
async function writeClipboard(site: Page, panel: Page, text: string): Promise<void> {
  await site.bringToFront();
  await site.evaluate((t) => navigator.clipboard.writeText(t), text);
  await panel.bringToFront();
}
async function readClipboard(site: Page, panel: Page): Promise<string> {
  await site.bringToFront();
  const text = await site.evaluate(() => navigator.clipboard.readText());
  await panel.bringToFront();
  return text;
}

async function setup(context: BrowserContext, extensionId: string, serviceWorker: Parameters<typeof openSite>[1], siteOrigin: string, page: string, viewport = VIEW) {
  await allowClipboard(context, siteOrigin);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/${page}`, viewport);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);
  await panel.bringToFront();
  return { site, panel };
}

test('Copy prompt opens the review screen and copies nothing until it is confirmed', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'components.html');
  await openTab(panel, /^issues/i);
  await writeClipboard(site, panel, SENTINEL);

  await panel.getByRole('button', { name: /copy prompt…/i }).first().click();

  const dialog = panel.getByRole('dialog', { name: /review before copying/i });
  await expect(dialog).toBeVisible();
  await expect(panel.getByTestId('review-text')).toBeFocused();
  await expect(panel.getByTestId('review-text')).toHaveValue(/## Items \(1\)/);
  expect(await readClipboard(site, panel)).toBe(SENTINEL); // building the prompt copied nothing

  await panel.getByTestId('review-close').click();
  await expect(dialog).toBeHidden();
  expect(await readClipboard(site, panel)).toBe(SENTINEL); // and cancelling copied nothing either
});

test('Escape cancels the review without copying', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'components.html');
  await openTab(panel, /^issues/i);
  await writeClipboard(site, panel, SENTINEL);
  await panel.getByTestId('copy-all').click();
  await expect(panel.getByTestId('review-modal')).toBeVisible();
  await panel.keyboard.press('Escape');
  await expect(panel.getByTestId('review-modal')).toBeHidden();
  expect(await readClipboard(site, panel)).toBe(SENTINEL);
});

test('what lands on the clipboard is exactly what the person reviewed, edits included', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'components.html');
  await openTab(panel, /^issues/i);
  await writeClipboard(site, panel, SENTINEL);

  await panel.getByTestId('copy-all').click();
  const box = panel.getByTestId('review-text');
  await box.fill(`${await box.inputValue()}\nEXTRA LINE ADDED BY THE PERSON`);
  await expect(panel.getByTestId('review-meta')).toContainText('edited');
  const reviewed = await box.inputValue();

  await panel.getByTestId('review-copy').click();
  await expect(panel.getByTestId('copy-status')).toContainText(/copied/i);
  // Windows keeps the clipboard with CRLF line endings, so compare the text, not the platform's newline style.
  const copied = (await readClipboard(site, panel)).replace(/\r\n/g, '\n');
  expect(copied).toBe(reviewed);
  expect(copied).toContain('EXTRA LINE ADDED BY THE PERSON');
  expect(copied).not.toBe(SENTINEL);
  await expect(panel.getByTestId('review-close')).toHaveText('Done');
});

test('Reset to draft undoes edits', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'components.html');
  await openTab(panel, /^issues/i);
  await panel.getByTestId('copy-all').click();
  const box = panel.getByTestId('review-text');
  const draft = await box.inputValue();
  await box.fill('something else');
  await panel.getByRole('button', { name: /reset to draft/i }).click();
  await expect(box).toHaveValue(draft);
});

test('a secret typed into the review box blocks copying until it is masked, or knowingly kept', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'components.html');
  await openTab(panel, /^issues/i);
  await writeClipboard(site, panel, SENTINEL);
  await panel.getByTestId('copy-all').click();

  const box = panel.getByTestId('review-text');
  const copy = panel.getByTestId('review-copy');
  await expect(panel.getByTestId('secret-warning')).toHaveCount(0);
  await expect(copy).toBeEnabled();

  await box.fill(`${await box.inputValue()}\nmy key is ${FAKE_KEY}`);
  await expect(panel.getByTestId('secret-warning')).toContainText('1 api-key');
  await expect(copy).toBeDisabled();
  expect(await readClipboard(site, panel)).toBe(SENTINEL);

  // Masking removes it and unblocks the button
  await panel.getByTestId('redact-now').click();
  await expect(panel.getByTestId('secret-warning')).toHaveCount(0);
  await expect(box).toHaveValue(/\[redacted:api-key\]/);
  await expect(box).not.toHaveValue(new RegExp(FAKE_KEY));
  await expect(copy).toBeEnabled();

  // Or the person can decide to keep it, knowingly
  await box.fill(`${await box.inputValue()}\nkept on purpose: ${FAKE_KEY}`);
  await expect(copy).toBeDisabled();
  await panel.getByTestId('send-anyway').check();
  await expect(copy).toBeEnabled();
  await copy.click();
  await expect(panel.getByTestId('copy-status')).toContainText(/copied/i);
  expect(await readClipboard(site, panel)).toContain(FAKE_KEY);
});

test('a prompt carries structure, never page text, the page URL or planted secrets', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'privacy.html?token=abc123&user=jane');
  await openTab(panel, /^issues/i);
  await panel.getByTestId('copy-all').click();

  const text = await panel.getByTestId('review-text').inputValue();
  expect(text).toContain('## Items (');
  for (const forbidden of ['sk-ant-api03', 'jane.doe@example.com', 'hunter2', 'csrf-token-value', '4111 1111', '415-555-0132', '3f2504e0', 'token=abc123', 'user=jane', 'privacy.html', siteOrigin, 'Save all your very', 'Account 415']) {
    expect(text, `leaked ${forbidden}`).not.toContain(forbidden);
  }
});

test('a component group becomes one batched item with its spec, outliers and dev-origin source hint', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'components.html');
  await openTab(panel, /^components/i);

  const group = panel.locator('[data-testid="cluster"][data-cluster-id^="button:button:md:#2563eb"]');
  await group.getByRole('button', { name: /copy fix prompt…/i }).click();
  const text = await panel.getByTestId('review-text').inputValue();
  expect(text).toContain('## Items (1)');
  expect(text).toContain('1 outlying button does not match its group');
  expect(text).toContain('Group: 9 buttons, md size');
  expect(text).toContain('border-radius: 6px');
  expect(text).toContain('`button#odd-button`');
  expect(text).toContain('border-radius 0px -> 6px');
  expect(text).toContain('[src/Button.tsx:12:4]'); // the page is on a dev origin (127.0.0.1), so the hint is allowed
});

test('per-issue Copy prompt builds a prompt for just that issue', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'overlay.html');
  await openTab(panel, /^issues/i);
  const card = panel.locator('[data-testid="issue"][data-rule-id="layout/horizontal-overflow"]');
  await card.getByRole('button', { name: /copy prompt…/i }).click();
  const text = await panel.getByTestId('review-text').inputValue();
  expect(text).toContain('## Items (1)');
  expect(text).toContain('layout/horizontal-overflow');
  expect(text).toContain('div#culprit');
  expect(text).toContain('Viewport: 900px');
  expect(text).not.toContain('axe/'); // the other issues are not in it
});

test('rescanning closes an open review screen', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { panel } = await setup(context, extensionId, serviceWorker, siteOrigin, 'components.html');
  await openTab(panel, /^issues/i);
  await panel.getByTestId('copy-all').click();
  await expect(panel.getByTestId('review-modal')).toBeVisible();
  // The dialog covers the buttons behind it, so trigger the rescan directly: it must not leave a stale review open
  await panel.getByRole('button', { name: /rescan/i }).dispatchEvent('click');
  await expect(panel.getByTestId('review-modal')).toBeHidden();
});
