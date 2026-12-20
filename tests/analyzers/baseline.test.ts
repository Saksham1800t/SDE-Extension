import { describe, expect, it } from 'vitest';
import { baselineOf, baselinesFor, CLUSTER_DRIFT_POINTS, diffReport, editBaseline, patternProblem, matchesPattern, MAX_BASELINES, pageKey, sanitizeBaselines, withBaseline, withoutBaseline } from '../../src/analyzers/baseline';
import { createBaselineStore, BASELINES_KEY } from '../../src/devtools/panel/stores/baseline-store';
import { RULE_CATEGORIES, type AuditIssue, type AuditReport, type ComponentCluster } from '../../src/types/audit';

const issue = (key: string, o: Partial<AuditIssue> = {}): AuditIssue => ({
  dedupeKey: key, ruleId: key.split('::')[0]!, source: 'native', category: 'layout-responsive', severity: 'warning', confidence: 'likely', outcome: 'fail',
  title: `Title of ${key}`, explanation: 'x', evidence: { secret: 'must not be stored' }, occurrenceCount: 2, elementIds: ['e1', 'e2'], selectors: ['main > .secret-class'], currentValue: 'a', fix: 'f', ...o,
});

const cluster = (id: string, score: number, o: Partial<ComponentCluster> = {}): ComponentCluster => ({
  clusterId: id, componentType: 'button', detectionConfidence: 'likely', sizeBucket: 'md', consistencyScore: score, totalInstances: 6, recommendedSpec: {}, outliers: [], ...o,
});

function report(o: { score?: number; issues?: AuditIssue[]; critical?: AuditIssue[]; clusters?: ComponentCluster[]; cats?: Partial<Record<(typeof RULE_CATEGORIES)[number], number | null>>; url?: string; label?: 'mobile' | 'desktop'; schema?: number } = {}): AuditReport {
  const categoryScores = Object.fromEntries(RULE_CATEGORIES.map((c) => [c, { score: o.cats?.[c] ?? null, weight: 0, effectiveWeight: 0, applicableChecks: 0, failedChecks: 0, deductions: 0 }]));
  return {
    schemaVersion: (o.schema ?? 3) as 3, url: o.url ?? 'https://shop.test/products', viewport: { label: o.label ?? 'desktop', width: 1280, height: 800, emulated: false }, timestamp: 1,
    score: o.score ?? 90, scoreExplanation: [], categoryScores, criticalIssues: o.critical ?? [], issues: o.issues ?? [], needsReview: [issue('review::x', { outcome: 'needs-review' })], clusters: o.clusters ?? [],
  } as unknown as AuditReport;
}

describe('page keys and patterns', () => {
  it('drops query, fragment and a trailing slash, but keeps the root', () => {
    expect(pageKey('https://a.test/p/?q=1#top')).toBe('https://a.test/p');
    expect(pageKey('https://a.test/')).toBe('https://a.test/');
    expect(pageKey('https://a.test/p')).toBe('https://a.test/p');
  });
  it('matches exactly, or with * for any run of characters', () => {
    expect(matchesPattern('https://a.test/p', 'https://a.test/p?x=1')).toBe(true);
    expect(matchesPattern('https://a.test/p', 'https://a.test/pp')).toBe(false);
    expect(matchesPattern('https://a.test/products/*', 'https://a.test/products/42')).toBe(true);
    expect(matchesPattern('https://a.test/products/*', 'https://a.test/cart')).toBe(false);
    expect(matchesPattern('https://a.test/a.b', 'https://a.test/aXb')).toBe(false); // a dot is a dot
  });
});

