import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, rescanAndWait, scanViaUi } from './helpers';

const DESKTOP = { width: 800, height: 600 };

test('overflow culprit is reported once; clipped and descendant boxes are not', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-overflow.html`, DESKTOP);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = (await scanViaUi(panel)).filter((i) => i.ruleId === 'layout/horizontal-overflow');
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatchObject({ severity: 'warning', confidence: 'definite', outcome: 'fail' });
  expect(issues[0]!.text).toContain('div#culprit');
  expect(issues[0]!.text).not.toContain('clipped-child');
  expect(issues[0]!.text).not.toMatch(/\.inside/);
});

test('main content wider than the viewport is a critical layout issue', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-critical.html`, DESKTOP);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = (await scanViaUi(panel)).filter((i) => i.ruleId === 'layout/horizontal-overflow');
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatchObject({ severity: 'critical', outcome: 'fail' });
  expect(issues[0]!.text).toContain('critical · layout');
});

test('truncation with an ellipsis and a single scroll region produce no issues', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, DESKTOP);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  expect(await scanViaUi(panel)).toEqual([]);
  await openTab(panel, /^issues/i);
  await expect(panel.getByTestId('no-issues')).toBeVisible();
});

test('clipped text and nested scroll containers are found', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-text.html`, DESKTOP);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  const issues = await scanViaUi(panel);
  const clipped = issues.filter((i) => i.ruleId === 'layout/clipped-text');
  expect(clipped).toHaveLength(1); // two similar elements, grouped
  expect(clipped[0]!.text).toContain('× 2');
  expect(clipped[0]).toMatchObject({ confidence: 'likely', severity: 'warning' });
  const nested = issues.filter((i) => i.ruleId === 'layout/nested-scroll');
  expect(nested).toHaveLength(1);
  expect(nested[0]).toMatchObject({ confidence: 'heuristic' });
  expect(nested[0]!.text).toContain('div#outer');
});

test('fixed bars covering a phone screen are flagged, but not on desktop', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const phone = await openSite(context, serviceWorker, `${siteOrigin}/layout-mobile.html`, { width: 375, height: 800 });
  const panel = await openPanel(context, extensionId, phone.tabId, siteOrigin);
  const issues = (await scanViaUi(panel)).filter((i) => i.ruleId === 'layout/fixed-obstruction');
  expect(issues).toHaveLength(1);
  expect(issues[0]!.text).toMatch(/34%/);

  await phone.site.setViewportSize({ width: 1280, height: 800 });
  await rescanAndWait(panel);
  await openTab(panel, /^issues/i);
  await expect(panel.getByTestId('issues')).toBeVisible(); // the tab is really open, so the next check is not vacuous
  await expect(panel.locator('[data-rule-id="layout/fixed-obstruction"]')).toHaveCount(0);
});
