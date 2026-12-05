// Which axe-core rules cost the most on a big page: each enabled rule is run alone on the 4k-node stress page.
import { readFileSync } from 'node:fs';
import { test } from '@playwright/test';
import { stressPage } from '../fixtures/generate';

test('axe cost per rule', async ({ page }) => {
  test.setTimeout(300_000);
  await page.setContent(stressPage(4000), { waitUntil: 'load' });
  await page.addScriptTag({ content: readFileSync('node_modules/axe-core/axe.min.js', 'utf8') });
  const rows = await page.evaluate(async () => {
    const axe = (window as unknown as { axe: { getRules: () => Array<{ ruleId: string; tags: string[] }>; run: (ctx: unknown, opts: unknown) => Promise<unknown> } }).axe;
    const ids = axe.getRules().map((r) => r.ruleId);
    const out: Array<[string, number]> = [];
    for (const id of ids) {
      const t = performance.now();
      try {
        await axe.run(document, { runOnly: { type: 'rule', values: [id] }, resultTypes: ['violations'], preload: false });
      } catch { /* a rule that cannot run here */ }
      out.push([id, Math.round(performance.now() - t)]);
    }
    return out;
  });
  rows.sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((s, r) => s + r[1], 0);
  console.log(`AXE sum of single-rule runs: ${total} ms over ${rows.length} rules`);
  for (const [id, ms] of rows.slice(0, 18)) console.log(`AXE ${String(ms).padStart(6)} ms  ${id}`);
  console.log(`AXE median rule: ${rows[Math.floor(rows.length / 2)]![1]} ms (fixed cost per run, the tree build)`);
});
