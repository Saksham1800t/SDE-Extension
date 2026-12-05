import { test, expect } from './fixtures';
import { openPanel, openSite, scan } from './helpers';

test('scanner walks open/closed shadow roots and same-origin frames', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/scan.html`);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await expect(panel.getByText(/access granted/i)).toBeVisible();

  const frames = await scan(panel, tabId);
  // The same-origin iframe is scanned by its parent, so only the top frame reports.
  expect(Object.keys(frames)).toEqual(['0']);
  const top = frames[0]!;
  const els = top.elements;
  const by = (pred: (e: (typeof els)[number]) => boolean) => els.filter(pred);

  expect(top.meta).toMatchObject({ context: 'main', closedShadowRootsScanned: 1 });
  expect(els.every((e) => e.frameId === 0)).toBe(true);

  // Shadow roots
  expect(by((e) => e.context === 'shadow-open').map((e) => e.tagName).sort()).toEqual(['button', 'p']);
  expect(by((e) => e.context === 'shadow-closed').map((e) => e.tagName)).toEqual(['p']);
  // Same-origin frame
  expect(by((e) => e.context === 'iframe-same-origin').map((e) => e.tagName)).toEqual(expect.arrayContaining(['p', 'button']));
  // Head / scripts / styles are skipped
  expect(by((e) => ['script', 'style', 'head', 'title'].includes(e.tagName))).toHaveLength(0);

  // Styles, roles, visibility, text length
  const save = by((e) => e.tagName === 'button' && e.context === 'main')[0]!;
  expect(save.role).toBe('button');
  expect(save.visible).toBe(true);
  expect(save.textLength).toBe(4);
  expect(save.styles.backgroundColor).toBe('rgb(37, 99, 235)');
  expect(save.styles.borderRadius).toBe('6px');
  expect(save.rectDoc.width).toBeGreaterThan(0);

  const gone = by((e) => e.selector.includes('#gone'))[0]!;
  expect(gone.visible).toBe(false);

  // Pseudo-elements: readable text vs icon glyph; nothing for elements without generated content
  expect(by((e) => e.pseudo?.before?.contentKind === 'text')).toHaveLength(1);
  expect(by((e) => e.pseudo?.before?.contentKind === 'decorative')).toHaveLength(1);
  expect(by((e) => e.tagName === 'h1')[0]!.pseudo).toBeUndefined();

  // Scroll containers are linked by registry id
  const inner = by((e) => e.selector.includes('#inner') || e.textLength === 4 && e.tagName === 'div')[0]!;
  expect(inner.positioning.scrollContainerId).toBeTruthy();

  // Selectors: stable test id anchors the path; hash-like ids are not used
  expect(by((e) => e.tagName === 'h1')[0]!.selector).toMatch(/^main\[data-testid="root-main"\] > h1$/);
  expect(by((e) => e.textLength === 7 && e.tagName === 'div' && e.context === 'main').some((e) => e.selector.includes('a1b2c3d4'))).toBe(false);

  // Ids are unique per element
  expect(new Set(els.map((e) => e.id)).size).toBe(els.length);
  // Source hints are only collected on dev origins and only from data-source (none in this fixture)
  expect(els.some((e) => e.sourceHint)).toBe(false);
});

test('scanner never writes to the host page', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/scan.html`);
  const before = await site.evaluate(() => document.documentElement.outerHTML);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await expect(panel.getByText(/access granted/i)).toBeVisible();
  await scan(panel, tabId);
  expect(await site.evaluate(() => document.documentElement.outerHTML)).toBe(before);
});

test('scanning an uninstrumented tab reports a clear error', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/scan.html`);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await expect(scan(panel, tabId)).rejects.toThrow(/not instrumented/i);
});
