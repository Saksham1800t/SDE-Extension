// The side panel runs the same page as the DevTools panel but follows the active tab. Chrome's side panel cannot be opened by automation,
// so these tests open the page in a tab of its own (no ?tabId) and switch the foreground tab, which is what the panel reacts to.
import { test, expect } from './fixtures';
import { openSite } from './helpers';

test('toolbar icon click opens the side panel', async ({ serviceWorker }) => {
  const m = await serviceWorker.evaluate(() => chrome.runtime.getManifest());
  expect(m.side_panel?.default_path).toBe('src/devtools/panel/panel.html');
  expect(m.action?.default_title).toBeTruthy();
  expect(m.permissions).toEqual(expect.arrayContaining(['sidePanel', 'activeTab']));
  const behavior = await serviceWorker.evaluate(() => chrome.sidePanel.getPanelBehavior());
  expect(behavior.openPanelOnActionClick).toBe(false); // opened by an explicit click handler instead (see the service worker)
  expect(await serviceWorker.evaluate(() => chrome.action.onClicked.hasListeners())).toBe(true);
});

test('the side panel audits the active tab and clears when you switch to another site', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const port = new URL(siteOrigin).port;
  const { site: first } = await openSite(context, serviceWorker, `${siteOrigin}/corpus/saas-landing.html`, { width: 1280, height: 800 });

  const panel = await context.newPage();
  await panel.goto(`chrome-extension://${extensionId}/src/devtools/panel/panel.html`);
  await first.bringToFront(); // the panel now sees the first page as the active tab

  await expect(panel.getByText(/enable scanning/i).first()).toBeVisible({ timeout: 10_000 });
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).click();
  await expect(panel.getByTestId('scan-status')).toContainText(/scan complete/i, { timeout: 30_000 });
  await expect(panel.getByTestId('score')).toBeVisible();

  // Another site (a different origin the extension has no access to): the old report must go, and the panel asks for the toolbar click.
  const second = await context.newPage();
  await second.goto(`http://localhost:${port}/`);
  await second.bringToFront();
  await expect(panel.getByText(/open sde-deslop on this tab/i)).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByTestId('score')).toHaveCount(0);

  // Back to the first tab: the panel follows, and starts from "ready to scan" rather than showing the stale report.
  await first.bringToFront();
  await expect(panel.getByText(/ready to scan/i)).toBeVisible({ timeout: 10_000 });
  await expect(panel.getByTestId('score')).toHaveCount(0);
});
