import { describe, expect, it } from 'vitest';
import { baselineOf, diffReport } from '../../src/analyzers/baseline';
import { comparisonDoc, comparisonFileName, renderComparison } from '../../src/devtools/panel/utils/comparison-export';
import { EXPORT_FORMATS, type ExportFormat } from '../../src/devtools/panel/utils/report-export';
import { RULE_CATEGORIES, type AuditIssue, type AuditReport, type ComponentCluster } from '../../src/types/audit';

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
const EMAIL = 'jane.doe@example.com';
const formats = EXPORT_FORMATS.map((f) => f.id);

const issue = (key: string, o: Partial<AuditIssue> = {}): AuditIssue => ({
  dedupeKey: key, ruleId: key.split('::')[0]!, source: 'native', category: 'layout-responsive', severity: 'warning', confidence: 'likely', outcome: 'fail',
  title: `Title of ${key}`, explanation: 'x', evidence: { secret: 'must not appear' }, occurrenceCount: 3, elementIds: ['el-1'], selectors: ['main > .selector-that-must-not-appear'], currentValue: 'a', fix: 'f', ...o,
});
const cluster = (id: string, score: number): ComponentCluster => ({ clusterId: id, componentType: 'button', detectionConfidence: 'likely', sizeBucket: 'md', consistencyScore: score, totalInstances: 6, recommendedSpec: {}, outliers: [] });

function report(o: { score?: number; issues?: AuditIssue[]; clusters?: ComponentCluster[]; cats?: Partial<Record<(typeof RULE_CATEGORIES)[number], number>>; schema?: number } = {}): AuditReport {
  const categoryScores = Object.fromEntries(RULE_CATEGORIES.map((c) => [c, { score: o.cats?.[c] ?? null, weight: 0, effectiveWeight: 0, applicableChecks: 0, failedChecks: 0, deductions: 0 }]));
  return {
    schemaVersion: o.schema ?? 3, url: 'https://shop.test/products', viewport: { label: 'desktop', width: 1280, height: 800, emulated: false }, timestamp: 1, score: o.score ?? 90, scoreExplanation: [],
    categoryScores, criticalIssues: [], issues: o.issues ?? [], needsReview: [], clusters: o.clusters ?? [],
  } as unknown as AuditReport;
}

function compare(before: AuditReport, after: AuditReport, name = 'before redesign') {
  const baseline = baselineOf(before, name, 'id1', Date.UTC(2026, 10, 1));
  const diff = diffReport(baseline, after);
  return { baseline, diff, after };
}
const render = (c: ReturnType<typeof compare>, f: ExportFormat, includeUrl = true) => renderComparison(c.baseline, c.after, c.diff, f, { includeUrl, now: NOW });

describe('what a comparison export holds', () => {
  const c = compare(
    report({ score: 90, issues: [issue('a::g::1'), issue('b::g::1', { severity: 'info' })], clusters: [cluster('btn', 90), cluster('old', 80)], cats: { 'layout-responsive': 90 } }),
    report({ score: 80, issues: [issue('b::g::1', { severity: 'warning' }), issue('c::g::1', { severity: 'critical', title: 'Page scrolls sideways' })], clusters: [cluster('btn', 70), cluster('fresh', 95)], cats: { 'layout-responsive': 75 } }),
  );
  const doc = comparisonDoc(c.baseline, c.after, c.diff, { includeUrl: true, now: NOW });

  it('has the verdict, both scores and what moved', () => {
    expect(doc).toMatchObject({ format: 'sde-deslop-comparison', exportedAt: '2026-12-06T12:00:00.000Z', verdict: 'regression', recalibrated: false, scoreChange: -10, current: { score: 80 }, baseline: { name: 'before redesign', score: 90 } });
    expect(doc.baseline.savedAt).toBe('2026-11-01T00:00:00.000Z');
    expect(doc.categories).toEqual([{ category: 'layout-responsive', before: 90, after: 75, change: -15 }]);
    expect(doc.newFindings.map((f) => f.ruleId)).toEqual(['c']);
    expect(doc.newFindings[0]).toMatchObject({ title: 'Page scrolls sideways', severity: 'critical', occurrences: 3 });
    expect(doc.resolvedFindings.map((f) => f.ruleId)).toEqual(['a']);
    expect(doc.changedFindings).toEqual([expect.objectContaining({ ruleId: 'b', severity: { from: 'info', to: 'warning' }, worse: true })]);
    expect(doc.components.map((x) => [x.id, x.change])).toEqual([['btn', 'worse'], ['fresh', 'new'], ['old', 'gone']]);
  });
  it('has no selectors, element ids, evidence or explanations, in any format', () => {
    for (const f of formats) expect(render(c, f), f).not.toMatch(/selector-that-must-not-appear|el-1|elementIds|must not appear/);
  });
  it('names the verdict in plain words in Markdown and HTML', () => {
    expect(render(c, 'markdown')).toContain('**Regression: something got worse since the baseline.**');
    expect(render(c, 'html')).toContain('Regression: something got worse since the baseline.');
  });
});

