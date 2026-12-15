import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, scanViaUi } from './helpers';

// The browser's permission prompt cannot be clicked by automation, so the test build has the debugger permission in advance.
test.use({ extraPermissions: ['debugger'] });

const stillAttached = (serviceWorker: import('@playwright/test').Worker, tabId: number) =>
  serviceWorker.evaluate(
    (id) =>
      chrome.debugger.detach({ tabId: id }).then(
        () => true,
        () => false,
      ),
    tabId,
  );

test('forced colors: controls whose edge is only a color or a shadow are named, and the setting is put back', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/forced-colors.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await openTab(panel, /^views/i);
  await panel.getByTestId('forced-run').click();
  await expect(panel.getByTestId('forced-results')).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('forced-failure')).toHaveCount(0);

  // The flat button and the shadowed field; not the bordered one, the transparent-border one, the plain-text one or the disabled one.
  const findings = panel.getByTestId('forced-finding');
  await expect(findings).toHaveCount(2);
  await expect(findings.nth(0)).toHaveAttribute('data-tag', 'button');
  await expect(findings.nth(0)).toHaveAttribute('data-edge', 'fill');
  await expect(findings.nth(1)).toHaveAttribute('data-tag', 'input[text]');
  await expect(findings.nth(1)).toHaveAttribute('data-edge', 'shadow');
  await expect(panel.getByTestId('forced-summary')).toContainText('5 buttons and fields looked at: 2 get their edge only from a color or shadow, and 2 of those have no edge with forced colors on');

  // Nothing is left behind: the page is not attached, and the setting is the one the browser started with.
  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false);
  expect(await site.evaluate(() => matchMedia('(forced-colors: active)').matches)).toBe(false);
});
