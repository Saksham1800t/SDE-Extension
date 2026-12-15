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

test('reduced motion: an animation that ignores the setting is named, one that respects it is not, and the setting is put back', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/reduced-motion.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await openTab(panel, /^views/i);
  await panel.getByTestId('motion-run').click();
  await expect(panel.getByTestId('motion-results')).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('motion-failure')).toHaveCount(0);

  const findings = panel.getByTestId('motion-finding');
  await expect(findings).toHaveCount(1);
  await expect(findings).toHaveAttribute('data-name', 'spin');
  await expect(panel.getByTestId('motion-summary')).toContainText('2 long-running or endless animations: 1 stopped with reduced motion, 1 did not');

  // Nothing is left behind: the page is not attached, and the setting is the one the browser started with.
  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false);
  expect(await site.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(false);
  expect(await site.evaluate(() => document.getAnimations().filter((a) => a.playState === 'running').length)).toBeGreaterThanOrEqual(2); // still moving
});
