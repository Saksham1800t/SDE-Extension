import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, scanViaUi } from './helpers';

// The browser's permission prompt cannot be clicked by automation, so the test build has the debugger permission in advance.
test.use({ extraPermissions: ['debugger'] });

test('disabled controls: one that looks like the enabled ones and one that reacts to the pointer are named, a faded still one is not', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/disabled-states.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  await openTab(panel, /^views/i);
  await panel.getByTestId('states-run').click();
  await expect(panel.getByTestId('states-results')).toBeVisible({ timeout: 30_000 });
  await expect(panel.getByTestId('states-failure')).toHaveCount(0);

  await expect(panel.getByTestId('states-summary')).toContainText('3 elements tried');
  await expect(panel.getByTestId('states-summary')).toContainText('3 disabled elements were compared with the enabled ones');

  const same = panel.locator('[data-testid=state-finding][data-kind=disabled-looks-enabled]');
  await expect(same).toHaveCount(1);
  await expect(same).toHaveAttribute('data-selector', /#same/);

  const reacts = panel.locator('[data-testid=state-finding][data-kind=disabled-reacts-to-hover]');
  await expect(reacts).toHaveCount(1);
  await expect(reacts).toHaveAttribute('data-selector', /#lively/);

  // The enabled ones have a focus ring and a hover change, so nothing else is said.
  await expect(panel.getByTestId('state-finding')).toHaveCount(2);
});
