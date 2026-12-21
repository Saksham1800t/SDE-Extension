import { readFileSync } from 'node:fs';
import { test, expect } from './fixtures';
import { openPanel, openSite, openTab, rescanAndWait, scanViaUi } from './helpers';

test('baselines: save a scan, break the page, see the regression, keep it across a reload', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  // Nothing saved yet.
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-none')).toBeVisible();
  await panel.getByTestId('baseline-name').fill('clean page');
  await panel.getByTestId('baseline-save').click();
  await expect(panel.getByTestId('baseline-select')).toContainText('clean page');
  await expect(panel.getByTestId('baseline-verdict')).toContainText('No changes');
  await expect(panel.getByTestId('baseline-diff')).toHaveAttribute('data-regressed', 'false');

  // What is kept is a summary: no selectors, element ids or page text.
  const stored = await panel.evaluate(async () => JSON.stringify((await chrome.storage.local.get('sde-deslop-baselines'))['sde-deslop-baselines']));
  expect(stored).toContain('clean page');
  expect(stored).not.toMatch(/selector|elementIds|evidence|Layout fixture|truncated/);

  // Break the page: something wider than the screen.
  await site.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div id="wide" style="width: 2400px; height: 12px; background: #94a3b8"></div>'));
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-diff')).toHaveAttribute('data-regressed', 'true');
  await expect(panel.getByTestId('baseline-verdict')).toContainText('Regression');
  await expect(panel.getByTestId('baseline-added')).toContainText(/scrolls sideways|overflow|horizontal/i);
  await expect(panel.getByTestId('baseline-score')).toContainText('→');

  // Put it back: the finding is resolved and nothing got worse.
  await site.evaluate(() => document.getElementById('wide')?.remove());
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-verdict')).toContainText('No changes');

  // Saved in this browser: still there after the panel is reloaded, and removable.
  await panel.reload();
  await panel.getByRole('button', { name: /scan page/i }).click();
  await panel.locator('[data-testid=health-report][data-a11y=done]').waitFor({ timeout: 60_000 });
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-select')).toContainText('clean page');
  await panel.getByTestId('baseline-delete').click();
  await expect(panel.getByTestId('baseline-none')).toBeVisible();
});

test('a baseline does not apply to another page', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const first = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, first.tabId, siteOrigin);
  await scanViaUi(panel);
  await openTab(panel, /^baseline/i);
  await panel.getByTestId('baseline-save').click();
  await expect(panel.getByTestId('baseline-select')).toBeVisible();

  await first.site.goto(`${siteOrigin}/scan.html`);
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-none')).toBeVisible();
});

test('a comparison with a baseline can be saved as a file, and holds the regression and no selectors', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await openTab(panel, /^baseline/i);
  await panel.getByTestId('baseline-name').fill('before the banner');
  await panel.getByTestId('baseline-save').click();
  await expect(panel.getByTestId('baseline-select')).toContainText('before the banner');

  await site.evaluate(() => document.body.insertAdjacentHTML('beforeend', '<div id="wide" style="width: 2400px; height: 12px; background: #94a3b8"></div>'));
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-verdict')).toContainText('Regression');

  const save = async (format: string) => {
    await panel.getByTestId('compare-export-format').selectOption(format);
    const pending = panel.waitForEvent('download');
    await panel.getByTestId('compare-export-download').click();
    const file = await pending;
    return { name: file.suggestedFilename(), text: readFileSync((await file.path())!, 'utf8') };
  };

  const md = await save('markdown');
  expect(md.name).toMatch(/^sde-deslop-comparison-\d{4}-\d{2}-\d{2}\.md$/);
  expect(md.text).toContain('# SDE-Deslop comparison');
  expect(md.text).toContain('**Regression: something got worse since the baseline.**');
  expect(md.text).toContain('before the banner');
  expect(md.text).toMatch(/## New findings \(\d+\)/);
  expect(md.text).not.toMatch(/#wide|selector|elementIds/);

  const json = await save('json');
  const parsed = JSON.parse(json.text) as { format: string; verdict: string; newFindings: Array<{ ruleId: string }>; page: { url: string | null } };
  expect(parsed).toMatchObject({ format: 'sde-deslop-comparison', verdict: 'regression' });
  expect(parsed.newFindings.map((f) => f.ruleId)).toContain('layout/horizontal-overflow');
  expect(parsed.page.url).toBe(`${siteOrigin}/layout-ok.html`);

  await panel.getByTestId('compare-export-url').uncheck();
  const html = await save('html');
  expect(html.text).toContain("default-src 'none'");
  expect(html.text).not.toContain('127.0.0.1');
  expect(html.text).not.toMatch(/<script|<link|<img|<iframe/i);

  await panel.getByTestId('baseline-delete').click();
});

test('a baseline can be renamed and widened to other pages, and a pattern that would hide it is refused', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const first = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, first.tabId, siteOrigin);
  await scanViaUi(panel);
  await openTab(panel, /^baseline/i);
  await panel.getByTestId('baseline-name').fill('first draft');
  await panel.getByTestId('baseline-save').click();
  await expect(panel.getByTestId('baseline-select')).toContainText('first draft');

  await panel.getByTestId('baseline-edit').click();
  await panel.getByTestId('baseline-edit-name').fill('site-wide');
  await panel.getByTestId('baseline-edit-pattern').fill(`${siteOrigin}/nowhere/*`);
  await panel.getByTestId('baseline-edit-save').click();
  await expect(panel.getByTestId('baseline-edit-error')).toContainText(/still match/); // nothing changed
  await expect(panel.getByTestId('baseline-select')).toContainText('first draft');

  await panel.getByTestId('baseline-edit-pattern').fill(`${siteOrigin}/*`);
  await panel.getByTestId('baseline-edit-save').click();
  await expect(panel.getByTestId('baseline-edit-form')).toHaveCount(0);
  await expect(panel.getByTestId('baseline-select')).toContainText('site-wide');

  // The widened baseline now applies to another page on the site (the exact-page one did not: see the test above).
  await first.site.goto(`${siteOrigin}/scan.html`);
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-select')).toContainText('site-wide');
  await panel.getByTestId('baseline-delete').click();
});

