// Not a pass/fail test: prints what each browser API costs per element on the 10k-node stress page (no extension involved),
// so collection work is aimed at the real floor. Run with `npm run bench:collect`.
import { test } from '@playwright/test';
import { stressPage } from '../fixtures/generate';

test('collection cost floor per DOM operation', async ({ page }) => {
  await page.setContent(stressPage(10_000), { waitUntil: 'load' });
  const result = await page.evaluate(() => {
    const els = [...document.body.querySelectorAll('*')];
    const time = (name: string, fn: (el: Element) => unknown) => {
      const t = performance.now();
      for (const el of els) fn(el);
      return [name, Math.round((performance.now() - t) * 10) / 10] as const;
    };
    const out: Array<readonly [string, number]> = [];
    out.push(['elements', els.length] as const);
    out.push(time('getBoundingClientRect (first: includes layout)', (e) => e.getBoundingClientRect()));
    out.push(time('getBoundingClientRect (warm)', (e) => e.getBoundingClientRect()));
    out.push(time('getComputedStyle only', (e) => getComputedStyle(e)));
    out.push(time('gCS + color', (e) => getComputedStyle(e).color));
    out.push(time('gCS + 25 props', (e) => {
      const c = getComputedStyle(e);
      return [c.color, c.backgroundColor, c.backgroundImage, c.borderColor, c.borderWidth, c.borderRadius, c.boxShadow, c.fontFamily, c.fontSize, c.fontWeight, c.lineHeight, c.textAlign, c.padding, c.margin, c.gap, c.display, c.overflowX, c.overflowY, c.textOverflow, c.opacity, c.cursor, c.outline, c.backdropFilter, c.webkitLineClamp, c.pointerEvents];
    }));
    out.push(time('  of which shorthands: padding+margin+borderColor+borderWidth+borderRadius+outline+gap', (e) => {
      const c = getComputedStyle(e);
      return [c.padding, c.margin, c.borderColor, c.borderWidth, c.borderRadius, c.outline, c.gap];
    }));
    out.push(time('  longhands only (18 props)', (e) => {
      const c = getComputedStyle(e);
      return [c.color, c.backgroundColor, c.backgroundImage, c.boxShadow, c.fontFamily, c.fontSize, c.fontWeight, c.lineHeight, c.textAlign, c.display, c.overflowX, c.overflowY, c.textOverflow, c.opacity, c.cursor, c.backdropFilter, c.webkitLineClamp, c.pointerEvents];
    }));
    out.push(time('checkVisibility', (e) => e.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })));
    out.push(time('pseudo ::before + ::after (gCS + content)', (e) => [getComputedStyle(e, '::before').content, getComputedStyle(e, '::after').content]));
    out.push(time('children tag list', (e) => { const t: string[] = []; for (const c of e.children) t.push(c.localName); return t; }));
    out.push(time('scroll metrics', (e) => [e.scrollWidth, e.clientWidth, e.scrollHeight, e.clientHeight]));
    out.push(time('getAttribute x3', (e) => [e.getAttribute('role'), e.getAttribute('type'), e.getAttribute('tabindex')]));
    const snaps = els.map((e) => {
      const c = getComputedStyle(e);
      const r = e.getBoundingClientRect();
      return { id: 'e1', selector: 'div.a > p', tag: e.localName, rect: { x: r.x, y: r.y, width: r.width, height: r.height }, styles: { color: c.color, backgroundColor: c.backgroundColor, backgroundImage: c.backgroundImage, borderColor: c.borderColor, borderWidth: c.borderWidth, borderRadius: c.borderRadius, boxShadow: c.boxShadow, fontFamily: c.fontFamily, fontSize: c.fontSize, fontWeight: c.fontWeight, lineHeight: c.lineHeight, textAlign: c.textAlign, padding: c.padding, margin: c.margin, gap: c.gap, display: c.display, overflowX: c.overflowX, overflowY: c.overflowY, textOverflow: c.textOverflow, opacity: c.opacity, cursor: c.cursor, outline: c.outline, backdropFilter: c.backdropFilter, webkitLineClamp: c.webkitLineClamp, pointerEvents: c.pointerEvents } };
    });
    let t = performance.now();
    const json = JSON.stringify(snaps);
    out.push(['JSON.stringify(10k snapshots)', Math.round((performance.now() - t) * 10) / 10] as const);
    out.push(['  JSON size MB', Math.round(json.length / 1e5) / 10] as const);
    t = performance.now();
    JSON.parse(json);
    out.push(['JSON.parse', Math.round((performance.now() - t) * 10) / 10] as const);
    const distinct = new Set(snaps.map((s) => JSON.stringify(s.styles))).size;
    out.push(['distinct style sets', distinct] as const);
    return out;
  });
  for (const [k, v] of result) console.log(`BENCH ${k}: ${v}`);
});
