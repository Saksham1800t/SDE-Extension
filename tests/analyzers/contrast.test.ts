import { describe, expect, it } from 'vitest';
import { CLOSED_ROOT_CONTRAST_RULE, closedRootContrast, contrastRatio, isCriticalContrast, isLargeText, over, parseColor, toHex, unreachableByAxe } from '../../src/analyzers/contrast';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import type { ElementSnapshot, FrameSnapshot } from '../../src/types/snapshot';
import { el, type ElOpts } from './factory';

const rgb = (css: string) => parseColor(css)!;

describe('color math', () => {
  it('matches the WCAG reference ratios', () => {
    expect(contrastRatio(rgb('#000'), rgb('#fff'))).toBeCloseTo(21, 5);
    expect(contrastRatio(rgb('#fff'), rgb('#fff'))).toBeCloseTo(1, 5);
    expect(contrastRatio(rgb('#767676'), rgb('#fff'))).toBeCloseTo(4.54, 2); // the classic AA threshold grey
    expect(contrastRatio(rgb('#9ca3af'), rgb('#fff'))).toBeCloseTo(2.54, 2);
  });
  it('is symmetric', () => {
    expect(contrastRatio(rgb('#2563eb'), rgb('#fff'))).toBeCloseTo(contrastRatio(rgb('#fff'), rgb('#2563eb')), 10);
  });
  it('parses computed-style colors and rejects garbage', () => {
    expect(parseColor('rgb(37, 99, 235)')).toMatchObject({ a: 1 });
    expect(parseColor('rgba(0, 0, 0, 0.5)')!.a).toBe(0.5);
    expect(parseColor('not a color')).toBeNull();
  });
  it('composites alpha over an opaque base', () => {
    const half = over({ r: 0, g: 0, b: 0, a: 0.5 }, { r: 1, g: 1, b: 1, a: 1 });
    expect(toHex(half)).toBe('#808080');
    expect(half.a).toBe(1);
    expect(toHex(over({ r: 1, g: 0, b: 0, a: 1 }, { r: 0, g: 0, b: 1, a: 1 }))).toBe('#ff0000');
    expect(over({ r: 1, g: 0, b: 0, a: 0 }, { r: 0, g: 0, b: 1, a: 1 })).toMatchObject({ b: 1 });
  });
  it.each([
    [24, 400, true], [23.9, 400, false], [18.66, 700, true], [18.66, 600, false], [18, 700, false], [14, 700, false],
  ])('%ipx at weight %i: large = %s', (px, weight, large) => expect(isLargeText(px, weight, cfg)).toBe(large));
  it('critical below 3:1 for normal text and below 2:1 for large text', () => {
    expect(isCriticalContrast(2.99, false, cfg)).toBe(true);
    expect(isCriticalContrast(3, false, cfg)).toBe(false);
    expect(isCriticalContrast(1.99, true, cfg)).toBe(true);
    expect(isCriticalContrast(2, true, cfg)).toBe(false);
  });
});

describe('unreachableByAxe', () => {
  it('flags closed-root elements and everything beneath them, even open roots inside', () => {
    const host = el({ id: 'host' });
    const inClosed = el({ id: 'c1', parentId: 'host', context: 'shadow-closed' });
    const nested = el({ id: 'c2', parentId: 'c1', context: 'shadow-closed' });
    const openInside = el({ id: 'o1', parentId: 'c2', context: 'shadow-open' });
    const lightChild = el({ id: 'l1', parentId: 'host' }); // light DOM child of the host stays reachable
    const other = el({ id: 'x' });
    const set = unreachableByAxe([host, inClosed, nested, openInside, lightChild, other]);
    expect([...set].sort()).toEqual(['c1', 'c2', 'o1']);
  });
  it('survives a parent cycle', () => {
    const a = el({ id: 'a', parentId: 'b' });
    const b = el({ id: 'b', parentId: 'a' });
    expect(unreachableByAxe([a, b]).size).toBe(0);
  });
});

