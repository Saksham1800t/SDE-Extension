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

test('keys on custom controls: the ones that answer only the mouse are named, and nothing is clicked', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/key-handlers.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await openTab(panel, /^views/i);
  await panel.getByTestId('keys-run').click();
  await expect(panel.getByTestId('keys-results')).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('keys-failure')).toHaveCount(0);

  // The button with only a click listener and the checkbox with only an onclick attribute.
  const findings = panel.getByTestId('keys-finding');
  await expect(findings).toHaveCount(2);
  await expect(findings.nth(0)).toHaveAttribute('data-role', 'button');
  await expect(findings.nth(1)).toHaveAttribute('data-role', 'checkbox');
  await expect(panel.getByTestId('keys-doubt')).toHaveCount(1);
  await expect(panel.getByTestId('keys-summary')).toContainText('5 custom controls: 1 listen for keys, 2 answer only the mouse, 1 cannot be told, 1 listen for neither');

  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false);
  await expect(site.locator('#inline')).toHaveAttribute('aria-checked', 'false'); // nothing was clicked
});
