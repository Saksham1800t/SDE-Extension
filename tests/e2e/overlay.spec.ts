import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, overlayState, rescanAndWait, scan, scanAndWait, sendViaPort } from './helpers';

const VIEW = { width: 900, height: 600 };
const near = (a: number, b: number, tol = 1.5) => Math.abs(a - b) <= tol;

test('Show on page outlines the culprit, scrolls it into view, and Hide restores the page exactly', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/overlay.html`, VIEW);
  const before = await site.evaluate(() => document.documentElement.outerHTML);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);
  await openTab(panel, /^issues/i);

  const card = panel.locator('[data-testid="issue"][data-rule-id="layout/horizontal-overflow"]');
  const button = card.getByRole('button', { name: /on page/i }); // "Show on page", then "Hide on page"
  expect(await site.evaluate(() => window.scrollY)).toBe(0); // the culprit is far below the fold
  await button.click();

  await expect(button).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByTestId('clear-highlight')).toBeVisible();
  await expect.poll(async () => (await overlayState(serviceWorker, tabId)).length).toBe(1);

  // Exactly one extra node, and it is the overlay host
  expect(await site.evaluate(() => [...document.documentElement.children].map((c) => c.localName).filter((n) => n === 'ui-lint-overlay').length)).toBe(1);

  const [box] = await overlayState(serviceWorker, tabId);
  const target = await site.evaluate(() => {
    const r = document.getElementById('culprit')!.getBoundingClientRect();
    return { x: r.left, y: r.top, width: r.width, height: r.height, scrollY: window.scrollY, vh: window.innerHeight };
  });
  expect(target.scrollY).toBeGreaterThan(0); // scrolled
  expect(await site.evaluate(() => window.scrollX)).toBe(0); // vertically only: a wide target must not push the page sideways
  expect(target.y).toBeGreaterThanOrEqual(0); // and now in view
  expect(target.y + target.height).toBeLessThanOrEqual(target.vh);
  expect(box!.severity).toBe('warning');
  expect(box!.label).toContain('Page scrolls horizontally');
  expect(near(box!.rect.x, target.x) && near(box!.rect.y, target.y)).toBe(true);
  expect(box!.drawn).not.toBeNull();
  expect(near(box!.drawn!.y, target.y)).toBe(true);
  expect(box!.drawn!.width).toBeLessThanOrEqual(VIEW.width); // clipped to the viewport, not 2000px wide
  expect(box!.borderWidth).toBe('2px'); // the closed-shadow stylesheet applied

  // Hide: the page is exactly as it was (apart from where it is scrolled)
  await button.click();
  await expect(button).toHaveAttribute('aria-pressed', 'false');
  await expect(panel.getByTestId('clear-highlight')).toHaveCount(0);
  await expect.poll(async () => site.evaluate(() => document.querySelectorAll('ui-lint-overlay').length)).toBe(0);
  expect(await site.evaluate(() => document.documentElement.outerHTML)).toBe(before);
  expect(await overlayState(serviceWorker, tabId)).toEqual([]);
});

test('the outline follows the element when the page scrolls', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/overlay.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);
  await openTab(panel, /^issues/i);
  await panel.locator('[data-rule-id="layout/horizontal-overflow"]').getByRole('button', { name: /show on page/i }).click();
  await expect.poll(async () => (await overlayState(serviceWorker, tabId)).length).toBe(1);

  const y0 = (await overlayState(serviceWorker, tabId))[0]!.drawn!.y;
  // The page is already scrolled to its end, so move up: the target moves down the screen by the same amount.
  await site.evaluate(() => window.scrollBy(0, -40));
  await expect.poll(async () => (await overlayState(serviceWorker, tabId))[0]!.drawn!.y, { timeout: 3000 }).toBeCloseTo(y0 + 40, 0);

  // Off screen: the box is hidden rather than drawn at a wrong place
  await site.evaluate(() => window.scrollTo(0, 0));
  await expect.poll(async () => (await overlayState(serviceWorker, tabId))[0]!.drawn, { timeout: 3000 }).toBeNull();
});

test('boxes for elements inside a same-origin iframe include the frame offset', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/overlay.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();
  const frames = await scan(panel, tabId);
  const inFrame = frames[0]!.elements.find((e) => e.documentId !== null && e.tagName === 'p')!;
  expect(inFrame).toBeTruthy();

  await sendViaPort(panel, { kind: 'overlay/highlight', tabId, items: [{ elementId: inFrame.id, severity: 'info', label: 'in frame' }], scroll: false });
  await expect.poll(async () => (await overlayState(serviceWorker, tabId)).length).toBe(1);

  const expected = await site.evaluate(() => {
    const f = document.getElementById('frame') as HTMLIFrameElement;
    const p = f.contentDocument!.querySelector('p')!.getBoundingClientRect();
    const fr = f.getBoundingClientRect();
    return { x: fr.left + f.clientLeft + p.left, y: fr.top + f.clientTop + p.top, width: p.width };
  });
  const [box] = await overlayState(serviceWorker, tabId);
  expect(near(box!.rect.x, expected.x)).toBe(true);
  expect(near(box!.rect.y, expected.y)).toBe(true);
  expect(expected.x).toBeGreaterThan(40 + 3); // the frame's margin and border are really in the sum
});

test('a fixed element is outlined without scrolling the page', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/overlay.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();
  const badge = (await scan(panel, tabId))[0]!.elements.find((e) => e.selector.includes('fixed-badge'))!;
  await site.evaluate(() => window.scrollTo(0, 300));
  await sendViaPort(panel, { kind: 'overlay/highlight', tabId, items: [{ elementId: badge.id, severity: 'critical', label: 'fixed' }], scroll: true });
  await expect.poll(async () => (await overlayState(serviceWorker, tabId)).length).toBe(1);
  expect(await site.evaluate(() => window.scrollY)).toBe(300);
  const [box] = await overlayState(serviceWorker, tabId);
  expect(box!.drawn).not.toBeNull();
});

test('the overlay is never part of a scan', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/overlay.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();
  const first = (await scan(panel, tabId))[0]!;
  const culprit = first.elements.find((e) => e.selector.includes('culprit'))!;

  await sendViaPort(panel, { kind: 'overlay/highlight', tabId, items: [{ elementId: culprit.id, severity: 'warning', label: 'x' }], scroll: false });
  await expect.poll(async () => (await overlayState(serviceWorker, tabId)).length).toBe(1);

  const second = (await scan(panel, tabId))[0]!;
  expect(second.elements.some((e) => e.tagName === 'ui-lint-overlay')).toBe(false);
  expect(second.elements).toHaveLength(first.elements.length);
});

test('it still draws on a page whose CSP forbids inline styles', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/csp-overlay.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();
  const target = (await scan(panel, tabId))[0]!.elements.find((e) => e.selector.includes('target'))!;
  await sendViaPort(panel, { kind: 'overlay/highlight', tabId, items: [{ elementId: target.id, severity: 'info', label: 'csp' }], scroll: false });
  await expect.poll(async () => (await overlayState(serviceWorker, tabId)).length).toBe(1);
  const [box] = await overlayState(serviceWorker, tabId);
  expect(box!.borderWidth).toBe('2px'); // a constructable stylesheet is not blocked by style-src
  expect(box!.drawn!.width).toBeGreaterThan(0);
});

test('a rescan clears the highlight, and an id the page no longer has draws nothing', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/overlay.html`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanAndWait(panel);
  await openTab(panel, /^issues/i);
  await panel.locator('[data-rule-id="layout/horizontal-overflow"]').getByRole('button', { name: /show on page/i }).click();
  await expect.poll(async () => (await overlayState(serviceWorker, tabId)).length).toBe(1);

  await rescanAndWait(panel);
  await expect.poll(async () => site.evaluate(() => document.querySelectorAll('ui-lint-overlay').length)).toBe(0);

  await sendViaPort(panel, { kind: 'overlay/highlight', tabId, items: [{ elementId: 'nope-1', severity: 'info', label: 'ghost' }], scroll: true });
  expect(await overlayState(serviceWorker, tabId)).toEqual([]);
  expect(await site.evaluate(() => document.querySelectorAll('ui-lint-overlay').length)).toBe(0);
});
