// Viewport-first scanning (PLAN §9.1a) on a tall page: the first screen is reported first, the rest follows, and the two
// phases together are exactly one full scan.
import { test, expect } from './fixtures';
import { axeFindings, openPanel, openSite, readIssues, scan, scanPhased, openTab } from './helpers';

const VIEW = { width: 1280, height: 720 };
const PAGE = '/gen/phased.html';

async function grantAndOpen(
  context: Parameters<typeof openSite>[0],
  serviceWorker: Parameters<typeof openSite>[1],
  extensionId: string,
  siteOrigin: string,
) {
  const { tabId, site } = await openSite(context, serviceWorker, `${siteOrigin}${PAGE}`, VIEW);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await expect(panel.getByText(/access granted/i)).toBeVisible();
  return { tabId, site, panel };
}

test('native: viewport + rest are exactly one full scan, with no element twice', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId, panel } = await grantAndOpen(context, serviceWorker, extensionId, siteOrigin);

  const full = (await scan(panel, tabId))[0]!;
  const phased = await scanPhased(panel, tabId);

  const sel = (els: Array<{ selector: string }>) => els.map((e) => e.selector);
  const viewportSel = sel(phased.viewport.elements);
  const restSel = sel(phased.rest.elements);

  // A tall page is not "small": the viewport request must not have done everything.
  expect((phased.viewport.meta as { coversPage?: boolean }).coversPage).toBe(false);
  expect(viewportSel.length).toBeGreaterThan(20);
  expect(viewportSel.length).toBeLessThan(full.elements.length / 4);
  expect(viewportSel.some((s) => s.includes('top-noalt'))).toBe(true);
  expect(viewportSel.some((s) => s.includes('far-noalt'))).toBe(false);
  expect(restSel.some((s) => s.includes('far-noalt'))).toBe(true);

  // Disjoint, and together the same elements as a single pass.
  expect(viewportSel.filter((s) => new Set(restSel).has(s))).toEqual([]);
  expect([...viewportSel, ...restSel].sort()).toEqual(sel(full.elements).sort());

  // The viewport pass reads each element with the same data as a full pass does (spot check on the first-screen image).
  const a = phased.viewport.elements.find((e) => (e as { selector: string }).selector.includes('top-noalt')) as { tagName: string; rectDoc: unknown };
  const b = full.elements.find((e) => e.selector.includes('top-noalt'))!;
  expect(a.tagName).toBe(b.tagName);
  expect(a.rectDoc).toEqual(b.rectDoc);
});

test('axe: viewport findings come first, and viewport + rest equal one full run', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId, panel } = await grantAndOpen(context, serviceWorker, extensionId, siteOrigin);

  const full = await axeFindings(panel, tabId, false);
  const phased = await axeFindings(panel, tabId, true);

  expect(phased.duplicates).toEqual([]);
  expect(phased.keys).toEqual(full.keys);
  expect(phased.elementsChecked).toBeGreaterThan(0);

  // The image in the first screen is found by the viewport request; the ones far below are not.
  expect(phased.firstRequestKeys.some((k) => k.startsWith('image-alt|violation'))).toBe(true);
  expect(phased.firstRequestKeys.length).toBeLessThan(phased.keys.length);
  expect(full.keys.filter((k) => k.startsWith('image-alt|violation')).length).toBe(2);
});

test('panel: first-screen results appear as preliminary, the full result replaces them', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { panel } = await grantAndOpen(context, serviceWorker, extensionId, siteOrigin);
  await panel.getByRole('button', { name: /scan page/i }).click();

  const report = panel.getByTestId('health-report');
  await expect(report).toHaveAttribute('data-coverage', 'viewport', { timeout: 15_000 });
  await expect(panel.getByTestId('coverage-note')).toBeVisible();

  await expect(report).toHaveAttribute('data-a11y', 'done', { timeout: 90_000 });
  await expect(report).toHaveAttribute('data-coverage', 'full');
  await expect(panel.getByTestId('coverage-note')).toHaveCount(0);

  // After completion both the first-screen and the far-below issues are reported, each once.
  await openTab(panel, /^issues/i);
  const issues = await readIssues(panel);
  const imageAlt = issues.filter((i) => i.ruleId === 'axe/image-alt');
  expect(imageAlt.length).toBeGreaterThan(0);
  expect(imageAlt.some((i) => i.text.includes('top-noalt'))).toBe(true);
  expect(imageAlt.some((i) => i.text.includes('far-noalt'))).toBe(true);
  expect(new Set(issues.map((i) => i.text)).size).toBe(issues.length);
});