describe('closed shadow root contrast fallback', () => {
  const WHITE = 'rgb(255, 255, 255)';
  const frame = (elements: ElementSnapshot[]): FrameSnapshot => ({
    frameId: 0, origin: 'http://x', url: 'http://x/', context: 'main', viewport: { width: 1000, height: 800 },
    documentScroll: { scrollWidth: 1000, clientWidth: 1000 }, closedShadowRootsScanned: 1, excludedSubtrees: 0, elements,
  });
  const host = (o: ElOpts = {}) => el({ id: 'host', tag: 'div', ...o, styles: { backgroundColor: WHITE, ...o.styles } });
  const text = (id: string, o: ElOpts = {}) => el({ id, parentId: 'host', context: 'shadow-closed', textLength: 12, ...o, styles: { color: 'rgb(0, 0, 0)', fontSize: '16px', ...o.styles } });
  const run = (els: ElementSnapshot[]) => closedRootContrast([frame(els)], cfg);

  it('does nothing when there is no closed shadow root', () => {
    expect(run([el({ textLength: 5, styles: { color: 'rgb(200, 200, 200)' } })])).toEqual({ issues: [], checkedElements: 0 });
  });
  it('passes readable text and counts it as checked', () => {
    const r = run([host(), text('t')]);
    expect(r.issues).toEqual([]);
    expect(r.checkedElements).toBe(1);
  });

  it('fails low contrast: likely, accessibility, with evidence and a concrete fix', () => {
    const r = run([host(), text('t', { styles: { color: 'rgb(170, 170, 170)' } })]); // #aaa on white = 2.32:1
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({
      ruleId: CLOSED_ROOT_CONTRAST_RULE, source: 'native', category: 'accessibility', confidence: 'likely', outcome: 'fail',
      severity: 'critical', criticalDomain: 'accessibility', evidence: { ratio: '2.32:1', required: '4.5:1', fg: '#aaaaaa', bg: '#ffffff', textSize: 'normal' },
    });
    expect(r.issues[0]!.fix).toContain('4.5:1');
  });
  it('is only a warning between 3:1 and the AA threshold', () => {
    const r = run([host(), text('t', { styles: { color: 'rgb(138, 138, 138)' } })]); // #8a8a8a = 3.45:1
    expect(r.issues[0]).toMatchObject({ severity: 'warning', outcome: 'fail' });
    expect(r.issues[0]!.criticalDomain).toBeUndefined();
  });
  it('applies the large-text threshold (3:1) and critical limit (2:1)', () => {
    const big = (color: string) => run([host(), text('t', { styles: { color, fontSize: '24px' } })]).issues;
    expect(big('rgb(138, 138, 138)')).toEqual([]); // 3.45 passes as large text
    expect(big('rgb(170, 170, 170)')[0]).toMatchObject({ severity: 'warning' }); // 2.32: fails AA large, not critical
    expect(big('rgb(220, 220, 220)')[0]).toMatchObject({ severity: 'critical' }); // 1.38 < 2
  });
  it('treats bold 18.66px text as large', () => {
    expect(run([host(), text('t', { styles: { color: 'rgb(138, 138, 138)', fontSize: '19px', fontWeight: '700' } })]).issues).toEqual([]);
  });

  it('composites a semi-transparent text color and element opacity over the background', () => {
    const faded = run([host(), text('t', { styles: { color: 'rgba(0, 0, 0, 0.3)' } })]); // 30% black on white is #b3b3b3, 2.1:1
    expect(faded.issues[0]!.evidence.fg).toBe('#b3b3b3');
    const dim = run([host(), text('t', { styles: { opacity: '0.3' } })]); // black at 30% opacity
    expect(dim.issues[0]!.evidence.fg).toBe('#b3b3b3');
  });
  it('uses the nearest opaque background and ignores layers behind it', () => {
    const dark = host({ styles: { backgroundColor: 'rgb(17, 24, 39)' } });
    const wrapper = el({ id: 'wrap', parentId: 'host', context: 'shadow-closed', styles: { backgroundColor: 'rgb(255, 255, 255)' } });
    const label = el({ id: 't', parentId: 'wrap', context: 'shadow-closed', textLength: 5, styles: { color: 'rgb(0, 0, 0)' } });
    expect(run([dark, wrapper, label]).issues).toEqual([]); // black on the white wrapper, not on the dark host
  });
  it('blends translucent layers on the way up and falls back to the white canvas', () => {
    const tint = el({ id: 'host', styles: { backgroundColor: 'rgba(0, 0, 0, 0.5)' } }); // 50% black on the white canvas = #808080
    const label = text('t', { styles: { color: 'rgb(110, 110, 110)' } });
    const r = run([tint, label]);
    expect(r.issues[0]!.evidence.bg).toBe('#808080');
  });
  it('skips text that is effectively invisible', () => {
    expect(run([host(), text('t', { styles: { color: 'rgb(255, 255, 255)', opacity: '0.01' } })]).checkedElements).toBe(0);
  });
  it('skips elements without own text or that are not visible', () => {
    expect(run([host(), text('a', { textLength: 0 }), text('b', { visible: false })]).checkedElements).toBe(0);
  });

  describe('needs-review instead of a guess', () => {
    const review = (els: ElementSnapshot[]) => run(els).issues;
    it.each([
      ['a background image or gradient on the element', (): ElementSnapshot[] => [host(), text('t', { styles: { backgroundImage: 'linear-gradient(red, blue)' } })], 'background image or gradient'],
      ['a background image on an ancestor', (): ElementSnapshot[] => [host({ styles: { backgroundImage: 'url(a.png)', backgroundColor: 'rgba(0, 0, 0, 0)' } }), text('t')], 'background image or gradient'],
      ['backdrop-filter', (): ElementSnapshot[] => [host({ styles: { backdropFilter: 'blur(8px)' } }), text('t')], 'backdrop filter'],
      ['an overlapping positioned box', (): ElementSnapshot[] => [host(), text('t'), el({ id: 'ov', position: 'absolute', width: 100, height: 20, styles: { backgroundColor: 'rgba(255, 0, 0, 0.4)' } })], 'overlapping positioned box'],
    ])('for %s', (_name, make, reason) => {
      const issues = review(make());
      expect(issues).toHaveLength(1);
      expect(issues[0]).toMatchObject({ outcome: 'needs-review', confidence: 'heuristic', severity: 'info', evidence: { reason } });
    });
    it('does not stop at a gradient that an opaque layer hides', () => {
      const hostWithImage = host({ styles: { backgroundImage: 'url(a.png)' } });
      const opaque = el({ id: 'wrap', parentId: 'host', context: 'shadow-closed', styles: { backgroundColor: WHITE } });
      const label = el({ id: 't', parentId: 'wrap', context: 'shadow-closed', textLength: 3, styles: { color: 'rgb(0, 0, 0)' } });
      expect(run([hostWithImage, opaque, label]).issues).toEqual([]);
    });
    it('ignores positioned boxes that do not overlap or are transparent', () => {
      const far = el({ id: 'far', position: 'absolute', left: 500, top: 500, width: 50, height: 50, styles: { backgroundColor: 'rgb(255, 0, 0)' } });
      const clear = el({ id: 'clear', position: 'absolute', width: 100, height: 20 });
      expect(run([host(), text('t'), far, clear]).issues).toEqual([]);
    });
  });

  it('groups several failures into one issue with the real count', () => {
    const bad = { styles: { color: 'rgb(170, 170, 170)' } };
    const r = run([host(), text('a', bad), text('b', bad), text('c', bad)]);
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]!.occurrenceCount).toBe(3);
  });
  it('splits critical and standard failures into separate issues with distinct dedupe keys', () => {
    const r = run([host(), text('a', { styles: { color: 'rgb(170, 170, 170)' } }), text('b', { styles: { color: 'rgb(138, 138, 138)' } })]);
    expect(r.issues.map((i) => i.severity).sort()).toEqual(['critical', 'warning']);
    expect(new Set(r.issues.map((i) => i.dedupeKey)).size).toBe(2);
  });
});
