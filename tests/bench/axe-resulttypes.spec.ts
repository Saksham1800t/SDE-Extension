// Does asking axe for 'passes' (which we discard, keeping only "the rule applied") cost much? Full tag set, one page, several chunk sizes.
import { readFileSync } from 'node:fs';
import { test } from '@playwright/test';
import { stressPage } from '../fixtures/generate';

test('axe: resultTypes cost', async ({ page }) => {
  test.setTimeout(400_000);
  await page.setContent(stressPage(4000), { waitUntil: 'load' });
  await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
  const rows = await page.evaluate(async () => {
    type Axe = { run: (ctx: unknown, o: unknown) => Promise<{ passes: Array<{ id: string; nodes: unknown[] }>; violations: unknown[]; incomplete: unknown[] }> };
    const axe = (window as unknown as { axe: Axe }).axe;
    const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];
    const cards = [...document.querySelectorAll('.card')];
    const out: Array<[string, number, number, number, number]> = [];
    for (const rt of [['violations', 'incomplete', 'passes'], ['violations', 'incomplete']] as const) {
      for (const per of [40, 60, 160, 400]) {
        const t = performance.now();
        let passRules = 0;
        let passNodes = 0;
        for (let i = 0; i < cards.length; i += per) {
          const r = await axe.run({ include: cards.slice(i, i + per) }, { runOnly: { type: 'tag', values: TAGS }, resultTypes: [...rt], preload: false, elementRef: true, iframes: false });
          passRules += r.passes.length;
          passNodes += r.passes.reduce((n, p) => n + p.nodes.length, 0);
        }
        out.push([rt.join('+'), per * 10, Math.round(performance.now() - t), passRules, passNodes]);
      }
    }
    return out;
  });
  for (const [rt, els, ms, pr, pn] of rows) console.log(`AXERT ${rt.padEnd(30)} chunk=${String(els).padStart(5)}  total=${String(ms).padStart(6)} ms  passRules=${pr} passNodes=${pn}`);
});
