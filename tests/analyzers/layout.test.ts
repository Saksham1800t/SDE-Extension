import { describe, expect, it } from 'vitest';
import { analyzeLayout, LAYOUT_RULES, unionArea } from '../../src/analyzers/layout';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import type { ElementSnapshot, FrameSnapshot } from '../../src/types/snapshot';
import { el, type ElOpts } from './factory';

function frame(elements: ElementSnapshot[], o: { vw?: number; vh?: number; sw?: number; cw?: number } = {}): FrameSnapshot {
  const vw = o.vw ?? 1000;
  return {
    frameId: 0, origin: 'http://x', url: 'http://x/', context: 'main', viewport: { width: vw, height: o.vh ?? 800},
    documentScroll: { scrollWidth: o.sw ?? vw, clientWidth: o.cw ?? vw }, closedShadowRootsScanned: 0, excludedSubtrees: 0, elements,
  };
}
const run = (f: FrameSnapshot) => analyzeLayout([f], cfg);
const ofRule = (issues: ReturnType<typeof run>, ruleId: string) => issues.filter((i) => i.ruleId === ruleId);

describe('unionArea', () => {
  it('handles disjoint, overlapping, nested and empty rects', () => {
    const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
    expect(unionArea([])).toBe(0);
    expect(unionArea([r(0, 0, 10, 10), r(20, 0, 10, 10)])).toBe(200);
    expect(unionArea([r(0, 0, 10, 10), r(5, 5, 10, 10)])).toBe(175);
    expect(unionArea([r(0, 0, 10, 10), r(2, 2, 3, 3)])).toBe(100);
    expect(unionArea([r(0, 0, 10, 10), r(0, 0, 10, 10)])).toBe(100);
    expect(unionArea([r(0, 0, 0, 10)])).toBe(0);
  });
});