describe('making a baseline', () => {
  const r = report({ score: 80, issues: [issue('layout/clipped-text::g::clipped')], critical: [issue('axe/x::critical::all', { severity: 'critical' })], clusters: [cluster('c1', 70)], cats: { accessibility: 60, typography: 100 } });
  const b = baselineOf(r, '  before redesign  ', 'id1', 1000);

  it('keeps the score, findings and component groups', () => {
    expect(b).toMatchObject({ id: 'id1', name: 'before redesign', urlPattern: 'https://shop.test/products', viewportLabel: 'desktop', score: 80, createdAt: 1000, schemaVersion: 3 });
    expect(b.issues.map((i) => i.dedupeKey).sort()).toEqual(['axe/x::critical::all', 'layout/clipped-text::g::clipped']);
    expect(b.clusters).toEqual([{ clusterId: 'c1', componentType: 'button', consistencyScore: 70, totalInstances: 6 }]);
    expect(b.categoryScores.accessibility).toBe(60);
    expect(b.categoryScores['color-token']).toBeNull();
  });
  it('keeps no selectors, element ids, evidence or needs-review findings', () => {
    const text = JSON.stringify(b);
    for (const leaked of ['secret-class', 'must not be stored', '"e1"', 'selectors', 'elementIds', 'evidence', 'review::x']) expect(text).not.toContain(leaked);
  });
  it('names an unnamed baseline and shortens a long name', () => {
    expect(baselineOf(r, '   ', 'i', 1).name).toBe('Baseline');
    expect(baselineOf(r, 'x'.repeat(200), 'i', 1).name).toHaveLength(60);
  });
});

describe('which baselines apply', () => {
  const mk = (id: string, url: string, label: 'mobile' | 'desktop', at: number) => baselineOf(report({ url, label }), id, id, at);
  const all = [mk('old', 'https://shop.test/products', 'desktop', 1), mk('new', 'https://shop.test/products?x=1', 'desktop', 5), mk('phone', 'https://shop.test/products', 'mobile', 9), mk('other', 'https://shop.test/cart', 'desktop', 7)];
  it('needs the same page and the same screen size, newest first', () => {
    expect(baselinesFor(all, report()).map((b) => b.id)).toEqual(['new', 'old']);
    expect(baselinesFor(all, report({ label: 'mobile' })).map((b) => b.id)).toEqual(['phone']);
  });
  it('keeps at most 20, dropping the oldest, and replaces a baseline with the same id', () => {
    let list = [] as ReturnType<typeof withBaseline>;
    for (let i = 0; i < MAX_BASELINES + 5; i++) list = withBaseline(list, mk(`b${i}`, 'https://a.test/', 'desktop', i));
    expect(list).toHaveLength(MAX_BASELINES);
    expect(list.some((b) => b.id === 'b0')).toBe(false);
    expect(withBaseline(list, { ...list[0]!, name: 'renamed' })).toHaveLength(MAX_BASELINES);
    expect(withoutBaseline(list, list[0]!.id)).toHaveLength(MAX_BASELINES - 1);
  });
});

