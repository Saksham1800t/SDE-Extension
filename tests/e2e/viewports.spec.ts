import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, scanViaUi } from './helpers';

// The browser's permission prompt cannot be clicked by automation, so the test build has the debugger permission in advance.
// The prompt itself is on the manual checklist. Everything after it is the real thing: a real debugger session on a real tab.
test.use({ extraPermissions: ['debugger'] });

// The test runner is itself attached to every page, so "is anything attached" cannot tell. Ask the extension: detaching succeeds only
// when the extension still had a session on the tab (and then ends it).
const stillAttached = (serviceWorker: import('@playwright/test').Worker, tabId: number) =>
  serviceWorker.evaluate(
    (id) =>
      chrome.debugger.detach({ tabId: id }).then(
        () => true,
        () => false,
      ),
    tabId,
  );

test('screen sizes: the page is shown at three sizes, the sizes are compared, and the page is put back', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(150_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-mobile.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  const coarseBefore = await site.evaluate(() => matchMedia('(pointer: coarse)').matches);

  await openTab(panel, /^views/i);
  await expect(panel.getByTestId('viewports-run')).toBeEnabled();
  await panel.getByTestId('viewports-run').click();
  await expect(panel.getByTestId('viewports-run')).toContainText(/scanning/i);
  await expect(panel.getByTestId('viewports-results')).toHaveAttribute('data-status', 'done', { timeout: 120_000 });

  const rows = panel.getByTestId('viewport-row');
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toHaveAttribute('data-size', 'mobile');
  await expect(rows.nth(2)).toHaveAttribute('data-size', 'desktop');

  // Fixed bars cover a phone screen but not a desktop one: that finding differs between sizes.
  const differing = panel.getByTestId('viewport-finding').filter({ has: panel.locator('xpath=self::*[@data-rule-id="layout/fixed-obstruction"]') });
  await expect(differing).toHaveCount(1);
  await expect(differing).toContainText(/in Mobile/);
  await expect(differing).toContainText(/not in .*Desktop/);

  // The override is gone and nothing is still attached. (The test window was sized by the test runner's own emulation, which clearing
  // the override also removes, so the width after is the window's real one; what matters is that it is not the last size we showed.)
  await expect.poll(() => site.evaluate(() => window.innerWidth)).not.toBe(1440);
  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false);
  await expect.poll(() => site.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(coarseBefore); // touch emulation is switched off again
});

test('screen sizes: another debugger on the tab is named, and nothing is left behind', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await serviceWorker.evaluate((id) => chrome.debugger.attach({ tabId: id }, '1.3'), tabId); // something else is debugging this tab
  await openTab(panel, /^views/i);
  await panel.getByTestId('viewports-run').click();
  const failure = panel.getByTestId('viewports-failure');
  await expect(failure).toBeVisible({ timeout: 30_000 });
  await expect(failure).toHaveAttribute('data-kind', 'conflict');
  await expect(failure).toContainText(/another debugger/i);
  expect(await site.evaluate(() => window.innerWidth)).not.toBe(375);
  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false); // the failed run detached whatever it could
});

test('light and dark: text that is only hard to read in one scheme is found, and the page goes back', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/dark-mode.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  const darkBefore = await site.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches);

  await openTab(panel, /^views/i);
  await panel.getByTestId('schemes-run').click();
  await expect(panel.getByTestId('schemes-results')).toHaveAttribute('data-status', 'done', { timeout: 90_000 });

  const rows = panel.getByTestId('scheme-row');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toHaveAttribute('data-size', 'light');
  await expect(rows.nth(1)).toHaveAttribute('data-size', 'dark');
  const contrast = panel.getByTestId('scheme-finding').filter({ has: panel.locator('xpath=self::*[@data-rule-id="axe/color-contrast"]') });
  await expect(contrast).toHaveCount(1);
  await expect(contrast).toContainText(/in Dark/);
  await expect(contrast).toContainText(/not in Light/);

  // The page's own preference is back, and the screen-size section was not touched.
  await expect.poll(() => site.evaluate(() => matchMedia('(prefers-color-scheme: dark)').matches)).toBe(darkBefore);
  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false);
  await expect(panel.getByTestId('viewports-results')).toHaveCount(0);
});
