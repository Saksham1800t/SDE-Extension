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

test('keyboard walk: covered and unseen focus and a skipped control are named, and focus and scroll are put back', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/keyboard-walk.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await site.evaluate(() => {
    window.scrollTo(0, 40);
    document.getElementById('home')!.focus({ preventScroll: true });
  });

  await openTab(panel, /^views/i);
  await panel.getByTestId('keyboard-run').click();
  await expect(panel.getByTestId('keyboard-results')).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('keyboard-failure')).toHaveCount(0);

  const kind = (k: string) => panel.locator(`[data-testid=keyboard-finding][data-kind=${k}]`);
  await expect(kind('focus-obscured')).toHaveCount(1);
  await expect(kind('focus-obscured')).toContainText('Deep link');
  await expect(kind('focus-hidden')).toHaveCount(1);
  await expect(kind('focus-hidden')).toContainText('Skip to content');
  await expect(kind('not-reached')).toHaveCount(1);
  await expect(kind('keyboard-trap')).toHaveCount(0);
  await expect(panel.getByTestId('keyboard-summary')).not.toHaveAttribute('data-ended', 'stuck');

  // Focus and scroll are where they were, and nothing is attached any more.
  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false);
  expect(await site.evaluate(() => document.activeElement?.id)).toBe('home');
  expect(await site.evaluate(() => Math.round(window.scrollY))).toBe(40);
});

test('keyboard walk: a control that keeps Tab for itself is reported as a trap', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/keyboard-trap.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await openTab(panel, /^views/i);
  await panel.getByTestId('keyboard-run').click();
  await expect(panel.getByTestId('keyboard-results')).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('keyboard-summary')).toHaveAttribute('data-ended', 'stuck');
  const trap = panel.locator('[data-testid=keyboard-finding][data-kind=keyboard-trap]');
  await expect(trap).toHaveCount(1);
  await expect(trap).toContainText('Notes');
  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false);
});