describe('the comparison', () => {
  const base = baselineOf(
    report({ score: 90, issues: [issue('a::g::1'), issue('b::g::1', { severity: 'info', confidence: 'likely' }), issue('c::g::1')], clusters: [cluster('c1', 90), cluster('c2', 80), cluster('c3', 70)], cats: { accessibility: 100, typography: 90, 'layout-responsive': 80 } }),
    'base', 'b', 1,
  );

  it('reports nothing for an identical scan', () => {
    const d = diffReport(base, report({ score: 90, issues: [issue('a::g::1'), issue('b::g::1', { severity: 'info' }), issue('c::g::1')], clusters: [cluster('c1', 90), cluster('c2', 80), cluster('c3', 70)], cats: { accessibility: 100, typography: 90, 'layout-responsive': 80 } }));
    expect(d).toMatchObject({ added: [], resolved: [], changed: [], clusters: [], categoryDeltas: [], scoreDelta: 0, regressed: false, recalibrated: false });
  });

  it('finds new, resolved and changed findings by dedupeKey, whichever list they are in', () => {
    const d = diffReport(base, report({ score: 85, issues: [issue('a::g::1'), issue('d::g::1')], critical: [issue('b::g::1', { severity: 'critical', confidence: 'definite' })] }));
    expect(d.added.map((i) => i.dedupeKey)).toEqual(['d::g::1']);
    expect(d.resolved.map((i) => i.dedupeKey)).toEqual(['c::g::1']);
    expect(d.changed).toEqual([expect.objectContaining({ dedupeKey: 'b::g::1', severity: { from: 'info', to: 'critical' }, confidence: { from: 'likely', to: 'definite' }, worse: true })]);
    expect(d.regressed).toBe(true);
  });

  it('is not a regression when things only improve', () => {
    const d = diffReport(base, report({ score: 95, issues: [issue('a::g::1')] }));
    expect(d.resolved).toHaveLength(2);
    expect(d.added).toEqual([]);
    expect(d.scoreDelta).toBe(5);
    expect(d.regressed).toBe(false);
  });
  it('a finding that only got less severe is a change, not a regression', () => {
    const d = diffReport(base, report({ score: 90, issues: [issue('a::g::1', { severity: 'info' }), issue('b::g::1', { severity: 'info' }), issue('c::g::1')] }));
    expect(d.changed).toHaveLength(1);
    expect(d.changed[0]!.worse).toBe(false);
    expect(d.regressed).toBe(false);
  });
  it('a lower score alone is a regression', () => {
    expect(diffReport(base, report({ score: 88, issues: [issue('a::g::1'), issue('b::g::1', { severity: 'info' }), issue('c::g::1')] })).regressed).toBe(true);
  });

  it('lists category changes where both sides were scored', () => {
    const d = diffReport(base, report({ cats: { accessibility: 70, typography: 90, 'color-token': 50 } }));
    expect(d.categoryDeltas).toEqual([{ category: 'accessibility', before: 100, after: 70, delta: -30 }]);
  });

  it('reports component groups that appear, disappear or drift by at least the threshold', () => {
    const d = diffReport(base, report({ clusters: [cluster('c1', 90 - CLUSTER_DRIFT_POINTS), cluster('c2', 80 + CLUSTER_DRIFT_POINTS - 1), cluster('c4', 60, { componentType: 'card' })] }));
    expect(d.clusters.map((c) => `${c.clusterId}:${c.change}`).sort()).toEqual(['c1:worse', 'c3:gone', 'c4:new']);
    expect(diffReport(base, report({ clusters: [cluster('c1', 99), cluster('c2', 80), cluster('c3', 70)] })).clusters).toEqual([expect.objectContaining({ clusterId: 'c1', change: 'better', before: 90, after: 99 })]);
  });

  it('after a recalibration compares findings but not scores', () => {
    const old = { ...base, schemaVersion: 2 };
    const d = diffReport(old, report({ score: 10, issues: [issue('a::g::1'), issue('b::g::1', { severity: 'info' })], cats: { accessibility: 10 } }));
    expect(d.recalibrated).toBe(true);
    expect(d.scoreDelta).toBeNull();
    expect(d.categoryDeltas).toEqual([]);
    expect(d.resolved.map((i) => i.dedupeKey)).toEqual(['c::g::1']);
    expect(d.regressed).toBe(false); // a lower number under a different scale is not a regression
  });
});

describe('reading storage', () => {
  const good = baselineOf(report({ issues: [issue('a::g::1')], clusters: [cluster('c1', 50)] }), 'ok', 'id1', 5);
  it('keeps good entries and drops the rest without throwing', () => {
    expect(sanitizeBaselines(undefined)).toEqual([]);
    expect(sanitizeBaselines('nonsense')).toEqual([]);
    const out = sanitizeBaselines([good, { ...good, id: 'x', viewportLabel: 'huge' }, null, 7, { ...good, id: 'y', issues: 'no' }, good]);
    expect(out).toEqual([good]);
  });
  it('drops malformed findings and groups inside an otherwise good baseline', () => {
    const out = sanitizeBaselines([{ ...good, issues: [...good.issues, { dedupeKey: 1 }, { ...good.issues[0], severity: 'huge', dedupeKey: 'z' }], clusters: [{ clusterId: 'q' }] }]);
    expect(out[0]!.issues).toEqual(good.issues);
    expect(out[0]!.clusters).toEqual([]);
  });
});

