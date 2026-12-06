import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { openPanel, openSite, scanViaUi } from './helpers';

// The privacy fixture plants a secret of every kind the redactor knows in the page's text, names and attributes.
const SECRETS = ['sk-ant-api03', 'jane.doe@example.com', 'hunter2', 'csrf-token-value', '4111 1111', '415-555-0132', '3f2504e0'];

async function download(panel: Page, format: string): Promise<{ name: string; text: string }> {
  await panel.getByTestId('export-format').selectOption(format);
  const pending = panel.waitForEvent('download');
  await panel.getByTestId('export-download').click();
  const file = await pending;
  return { name: file.suggestedFilename(), text: readFileSync((await file.path())!, 'utf8') };
}

test('exports: Markdown, JSON and HTML hold the report and none of the planted secrets', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/privacy.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);

  const md = await download(panel, 'markdown');
  expect(md.name).toMatch(/^sde-deslop-report-\d{4}-\d{2}-\d{2}\.md$/);
  expect(md.text).toContain('# SDE-Deslop report');
  expect(md.text).toContain('## Categories');
  expect(md.text).toContain(`${siteOrigin}/privacy.html`);

  const json = await download(panel, 'json');
  expect(json.name).toMatch(/\.json$/);
  const parsed = JSON.parse(json.text) as { format: string; schemaVersion: number; page: { url: string | null }; issues: unknown[]; categories: unknown[] };
  expect(parsed).toMatchObject({ format: 'sde-deslop-report', schemaVersion: 3 });
  expect(parsed.categories).toHaveLength(7);
  expect(parsed.page.url).toBe(`${siteOrigin}/privacy.html`);

  const html = await download(panel, 'html');
  expect(html.name).toMatch(/\.html$/);
  expect(html.text).toContain("default-src 'none'");
  expect(html.text).not.toMatch(/<script|<link|<img|<iframe/i);

  for (const [kind, text] of [['markdown', md.text], ['json', json.text], ['html', html.text]] as const) {
    for (const s of SECRETS) expect(text, `${kind} leaked ${s}`).not.toContain(s);
  }

  // Without the address, the site does not appear anywhere in the file.
  await panel.getByTestId('export-url').uncheck();
  for (const f of ['markdown', 'json', 'html']) expect((await download(panel, f)).text, f).not.toContain('127.0.0.1');
});

test('the export button is available once the scan has finished', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/scan.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await expect(panel.getByTestId('export-download')).toBeEnabled();
});
