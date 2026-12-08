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

test('hover and keyboard focus: the button with neither is named, the disabled one is not, and nothing is left forced', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/interaction-states.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await openTab(panel, /^views/i);
  await expect(panel.getByTestId('states-run')).toBeEnabled();
  await panel.getByTestId('states-run').click();
  await expect(panel.getByTestId('states-results')).toBeVisible({ timeout: 30_000 });

  await expect(panel.getByTestId('states-summary')).toContainText('5 elements tried'); // the disabled one is not counted
  await expect(panel.getByTestId('states-summary')).toContainText('4 show keyboard focus');
  await expect(panel.getByTestId('states-summary')).toContainText('4 change on hover');

  const focus = panel.locator('[data-testid=state-finding][data-kind=no-focus-indicator]');
  const hover = panel.locator('[data-testid=state-finding][data-kind=no-hover-change]');
  await expect(focus).toHaveCount(1);
  await expect(hover).toHaveCount(1);
  await expect(focus).toHaveAttribute('data-selector', /#bare/);
  await expect(focus).toContainText(/keyboard/i);

  // The pale hover is found from the colors read while hovered; the others stay readable.
  const faint = panel.locator('[data-testid=state-finding][data-kind=low-contrast-in-state]');
  await expect(faint).toHaveCount(1);
  await expect(faint).toHaveAttribute('data-selector', /#faint/);
  await expect(faint).toContainText(/hovered.*4\.5:1 needed/);
  await expect(panel.getByTestId('states-summary')).toContainText('Text contrast was worked out for 5 of them');
  await expect(panel.getByTestId('states-failure')).toHaveCount(0);

  // The session ended and the page is untouched: no forced hover or focus, and the transition rule is gone.
  await expect.poll(() => stillAttached(serviceWorker, tabId)).toBe(false);
  expect(await site.evaluate(() => document.querySelector('#one')!.matches(':hover') || document.querySelector('#one')!.matches(':focus'))).toBe(false);
  expect(await site.evaluate(() => getComputedStyle(document.querySelector('#one')!).transitionDuration)).toBe('0.4s');
});