describe('the verdict', () => {
  it('is no-change when nothing differs, no-regression when only things improved', () => {
    const same = compare(report({ issues: [issue('a::g::1')] }), report({ issues: [issue('a::g::1')] }));
    expect(comparisonDoc(same.baseline, same.after, same.diff, { includeUrl: true, now: NOW }).verdict).toBe('no-change');
    expect(render(same, 'markdown')).toContain('No changes since the baseline.');
    const better = compare(report({ score: 80, issues: [issue('a::g::1')] }), report({ score: 90 }));
    expect(comparisonDoc(better.baseline, better.after, better.diff, { includeUrl: true, now: NOW })).toMatchObject({ verdict: 'no-regression', scoreChange: 10 });
  });
  it('leaves scores out when scoring was recalibrated, and says so', () => {
    const c = compare(report({ schema: 2, score: 70 }), report({ schema: 3, score: 90 }));
    const doc = comparisonDoc(c.baseline, c.after, c.diff, { includeUrl: true, now: NOW });
    expect(doc).toMatchObject({ recalibrated: true, scoreChange: null, categories: [] });
    expect(render(c, 'markdown')).toContain('recalibrated');
    expect(render(c, 'html')).toContain('recalibrated');
  });
});

describe('the page address', () => {
  it('is left out when asked, in every format', () => {
    const c = compare(report(), report({ score: 80 }));
    for (const f of formats) {
      expect(render(c, f, true), f).toContain('shop.test/products');
      expect(render(c, f, false), f).not.toContain('shop.test');
    }
  });
});

describe('secrets', () => {
  it('are masked in the baseline name and in every title, in every format', () => {
    const c = compare(
      report({ issues: [issue('a::g::1', { title: `Mail ${EMAIL}` })] }),
      report({ issues: [issue('c::g::1', { title: `Key ${KEY}` })] }),
      `notes ${EMAIL} ${KEY}`,
    );
    for (const f of formats) {
      const text = render(c, f);
      expect(text, f).not.toContain('sk-ant-api03');
      expect(text, f).not.toContain('jane.doe');
      expect(text, f).toContain('[redacted:');
    }
  });
});

describe('JSON', () => {
  it('parses back to the document', () => {
    const c = compare(report({ issues: [issue('a::g::1')] }), report());
    const text = render(c, 'json');
    expect(text.endsWith('\n')).toBe(true);
    expect(JSON.parse(text)).toMatchObject({ format: 'sde-deslop-comparison', verdict: 'no-regression', resolvedFindings: [{ ruleId: 'a' }] });
  });
});

describe('Markdown and HTML', () => {
  const hostile = compare(report(), report({ issues: [issue('c::g::1', { title: '<script>alert(1)</script> *x* |y|' })] }), '<img src=x onerror=alert(2)>');
  it('escapes markup in Markdown', () => {
    const md = render(hostile, 'markdown');
    expect(md).not.toMatch(/(^|[^\\])</m); // every < is escaped
    expect(md).toContain('\\<script\\>');
    expect(md).toContain('\\*x\\*');
  });
  it('is one self-contained HTML file whose text stays text', () => {
    const html = render(hostile, 'html');
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'");
    expect(html).not.toMatch(/<script|<img|<link|<iframe/i);
    expect(html).toContain('&lt;script&gt;');
    expect(html.startsWith('<!doctype html>')).toBe(true);
  });
});

describe('file names', () => {
  it('carry the date and the format, and never the site or the baseline name', () => {
    expect(comparisonFileName('markdown', NOW)).toBe('sde-deslop-comparison-2026-12-06.md');
    expect(comparisonFileName('json', NOW)).toBe('sde-deslop-comparison-2026-12-06.json');
    expect(comparisonFileName('html', NOW)).toBe('sde-deslop-comparison-2026-12-06.html');
  });
});