test('a baseline can be widened to every screen size, and is then found at another size', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const first = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 1280, height: 800 });
  const panel = await openPanel(context, extensionId, first.tabId, siteOrigin);
  await scanViaUi(panel);
  await openTab(panel, /^baseline/i);
  await panel.getByTestId('baseline-name').fill('wide screen');
  await panel.getByTestId('baseline-save').click();
  await expect(panel.getByTestId('baseline-select')).toContainText('wide screen');
  await expect(panel.getByTestId('baseline-select')).not.toContainText('any size');

  // At another screen size the baseline does not apply...
  await first.site.setViewportSize({ width: 390, height: 800 });
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-none')).toBeVisible();

  // ...until it is widened, from the size it was saved at.
  await first.site.setViewportSize({ width: 1280, height: 800 });
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await panel.getByTestId('baseline-edit').click();
  await expect(panel.getByTestId('baseline-edit-size')).toHaveValue('here');
  await panel.getByTestId('baseline-edit-size').selectOption('any');
  await panel.getByTestId('baseline-edit-save').click();
  await expect(panel.getByTestId('baseline-select')).toContainText('any size');

  await first.site.setViewportSize({ width: 390, height: 800 });
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await expect(panel.getByTestId('baseline-select')).toContainText('wide screen');
  await expect(panel.getByTestId('baseline-diff')).toBeVisible();
  await panel.getByTestId('baseline-delete').click();
});

test('a baseline can be saved as a file and imported again, and one made for another page can be moved here', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(120_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/layout-ok.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await openTab(panel, /^baseline/i);
  await panel.getByTestId('baseline-name').fill('shared');
  await panel.getByTestId('baseline-save').click();

  const pending = panel.waitForEvent('download');
  await panel.getByTestId('baseline-download').click();
  const download = await pending;
  expect(download.suggestedFilename()).toMatch(/^sde-deslop-baseline-\d{4}-\d{2}-\d{2}\.json$/);
  const text = readFileSync((await download.path())!, 'utf8');
  expect(JSON.parse(text)).toMatchObject({ format: 'sde-deslop-baseline', formatVersion: 1, baseline: { name: 'shared' } });
  expect(text).not.toMatch(/selector|elementIds/);

  const load = (name: string, body: string) => panel.getByTestId('baseline-import').setInputFiles({ name, mimeType: 'application/json', buffer: Buffer.from(body) });
  const result = panel.getByTestId('baseline-import-result');

  await panel.getByTestId('baseline-delete').click();
  await expect(panel.getByTestId('baseline-none')).toBeVisible();
  await load('baseline.json', text);
  await expect(result).toContainText('Imported “shared”');
  await expect(panel.getByTestId('baseline-select')).toContainText('shared');
  await expect(panel.getByTestId('baseline-verdict')).toContainText('No changes');

  await load('baseline.json', text);
  await expect(result).toContainText('already saved');
  await expect(panel.getByTestId('baseline-select').locator('option')).toHaveCount(1);

  await load('report.json', JSON.stringify({ format: 'sde-deslop-report' }));
  await expect(result).toContainText('exported report');

  // On another page the imported baseline is not listed until it is moved there.
  await panel.getByTestId('baseline-delete').click();
  await site.goto(`${siteOrigin}/scan.html`);
  await rescanAndWait(panel);
  await openTab(panel, /^baseline/i);
  await load('baseline.json', text);
  await expect(result).toContainText('not listed for this page');
  await expect(panel.getByTestId('baseline-none')).toBeVisible();
  await panel.getByTestId('baseline-import-here').click();
  await expect(result).toContainText('now applies to this page');
  await expect(panel.getByTestId('baseline-select')).toContainText('shared');
  await expect(panel.getByTestId('baseline-diff')).toBeVisible();
  await panel.getByTestId('baseline-delete').click();
});
