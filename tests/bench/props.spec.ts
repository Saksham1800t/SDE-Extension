// Per-property cost of reading computed styles for 10k elements, plus cheaper equivalents of the expensive shorthands.
import { test } from '@playwright/test';
import { stressPage } from '../fixtures/generate';

test('per-property computed style cost', async ({ page }) => {
  await page.setContent(stressPage(10_000), { waitUntil: 'load' });
  const rows = await page.evaluate(() => {
    const els = [...document.body.querySelectorAll('*')];
    const css = els.map((e) => getComputedStyle(e)); // style objects exist; the property reads below are what is timed
    const props = ['color', 'backgroundColor', 'backgroundImage', 'borderColor', 'borderWidth', 'borderRadius', 'boxShadow', 'fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'textAlign', 'padding', 'margin', 'gap', 'display', 'overflowX', 'overflowY', 'textOverflow', 'opacity', 'cursor', 'outline', 'backdropFilter', 'webkitLineClamp', 'pointerEvents',
      'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderTopColor', 'borderTopStyle', 'outlineStyle', 'outlineWidth',
      'borderTopLeftRadius', 'borderTopRightRadius', 'borderBottomRightRadius', 'borderBottomLeftRadius',
      'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'marginTop', 'marginRight', 'marginBottom', 'marginLeft', 'rowGap', 'columnGap', 'visibility', 'position', 'zIndex'];
    const out: Array<[string, number]> = [];
    for (const rep of [0, 1]) {
      for (const p of props) {
        const t = performance.now();
        for (const c of css) void (c as unknown as Record<string, string>)[p];
        const ms = Math.round((performance.now() - t) * 10) / 10;
        if (rep === 1) out.push([p, ms]);
      }
    }
    return out;
  });
  for (const [k, v] of rows) console.log(`PROP ${k.padEnd(24)} ${v}`);
});
