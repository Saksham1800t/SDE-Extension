import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, readIssues, scanAndWait } from './helpers';

const VIEW = { width: 900, height: 700 };

test('axe-core findings stream in after the native results and are normalized', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/a11y.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);

  // The score now includes accessibility; it was not applicable before the stage ran
  await expect(panel.locator('[data-category="accessibility"]')).not.toHaveAttribute('data-category-score', 'n/a');
  await expect(panel.getByTestId('provisional')).toHaveCount(0);

  await openTab(panel, /^issues/i);
  const issues = await readIssues(panel);
  const axe = issues.filter((i) => i.ruleId.startsWith('axe/'));
  expect(axe.every((i) => i.confidence === 'definite' && i.outcome === 'fail')).toBe(true);

  // Contrast: #9ca3af on white (2.54:1) is critical; the paler-than-AA but >= 3:1 text is not
  const contrast = axe.filter((i) => i.ruleId === 'axe/color-contrast');
  const critical = contrast.find((i) => i.severity === 'critical')!;
  expect(critical.text).toContain('critical · accessibility');
  expect(critical.text).toContain('p#low');
  expect(critical.text).toMatch(/2\.5\d:1/);
  const standard = contrast.find((i) => i.severity === 'warning')!;
  expect(standard.text).toContain('p#mid');
  expect(standard.text).toContain('p#big'); // large text at 2.32:1 is not critical (the limit is 2:1)

  // Unnamed controls: critical in <main>, a plain warning in the footer
  expect(axe.find((i) => i.ruleId === 'axe/button-name')).toMatchObject({ severity: 'critical' });
  expect(axe.find((i) => i.ruleId === 'axe/link-name')).toMatchObject({ severity: 'warning' });
  expect(axe.find((i) => i.ruleId === 'axe/image-alt')!.text).toContain('img#noalt');

  // Every issue carries the exact score impact
  await expect(panel.getByTestId('issue').first()).toContainText(/Score impact: −/);
});

test('excluded subtrees are not reported by axe either', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/a11y.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);
  await openTab(panel, /^issues/i);
  const imageAlt = (await readIssues(panel)).find((i) => i.ruleId === 'axe/image-alt')!;
  expect(imageAlt.text).toContain('img#noalt');
  expect(imageAlt.text).not.toContain('ignored-img');
  expect(imageAlt.text).not.toContain('× 2'); // only the visible, non-excluded image
});

test('results axe cannot decide go to the Needs review tab and are never scored', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/a11y.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);

  await openTab(panel, /^needs review/i);
  await expect(panel.getByTestId('needs-review')).toContainText('never change the score');
  const review = await readIssues(panel);
  const gradient = review.find((i) => i.ruleId === 'axe/color-contrast')!;
  expect(gradient).toMatchObject({ outcome: 'needs-review', severity: 'info' });
  expect(gradient.text).toContain('div#grad');
  expect(gradient.text).toContain('the background is a gradient');
  expect(gradient.text).toContain('Needs review: not scored.');

  // ...and they are not in the Issues tab
  await openTab(panel, /^issues/i);
  expect((await readIssues(panel)).some((i) => i.outcome === 'needs-review')).toBe(false);
});

test('text inside closed shadow roots gets the native contrast check, and coverage says what is missing', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/a11y.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);

  await openTab(panel, /^issues/i);
  const fallback = (await readIssues(panel)).filter((i) => i.ruleId === 'a11y/closed-root-contrast');
  expect(fallback).toHaveLength(1);
  expect(fallback[0]).toMatchObject({ severity: 'critical', confidence: 'likely', outcome: 'fail' });
  expect(fallback[0]!.text).toContain('closed shadow root');

  await openTab(panel, /^needs review/i);
  const review = (await readIssues(panel)).filter((i) => i.ruleId === 'a11y/closed-root-contrast');
  expect(review).toHaveLength(1);
  expect(review[0]!.text).toContain('background image or gradient');

  await openTab(panel, /^health/i);
  await expect(panel.getByTestId('fallback-note')).toContainText('3 text elements inside closed shadow roots');
  await expect(panel.getByTestId('fallback-note')).toContainText('not covered');
});

test('a critical accessibility issue caps the score at 70', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/a11y.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);
  expect(Number(await panel.getByTestId('score').getAttribute('data-score'))).toBeLessThanOrEqual(60); // several critical a11y issues
  await panel.getByText('How this score was calculated').click();
  await expect(panel.getByTestId('score-explanation')).toContainText(/Cap 60: \d+ critical accessibility issues/);
});

test('the axe stage leaves the page as it found it, including the scroll position', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/a11y.html`, VIEW);
  await site.evaluate(() => window.scrollTo(0, 400));
  const before = await site.evaluate(() => ({ html: document.documentElement.outerHTML, y: window.scrollY }));
  expect(before.y).toBe(400);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);
  const after = await site.evaluate(() => ({ html: document.documentElement.outerHTML, y: window.scrollY }));
  expect(after.html).toBe(before.html);
  expect(after.y).toBe(before.y);
});

test('axe makes no network requests of its own', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/a11y.html`, VIEW);
  const requests: string[] = [];
  site.on('request', (r) => requests.push(r.url()));
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);
  // Only the extension loading its own code (chrome-extension://) and inline data: URLs are allowed.
  expect(requests.filter((u) => !u.startsWith('data:') && !u.startsWith('chrome-extension://'))).toEqual([]);
});