describe('the store', () => {
  it('saves, persists, loads and removes', async () => {
    const saved: Record<string, unknown> = {};
    const storage = { get: async (k: string) => (k in saved ? { [k]: saved[k] } : {}), set: async (items: Record<string, unknown>) => void Object.assign(saved, items) };
    let n = 0;
    const store = createBaselineStore(storage, () => 100 + n, () => `id${n++}`);
    const b = store.save(report({ score: 77 }), 'first');
    expect(store.getState()).toHaveLength(1);
    expect(saved[BASELINES_KEY]).toEqual([b]);

    const again = createBaselineStore(storage);
    await again.load();
    expect(again.getState()).toEqual([b]);
    again.remove(b.id);
    expect(again.getState()).toEqual([]);
    expect(saved[BASELINES_KEY]).toEqual([]);
  });
  it('tells listeners and works without storage', () => {
    const store = createBaselineStore(null, () => 1, () => 'x');
    let calls = 0;
    const off = store.subscribe(() => calls++);
    store.save(report(), 'n');
    off();
    store.remove('x');
    expect(calls).toBe(1);
  });
});

describe('editing a baseline', () => {
  const page = 'https://shop.test/products/42?ref=x';
  const make = () => baselineOf(report({ url: 'https://shop.test/products/42', score: 77 }), 'first', 'id1', 100);

  it('renames it and changes nothing else', () => {
    const b = make();
    const r = editBaseline([b], 'id1', { name: '  after the redesign  ' }, page);
    expect(r.error).toBeNull();
    expect(r.baselines).toEqual([{ ...b, name: 'after the redesign' }]);
  });
  it('widens the pages it applies to, so it matches others as well', () => {
    const r = editBaseline([make()], 'id1', { urlPattern: 'https://shop.test/products/*' }, page);
    expect(r.error).toBeNull();
    const all = r.baselines!;
    const other = { url: 'https://shop.test/products/7', viewport: { label: 'desktop' as const, width: 1280, height: 800, emulated: false } };
    expect(baselinesFor([make()], other)).toEqual([]);
    expect(baselinesFor(all, other)).toHaveLength(1);
  });
  it('keeps the saved summary (scores, findings, groups) as it was', () => {
    const b = baselineOf(report({ score: 80, issues: [issue('a::g::1')], clusters: [cluster('c1', 70)] }), 'x', 'id1', 1);
    const edited = editBaseline([b], 'id1', { name: 'y', urlPattern: 'https://shop.test/*' }, 'https://shop.test/products')!.baselines![0]!;
    expect(edited).toMatchObject({ score: 80, issues: b.issues, clusters: b.clusters, createdAt: 1, schemaVersion: b.schemaVersion, viewportLabel: b.viewportLabel });
  });
  it('refuses an empty name', () => {
    expect(editBaseline([make()], 'id1', { name: '   ' }, page)).toEqual({ baselines: null, error: 'Give it a name.' });
  });
  it('refuses a pattern that would no longer match the page being viewed', () => {
    const r = editBaseline([make()], 'id1', { urlPattern: 'https://shop.test/cart/*' }, page);
    expect(r.baselines).toBeNull();
    expect(r.error).toMatch(/still match/);
  });
  it('refuses a pattern that is not an address, or is nothing but wildcards', () => {
    for (const bad of ['', 'products/*', 'ftp://shop.test/*', '*', 'https://*', 'http://**']) expect(patternProblem(bad, page), bad).not.toBeNull();
    expect(patternProblem('https://shop.test/*', page)).toBeNull();
    expect(patternProblem('https://' + 'a'.repeat(300) + '/*', page)).toMatch(/under 300/);
  });
  describe('screen size', () => {
    const mobile = { url: 'https://shop.test/products/42', viewport: { label: 'mobile' as const, width: 390, height: 800, emulated: false } };
    const desktop = { url: 'https://shop.test/products/42', viewport: { label: 'desktop' as const, width: 1280, height: 800, emulated: false } };
    it('widens a baseline to every screen size, so it shows up at the others too', () => {
      const r = editBaseline([make()], 'id1', { viewportLabel: 'any' }, page, 'desktop');
      expect(r.error).toBeNull();
      const all = r.baselines!;
      expect(all[0]!.viewportLabel).toBe('any');
      expect(baselinesFor([make()], mobile)).toEqual([]);
      expect(baselinesFor(all, mobile)).toHaveLength(1);
      expect(baselinesFor(all, desktop)).toHaveLength(1);
    });
    it('can be narrowed to the size being viewed, and to nothing else', () => {
      const any = editBaseline([make()], 'id1', { viewportLabel: 'any' }, page, 'desktop').baselines!;
      const narrowed = editBaseline(any, 'id1', { viewportLabel: 'mobile' }, page, 'mobile');
      expect(narrowed.baselines![0]!.viewportLabel).toBe('mobile');
      const hidden = editBaseline(any, 'id1', { viewportLabel: 'mobile' }, page, 'desktop');
      expect(hidden.baselines).toBeNull();
      expect(hidden.error).toMatch(/screen size you are looking at/);
    });
    it('refuses a size change when the size being viewed is not known, or is not a size', () => {
      expect(editBaseline([make()], 'id1', { viewportLabel: 'tablet' }, page).error).toMatch(/screen size/);
      expect(editBaseline([make()], 'id1', { viewportLabel: 'huge' as never }, page, 'desktop').error).toMatch(/not a screen size/);
    });
    it('leaves the size alone when only the name changes, and keeps the saved summary', () => {
      const b = baselineOf(report({ score: 80, issues: [issue('a::g::1')] }), 'x', 'id1', 1);
      const edited = editBaseline([b], 'id1', { name: 'y', viewportLabel: 'any' }, 'https://shop.test/products', 'desktop').baselines![0]!;
      expect(edited).toMatchObject({ name: 'y', viewportLabel: 'any', score: 80, issues: b.issues, createdAt: 1 });
    });
    it('is read back from storage, and an unknown size is still dropped', () => {
      const any = editBaseline([make()], 'id1', { viewportLabel: 'any' }, page, 'desktop').baselines![0]!;
      expect(sanitizeBaselines([any])[0]!.viewportLabel).toBe('any');
      expect(sanitizeBaselines([{ ...any, viewportLabel: 'huge' }])).toEqual([]);
    });
    it('is done through the store', () => {
      const store = createBaselineStore(null, () => 1, () => 'id1');
      store.save(report({ url: 'https://shop.test/products/42' }), 'first');
      expect(store.update('id1', { viewportLabel: 'any' }, page, 'desktop')).toBeNull();
      expect(store.getState()[0]!.viewportLabel).toBe('any');
      expect(store.update('id1', { viewportLabel: 'mobile' }, page, 'desktop')).toMatch(/screen size/);
      expect(store.getState()[0]!.viewportLabel).toBe('any');
    });
  });
  it('says so when the baseline is gone', () => {
    expect(editBaseline([], 'nope', { name: 'x' }, page).error).toMatch(/no longer saved/);
  });
  it('is done through the store, which keeps and tells', async () => {
    const saved: Record<string, unknown> = {};
    const storage = { get: async () => ({}), set: async (items: Record<string, unknown>) => void Object.assign(saved, items) };
    const store = createBaselineStore(storage, () => 1, () => 'id1');
    store.save(report({ url: 'https://shop.test/products/42' }), 'first');
    let calls = 0;
    store.subscribe(() => calls++);
    expect(store.update('id1', { name: 'renamed' }, page)).toBeNull();
    expect(store.getState()[0]!.name).toBe('renamed');
    expect((saved[BASELINES_KEY] as Array<{ name: string }>)[0]!.name).toBe('renamed');
    expect(calls).toBe(1);
    expect(store.update('id1', { urlPattern: 'nope' }, page)).toMatch(/http/);
    expect(calls).toBe(1); // a refused edit changes and tells nothing
    expect(store.getState()[0]!.name).toBe('renamed');
  });
});