describe('horizontal overflow', () => {
  const overflowFrame = (els: ElementSnapshot[]) => frame(els, { sw: 1400, cw: 1000 });
  const body = (o: ElOpts = {}) => el({ id: 'body', tag: 'body', width: 1000, height: 2000, ...o });

  it('reports nothing when the page does not overflow', () => {
    expect(run(frame([body(), el({ parentId: 'body', width: 900 })]))).toEqual([]);
  });
  it('ignores sub-pixel overflow within the tolerance', () => {
    expect(run(frame([body()], { sw: 1001, cw: 1000 }))).toEqual([]);
  });

  it('reports only the outermost culprit, not its descendants', () => {
    const els = [body(), el({ id: 'wide', parentId: 'body', width: 1400, height: 100 }), el({ id: 'inner', parentId: 'wide', width: 1300, height: 20, left: 100 })];
    const [issue, ...rest] = ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow);
    expect(rest).toEqual([]);
    expect(issue).toMatchObject({ severity: 'warning', confidence: 'definite', outcome: 'fail', category: 'layout-responsive', occurrenceCount: 1, elementIds: ['wide'] });
    expect(issue!.criticalDomain).toBeUndefined();
    expect(issue!.evidence).toMatchObject({ scrollWidth: '1400', clientWidth: '1000', worstOverflowPx: '400' });
    expect(issue!.fix).toMatch(/max-width: 100%/);
  });

  it('does not blame elements clipped by an ancestor (hidden, auto, scroll, clip)', () => {
    for (const overflowX of ['hidden', 'auto', 'scroll', 'clip']) {
      const els = [body(), el({ id: 'clipper', parentId: 'body', width: 500, styles: { overflowX } }), el({ id: 'wide', parentId: 'clipper', width: 1400 })];
      const issues = ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow);
      expect(issues, overflowX).toHaveLength(1);
      expect(issues[0]).toMatchObject({ outcome: 'needs-review', severity: 'info', confidence: 'heuristic', occurrenceCount: 0 });
    }
  });
  it('still finds a real culprit next to a clipped one', () => {
    const els = [
      body(), el({ id: 'clipper', parentId: 'body', width: 500, styles: { overflowX: 'hidden' } }), el({ id: 'hidden-wide', parentId: 'clipper', width: 1400 }),
      el({ id: 'real', parentId: 'body', width: 1400, top: 300 }),
    ];
    const issues = ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow);
    expect(issues).toHaveLength(1);
    expect(issues[0]!.elementIds).toEqual(['real']);
  });
  it('an absolutely positioned box escapes a static overflow:hidden ancestor, but not a positioned one', () => {
    const mk = (clipperPos: string) => [
      body(), el({ id: 'clipper', parentId: 'body', width: 500, position: clipperPos, styles: { overflowX: 'hidden' } }),
      el({ id: 'abs', parentId: 'clipper', width: 1400, position: 'absolute' }),
    ];
    expect(ofRule(run(overflowFrame(mk('static'))), LAYOUT_RULES.overflow)[0]).toMatchObject({ outcome: 'fail', elementIds: ['abs'] });
    expect(ofRule(run(overflowFrame(mk('relative'))), LAYOUT_RULES.overflow)[0]).toMatchObject({ outcome: 'needs-review' });
  });
  it('skips fixed and invisible elements', () => {
    const els = [body(), el({ id: 'fx', parentId: 'body', width: 1400, position: 'fixed' }), el({ id: 'inv', parentId: 'body', width: 1400, visible: false })];
    expect(ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow)[0]).toMatchObject({ outcome: 'needs-review' });
  });
  it('ignores elements of same-origin iframe documents', () => {
    const els = [body(), el({ id: 'in-frame', documentId: 'iframe1', width: 1400 })];
    expect(ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow)[0]).toMatchObject({ outcome: 'needs-review' });
  });

  describe('severity', () => {
    it('is critical (layout) when the culprit contains the main landmark', () => {
      const els = [body(), el({ id: 'wrap', parentId: 'body', width: 1400, height: 100 }), el({ id: 'm', tag: 'main', parentId: 'wrap', width: 1000, height: 50 })];
      const [issue] = ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow);
      expect(issue).toMatchObject({ severity: 'critical', criticalDomain: 'layout', confidence: 'definite', title: expect.stringMatching(/main content/i) });
    });
    it('is critical when the culprit is the main landmark itself (by role)', () => {
      const els = [body(), el({ id: 'm', parentId: 'body', role: 'main', width: 1400, height: 50 })];
      expect(ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow)[0]!.severity).toBe('critical');
    });
    it('is critical when the culprit is taller than 30% of the viewport, warning otherwise', () => {
      const tall = ofRule(run(overflowFrame([body(), el({ parentId: 'body', width: 1400, height: 241 })])), LAYOUT_RULES.overflow)[0]!;
      const short = ofRule(run(overflowFrame([body(), el({ parentId: 'body', width: 1400, height: 240 })])), LAYOUT_RULES.overflow)[0]!;
      expect(tall.severity).toBe('critical');
      expect(short.severity).toBe('warning');
    });
    it('splits primary and other culprits into separate issues with distinct dedupe keys', () => {
      const els = [body(), el({ id: 'a', parentId: 'body', width: 1400, height: 500 }), el({ id: 'b', parentId: 'body', width: 1300, height: 10, top: 600 })];
      const issues = ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow);
      expect(issues.map((i) => i.severity).sort()).toEqual(['critical', 'warning']);
      expect(new Set(issues.map((i) => i.dedupeKey)).size).toBe(2);
    });
  });

  it('produces stable dedupe keys across scans', () => {
    const mk = () => ofRule(run(overflowFrame([body(), el({ parentId: 'body', width: 1400, height: 100 })])), LAYOUT_RULES.overflow)[0]!.dedupeKey;
    expect(mk()).toBe(mk());
  });
  it('caps listed elements but keeps the true count', () => {
    const els = [body(), ...Array.from({ length: 40 }, (_, i) => el({ parentId: 'body', width: 1400, height: 10, top: i * 20 }))];
    const issue = ofRule(run(overflowFrame(els)), LAYOUT_RULES.overflow)[0]!;
    expect(issue.occurrenceCount).toBe(40);
    expect(issue.elementIds).toHaveLength(cfg.issueElementCap);
    expect(issue.selectors).toHaveLength(cfg.issueElementCap);
  });
});

