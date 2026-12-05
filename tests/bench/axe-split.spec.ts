// Do the heavy axe rules (target-size, link-in-text-block, color-contrast) and the rest want different chunk sizes?
// Total time over the whole 4k page for each rule family and chunk size (in cards of 10 elements), plain page, no extension.
import { readFileSync } from 'node:fs';
import { test } from '@playwright/test';
import { stressPage } from '../fixtures/generate';

test('axe: chunk size per rule family', async ({ page }) => {
  test.setTimeout(400_000);
  await page.setContent(stressPage(4000), { waitUntil: 'load' });
  await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
  const rows = await page.evaluate(async () => {
    type Axe = { run: (ctx: unknown, o: unknown) => Promise<unknown> };
    const axe = (window as unknown as { axe: Axe }).axe;
    const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
    const PAGE = ['document-title', 'html-has-lang', 'html-lang-valid', 'html-xml-lang-mismatch', 'bypass', 'meta-viewport', 'meta-viewport-large', 'meta-refresh', 'landmark-one-main', 'landmark-unique', 'landmark-no-duplicate-banner', 'landmark-no-duplicate-contentinfo', 'landmark-no-duplicate-main', 'landmark-banner-is-top-level', 'landmark-contentinfo-is-top-level', 'landmark-main-is-top-level', 'landmark-complementary-is-top-level', 'page-has-heading-one', 'region', 'heading-order', 'duplicate-id', 'duplicate-id-active', 'duplicate-id-aria', 'skip-link'];
    const HEAVY = ['target-size', 'link-in-text-block', 'color-contrast'];
    const disable = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, { enabled: false }]));
    const cards = [...document.querySelectorAll('.card')];
    const out: Array<[string, number, number, number]> = [];
    for (const [family, opts] of [
      ['cheap', { runOnly: { type: 'tag', values: TAGS }, rules: disable([...PAGE, ...HEAVY]) }],
      ['heavy', { runOnly: { type: 'rule', values: HEAVY } }],
    ] as const) {
      for (const per of [10, 20, 40, 80, 160, 400]) {
        const t = performance.now();
        let runs = 0;
        for (let i = 0; i < cards.length; i += per) {
          await axe.run({ include: cards.slice(i, i + per) }, { ...opts, resultTypes: ['violations'], preload: false, elementRef: true, iframes: false });
          runs++;
        }
        out.push([family, per * 10, runs, Math.round(performance.now() - t)]);
      }
    }
    return out;
  });
  for (const [family, els, runs, ms] of rows) console.log(`AXESPLIT ${family.padEnd(6)} chunk=${String(els).padStart(5)} elements  runs=${String(runs).padStart(3)}  total=${ms} ms`);
});
