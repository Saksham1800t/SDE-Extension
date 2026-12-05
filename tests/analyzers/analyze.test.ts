import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/analyzers';
import { layoutApplicableChecks } from '../../src/analyzers/layout';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import type { ElementSnapshot, FrameSnapshot } from '../../src/types/snapshot';
import { el, many } from './factory';

function frame(elements: ElementSnapshot[], o: { vw?: number; sw?: number; cw?: number; frameId?: number; url?: string } = {}): FrameSnapshot {
  const vw = o.vw ?? 1000;
  return {
    frameId: o.frameId ?? 0, origin: 'http://x', url: o.url ?? 'http://x/page', context: 'main', viewport: { width: vw, height: 800 },
    documentScroll: { scrollWidth: o.sw ?? vw, clientWidth: o.cw ?? vw }, closedShadowRootsScanned: 2, excludedSubtrees: 3, elements,
  };
}
const body = el({ id: 'body', tag: 'body', width: 1000, height: 2000 });
const wide = el({ id: 'wide', parentId: 'body', width: 1400, height: 100 });
const tallWide = el({ id: 'tall', parentId: 'body', width: 1400, height: 400 });

describe('analyze: report assembly', () => {
  it('scores a clean page 100 with only the layout category applicable', () => {
    const { report } = analyze([frame([body])], false);
    expect(report.score).toBe(100);
    expect(report.categoryScores['layout-responsive'].score).toBe(100);
    expect(report.categoryScores.accessibility.score).toBeNull();
    expect(report.categoryScores['component-consistency'].score).toBeNull();
    expect(report.schemaVersion).toBe(2);
    expect(report.criticalIssues).toEqual([]);
  });

  it('partitions issues into critical, other and needs-review, each with its score impact', () => {
    const clipper = el({ id: 'c', parentId: 'body', width: 300, styles: { overflowX: 'hidden' } });
    const hidden = el({ id: 'h', parentId: 'c', width: 1400 });
    const r1 = analyze([frame([body, tallWide], { sw: 1400 })], false).report;
    expect(r1.criticalIssues.map((i) => i.ruleId)).toEqual(['layout/horizontal-overflow']);
    expect(r1.criticalIssues[0]!.explanation).toMatch(/Score impact: −\d/);
    expect(r1.score).toBeLessThanOrEqual(80);

    const r2 = analyze([frame([body, wide], { sw: 1400 })], false).report;
    expect(r2.criticalIssues).toEqual([]);
    expect(r2.issues).toHaveLength(1);
    expect(r2.score).toBe(92);

    const r3 = analyze([frame([body, clipper, hidden], { sw: 1400 })], false).report;
    expect(r3.needsReview).toHaveLength(1);
    expect(r3.needsReview[0]!.explanation).toContain('Needs review: not scored.');
    expect(r3.score).toBe(100); // needs-review never changes the score
  });

  it('makes component-consistency applicable once a cluster has enough members', () => {
    const btn = (radius: string) => el({ tag: 'button', role: 'button', height: 36, styles: { borderRadius: radius, backgroundColor: 'rgb(37, 99, 235)' } });
    const { report } = analyze([frame([body, ...many(7, () => btn('6px')), btn('0px')])], false);
    const cat = report.categoryScores['component-consistency'];
    expect(cat.score).toBeCloseTo(95.2, 5); // likely warning: 8 x 0.6
    expect(cat.applicableChecks).toBe(6);
    expect(cat.failedChecks).toBe(1);
    expect(report.discovered.variants.button).toBe(1);
    expect(report.clusters).toHaveLength(1);
    expect(report.score).toBe(Math.round((100 + 95.2) / 2)); // equal weights .2/.2 -> renormalised .5/.5
  });

  it('drops muted rules from the report and the score', () => {
    const { report } = analyze([frame([body, wide], { sw: 1400 })], false, { config: { ...cfg, mutedRules: ['layout/horizontal-overflow'] } });
    expect(report.issues).toEqual([]);
    expect(report.score).toBe(100);
  });

  it('describes the page: url, viewport label, coverage and timing', () => {
    const { report, stats, partial } = analyze([frame([body, wide], { vw: 375, frameId: 0 })], true, { collectMs: 120, now: (() => { let t = 1000; return () => (t += 5); })() });
    expect(partial).toBe(true);
    expect(report.url).toBe('http://x/page');
    expect(report.viewport).toMatchObject({ label: 'mobile', width: 375, emulated: false });
    expect(report.coverage).toMatchObject({ scannedElements: 2, framesScanned: 1, closedShadowRootsScanned: 2, excludedSubtrees: 3, framesSkipped: [] });
    expect(report.timing.collectMs).toBe(120);
    expect(report.timing.totalMs).toBe(report.timing.collectMs + report.timing.analyzeMs);
    expect(stats.visibleElements).toBe(2);
  });

  it.each([[375, 'mobile'], [768, 'tablet'], [1440, 'desktop'], [0, 'custom']])('labels a %ipx viewport %s', (w, label) => {
    expect(analyze([frame([body], { vw: w })], false).report.viewport.label).toBe(label);
  });

  it('uses the top frame for url and viewport, and handles no frames at all', () => {
    const child = frame([], { frameId: 7, url: 'http://child/', vw: 300 });
    expect(analyze([child, frame([body], { url: 'http://top/' })], false).report.url).toBe('http://top/');
    const empty = analyze([], false).report;
    expect(empty.score).toBe(100);
    expect(empty.url).toBe('');
  });

  it('is deterministic apart from timestamps and timing', () => {
    const fixed = () => 5;
    const frames = [frame([body, wide], { sw: 1400 })];
    expect(analyze(frames, false, { now: fixed })).toEqual(analyze(frames, false, { now: fixed }));
  });
});

describe('layoutApplicableChecks', () => {
  const clipped = el({ textLength: 5, styles: { overflowX: 'hidden' }, scroll: { scrollWidth: 10, clientWidth: 10, scrollHeight: 10, clientHeight: 10 } });
  const scroller = el({ styles: { overflowY: 'auto' }, scroll: { scrollWidth: 10, clientWidth: 10, scrollHeight: 10, clientHeight: 10 } });
  it('always counts horizontal overflow when there is a document', () => {
    expect(layoutApplicableChecks([frame([body])], cfg)).toBe(1);
    expect(layoutApplicableChecks([], cfg)).toBe(0);
  });
  it('adds clipped text, scrolling areas and the phone-viewport check only when they apply', () => {
    expect(layoutApplicableChecks([frame([body, clipped])], cfg)).toBe(2);
    expect(layoutApplicableChecks([frame([body, clipped, scroller])], cfg)).toBe(3);
    expect(layoutApplicableChecks([frame([body, clipped, scroller], { vw: 375 })], cfg)).toBe(4);
  });
  it('counts a rule once even when several frames or elements trigger it', () => {
    expect(layoutApplicableChecks([frame([clipped, clipped]), frame([clipped], { frameId: 2 })], cfg)).toBe(2);
  });
});