describe('clipped text', () => {
  const clippedEl = (o: ElOpts = {}) =>
    el({ textLength: 30, width: 100, styles: { overflowX: 'hidden', ...o.styles }, scroll: { scrollWidth: 240, clientWidth: 100, scrollHeight: 20, clientHeight: 20 }, ...o, ...(o.styles ? { styles: { overflowX: 'hidden', ...o.styles } } : {}) });

  it('flags text hidden by overflow: hidden with no ellipsis', () => {
    const issues = ofRule(run(frame([clippedEl()])), LAYOUT_RULES.clippedText);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ severity: 'warning', confidence: 'likely', outcome: 'fail', evidence: { hiddenPx: '140' } });
  });
  it.each([
    ['ellipsis', { textOverflow: 'ellipsis' }],
    ['line clamp', { webkitLineClamp: '3' }],
    ['visible overflow', { overflowX: 'visible' }],
  ])('does not flag %s', (_n, styles) => {
    expect(ofRule(run(frame([clippedEl({ styles })])), LAYOUT_RULES.clippedText)).toEqual([]);
  });
  it('does not flag fitting text, empty elements, hidden elements or form controls', () => {
    const fit = { scroll: { scrollWidth: 101, clientWidth: 100, scrollHeight: 20, clientHeight: 20 } }; // within tolerance
    expect(ofRule(run(frame([clippedEl(fit), clippedEl({ textLength: 0 }), clippedEl({ visible: false }), clippedEl({ tag: 'input' })])), LAYOUT_RULES.clippedText)).toEqual([]);
  });
  it('ignores visually hidden (screen reader only) text: a 1px box that clips on purpose', () => {
    const sr = { scroll: { scrollWidth: 501, clientWidth: 1, scrollHeight: 1, clientHeight: 1 } };
    expect(ofRule(run(frame([clippedEl({ ...sr, width: 1, height: 1 }), clippedEl({ ...sr, width: 1, height: 20 }), clippedEl({ ...sr, width: 100, height: 1 })])), LAYOUT_RULES.clippedText)).toEqual([]);
  });
  it('groups repeated components into one issue with the true count', () => {
    const issues = ofRule(run(frame([clippedEl({ signature: 'card' }), clippedEl({ signature: 'card' }), clippedEl({ signature: 'card' }), clippedEl({ signature: 'other' })])), LAYOUT_RULES.clippedText);
    expect(issues.map((i) => i.occurrenceCount).sort()).toEqual([1, 3]);
    expect(new Set(issues.map((i) => i.dedupeKey)).size).toBe(2);
  });
  it('also checks elements inside iframe documents', () => {
    expect(ofRule(run(frame([clippedEl({ documentId: 'f1' })])), LAYOUT_RULES.clippedText)).toHaveLength(1);
  });
});

