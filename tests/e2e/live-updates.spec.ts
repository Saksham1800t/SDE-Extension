import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, readIssues, scanViaUi } from './helpers';
import type { Page } from '@playwright/test';

const VIEW = { width: 900, height: 700 };

const rules = async (panel: Page): Promise<string[]> => {
  await openTab(panel, /^issues/i);
  return (await readIssues(panel)).map((i) => i.ruleId);
};

async function watched(panel: Page): Promise<void> {
  await expect(panel.getByTestId('live-status')).toBeVisible();
}

test('the report follows the page: findings appear and go without a rescan', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await watched(panel);
  await expect(panel.getByTestId('score')).toHaveAttribute('data-score', '100');

  // Something too wide, and a picture with no alternative text.
  await site.evaluate(() => {
    document.querySelector('main')!.insertAdjacentHTML('beforeend', '<div id="wide" style="width: 2400px; height: 12px; background: #94a3b8"></div>');
    document.querySelector('main')!.insertAdjacentHTML('beforeend', '<img id="pic" width="40" height="40" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">');
  });
  await expect.poll(() => rules(panel)).toEqual(expect.arrayContaining(['layout/horizontal-overflow', 'axe/image-alt']));
  await openTab(panel, /^health/i);
  await expect(panel.getByTestId('score')).not.toHaveAttribute('data-score', '100');

  // Fixed, one by an attribute and one by removal.
  await site.evaluate(() => document.getElementById('pic')!.setAttribute('alt', 'A grey square'));
  await expect.poll(() => rules(panel)).not.toContain('axe/image-alt');
  expect(await rules(panel)).toContain('layout/horizontal-overflow');
  await site.evaluate(() => document.getElementById('wide')!.remove());
  await expect.poll(() => rules(panel)).toEqual([]);
  await openTab(panel, /^health/i);
  await expect(panel.getByTestId('score')).toHaveAttribute('data-score', '100');
});

test('a style sheet change and a change inside a shadow root are noticed', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, VIEW);
  await site.evaluate(() => {
    const host = document.createElement('div');
    host.id = 'host';
    document.querySelector('main')!.append(host);
    host.attachShadow({ mode: 'open' }).innerHTML = '<p>inside</p>';
  });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await watched(panel);
  expect(await rules(panel)).toEqual([]);

  await site.evaluate(() => document.getElementById('host')!.shadowRoot!.querySelector('p')!.setAttribute('style', 'width: 2400px'));
  await expect.poll(() => rules(panel)).toContain('layout/horizontal-overflow');
  await site.evaluate(() => document.getElementById('host')!.shadowRoot!.querySelector('p')!.removeAttribute('style'));
  await expect.poll(() => rules(panel)).toEqual([]);

  await site.evaluate(() => document.head.insertAdjacentHTML('beforeend', '<style id="extra">h1 { width: 2400px; }</style>'));
  await expect.poll(() => rules(panel)).toContain('layout/horizontal-overflow');
  await site.evaluate(() => document.getElementById('extra')!.remove());
  await expect.poll(() => rules(panel)).toEqual([]);
});

test('a page that never stops changing pauses live updates, and a rescan starts them again', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await watched(panel);

  await site.evaluate(() => {
    let n = 0;
    (window as unknown as { ticker: number }).ticker = window.setInterval(() => (document.querySelector('h1')!.textContent = `Layout fixture ${n++}`), 60);
  });
  await openTab(panel, /^health/i);
  await expect(panel.getByTestId('live-paused')).toBeVisible({ timeout: 40_000 });
  await expect(panel.getByTestId('live-status')).toHaveCount(0);

  await site.evaluate(() => clearInterval((window as unknown as { ticker: number }).ticker));
  await panel.getByRole('button', { name: /rescan/i }).click();
  await expect(panel.getByTestId('live-paused')).toHaveCount(0);
  await watched(panel);
});

test('with live updates off the report stays as scanned, and the choice is remembered', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await watched(panel);

  await panel.getByTestId('settings-toggle').click();
  await panel.locator('#live-debounce').fill('1500');
  await panel.locator('#live-debounce').press('Enter');
  await expect(panel.locator('#live-debounce')).toHaveValue('1500');
  await panel.getByTestId('settings-live-enabled').uncheck();
  await expect(panel.locator('#live-debounce')).toBeDisabled();
  await panel.getByTestId('settings-done').click();
  await expect(panel.getByTestId('live-status')).toHaveCount(0);

  await site.evaluate(() => document.querySelector('main')!.insertAdjacentHTML('beforeend', '<div style="width: 2400px; height: 12px"></div>'));
  await site.waitForTimeout(2500);
  expect(await rules(panel)).toEqual([]);

  await panel.reload();
  await panel.getByTestId('settings-toggle').click();
  await expect(panel.getByTestId('settings-live-enabled')).not.toBeChecked();
  await expect(panel.locator('#live-debounce')).toHaveValue('1500');
  await panel.getByTestId('settings-reset').click();
  await expect(panel.getByTestId('settings-live-enabled')).toBeChecked();
  await expect(panel.locator('#live-debounce')).toHaveValue('400');
});

test('the highlight drawn on the page is not taken for a change', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/overlay.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await watched(panel);
  await openTab(panel, /^issues/i);
  await panel.locator('[data-testid="issue"][data-rule-id="layout/horizontal-overflow"]').getByRole('button', { name: /on page/i }).click();
  await expect(panel.getByTestId('clear-highlight')).toBeVisible();
  await panel.waitForTimeout(2000);
  await expect(panel.getByTestId('live-status')).toHaveAttribute('data-updates', '0');
});

test('a large page follows changes but keeps the last accessibility results, and says so', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(180_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/gen/stress-2000.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await watched(panel);
  await expect(panel.getByTestId('live-a11y-stale')).toHaveCount(0);

  await site.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div style="width: 5000px; height: 12px; background: #94a3b8"></div>'));
  await expect.poll(() => rules(panel)).toContain('layout/horizontal-overflow');
  await openTab(panel, /^health/i);
  await expect(panel.getByTestId('live-a11y-stale')).toBeVisible();
});

test('closing the panel stops the watching', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await watched(panel);
  // Count what the page sends, from the worker's side.
  await serviceWorker.evaluate(() => {
    const g = globalThis as unknown as { deltas: number };
    g.deltas = 0;
    chrome.runtime.onMessage.addListener((m: { kind?: string }) => void (m.kind === 'live/delta' && g.deltas++));
  });
  const deltas = () => serviceWorker.evaluate(() => (globalThis as unknown as { deltas: number }).deltas);
  const change = () => site.evaluate(() => document.querySelector('main')!.append(document.createElement('p')));

  await change();
  await expect.poll(deltas).toBe(1);
  await panel.close();
  await site.waitForTimeout(1000);
  await change();
  await site.waitForTimeout(2500);
  expect(await deltas()).toBe(1);
});
