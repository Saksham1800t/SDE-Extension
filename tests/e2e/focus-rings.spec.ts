import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, scanViaUi } from './helpers';

// The browser's permission prompt cannot be clicked by automation, so the test build has the debugger permission in advance.
test.use({ extraPermissions: ['debugger'] });

test('keyboard walk: stops that look the same with focus on them are named, rings on the parent or a neighbour count', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/focus-rings.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await openTab(panel, /^views/i);
  await panel.getByTestId('keyboard-run').click();
  await expect(panel.getByTestId('keyboard-results')).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('keyboard-failure')).toHaveCount(0);

  // The bare button and the custom control have no ring; the default, styled, parent and neighbour rings do.
  const rings = panel.locator('[data-testid=keyboard-finding][data-kind=no-focus-ring]');
  await expect(rings).toHaveCount(2);
  await expect(rings.nth(0)).toContainText('Bare');
  await expect(rings.nth(1)).toContainText('Custom');
  await expect(panel.getByTestId('keyboard-summary')).toContainText('Focus was compared with and without on 6: 2 show nothing');

  // Focus is back where it started (nowhere), and nothing is left attached.
  expect(await site.evaluate(() => document.activeElement === document.body)).toBe(true);
});