describe('nested scroll containers', () => {
  const scroller = (id: string, parentId: string | null, o: { height?: number; scrollHeight?: number } = {}) =>
    el({ id, parentId, height: o.height ?? 600, styles: { overflowY: 'auto' }, scroll: { scrollWidth: 100, clientWidth: 100, scrollHeight: o.scrollHeight ?? 1500, clientHeight: o.height ?? 600 } });

  it('flags a tall vertical scroller inside another tall one (reports the inner one)', () => {
    const issues = ofRule(run(frame([scroller('outer', null), scroller('inner', 'outer', { height: 500 })])), LAYOUT_RULES.nestedScroll);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ confidence: 'heuristic', severity: 'warning', elementIds: ['inner'], evidence: { outer: '#outer' } });
  });
  it('finds the nearest scrolling ancestor through non-scrolling wrappers', () => {
    const els = [scroller('outer', null), el({ id: 'wrap', parentId: 'outer' }), scroller('inner', 'wrap')];
    expect(ofRule(run(frame(els)), LAYOUT_RULES.nestedScroll)).toHaveLength(1);
  });
  it.each([
    ['inner is short (<= 50% of the viewport)', [scroller('o', null), scroller('i', 'o', { height: 400 })]],
    ['inner does not actually overflow', [scroller('o', null), scroller('i', 'o', { scrollHeight: 600 })]],
    ['outer is short', [scroller('o', null, { height: 300 }), scroller('i', 'o', { height: 500 })]],
    ['siblings, not nested', [scroller('a', null), scroller('b', null)]],
  ])('does not flag when %s', (_n, els) => {
    expect(ofRule(run(frame(els)), LAYOUT_RULES.nestedScroll)).toEqual([]);
  });
  it('ignores html and body as scrollers', () => {
    const body = { ...scroller('b', null), tagName: 'body' };
    expect(ofRule(run(frame([body, scroller('i', 'b')])), LAYOUT_RULES.nestedScroll)).toEqual([]);
  });
});

describe('fixed / sticky obstruction', () => {
  const bar = (position: string, top: number, height: number, o: ElOpts = {}) => el({ position, top, height, width: 375, ...o });
  const mobile = (els: ElementSnapshot[]) => frame(els, { vw: 375, vh: 800 });

  it('flags fixed and sticky boxes covering more than 25% of a mobile viewport', () => {
    const issues = ofRule(run(mobile([bar('fixed', 0, 120), bar('sticky', 600, 120)])), LAYOUT_RULES.fixedObstruction);
    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ confidence: 'likely', severity: 'warning', evidence: { coverage: '30%', viewport: '375x800' } });
  });
  it('does not flag small bars, or any bars on a desktop viewport', () => {
    expect(ofRule(run(mobile([bar('fixed', 0, 60), bar('fixed', 740, 60)])), LAYOUT_RULES.fixedObstruction)).toEqual([]); // 15%
    expect(ofRule(run(frame([bar('fixed', 0, 600, { width: 1000 })])), LAYOUT_RULES.fixedObstruction)).toEqual([]);
  });
  it('counts overlapping boxes once (union, not sum)', () => {
    expect(ofRule(run(mobile([bar('fixed', 0, 120), bar('fixed', 0, 120), bar('fixed', 0, 120)])), LAYOUT_RULES.fixedObstruction)).toEqual([]); // still 15%
  });
  it('ignores invisible, transparent and click-through boxes', () => {
    const ignored = [bar('fixed', 0, 400, { visible: false }), bar('fixed', 0, 400, { styles: { opacity: '0' } }), bar('fixed', 0, 400, { styles: { pointerEvents: 'none' } })];
    expect(ofRule(run(mobile(ignored)), LAYOUT_RULES.fixedObstruction)).toEqual([]);
  });
  it('measures against the width left after a classic scrollbar', () => {
    // 360px-wide bars in a 375px window (15px scrollbar): 270 x 360 / (360 x 800) = 33.75%, not 32.4%
    const f = frame([bar('fixed', 0, 150, { width: 360 }), bar('fixed', 680, 120, { width: 360 })], { vw: 375, vh: 800, cw: 360, sw: 360 });
    expect(ofRule(run(f), LAYOUT_RULES.fixedObstruction)[0]!.evidence.coverage).toBe('34%');
  });
  it('clips boxes to the viewport before measuring', () => {
    expect(ofRule(run(mobile([bar('fixed', 700, 1000)])), LAYOUT_RULES.fixedObstruction)).toEqual([]); // only 100px visible = 12.5%
  });
});
