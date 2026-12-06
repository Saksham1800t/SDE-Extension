import { test, expect } from './fixtures';

test('panel connects to the service worker over the typed port', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const site = await context.newPage();
  await site.goto(siteOrigin);
  const tabId = await serviceWorker.evaluate(async () => (await chrome.tabs.query({ active: true }))[0]?.id);
  expect(typeof tabId).toBe('number');

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/devtools/panel/panel.html?tabId=${tabId}&origin=${encodeURIComponent(siteOrigin)}`);
  await expect(panel.getByTestId('sw-status')).toContainText('connected');
});

test('permission gate registers the content script for a granted origin', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const site = await context.newPage();
  await site.goto(siteOrigin);
  const tabId = await serviceWorker.evaluate(async () => (await chrome.tabs.query({ active: true }))[0]?.id);

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/devtools/panel/panel.html?tabId=${tabId}&origin=${encodeURIComponent(siteOrigin)}`);

  const enable = panel.getByRole('button', { name: /enable scanning/i });
  await expect(enable).toBeVisible(); // granted but not yet registered
  expect(await serviceWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts())).toHaveLength(0);

  await enable.click();
  await expect(panel.getByText(/access granted for http:\/\/127\.0\.0\.1\/\*/i)).toBeVisible();

  const scripts = await serviceWorker.evaluate(() => chrome.scripting.getRegisteredContentScripts());
  expect(scripts).toHaveLength(1);
  expect(scripts[0]).toMatchObject({ allFrames: true, persistAcrossSessions: true, matches: ['http://127.0.0.1/*'] });
});

test('unsupported origins show a message instead of a grant button', async ({ context, extensionId }) => {
  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/devtools/panel/panel.html?tabId=1&origin=${encodeURIComponent('chrome://settings')}`);
  await expect(panel.getByText(/can’t be audited/i)).toBeVisible();
  await expect(panel.getByRole('button', { name: /grant|enable|scan/i })).toHaveCount(0); // the settings button is always there
});
