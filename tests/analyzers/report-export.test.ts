import { describe, expect, it } from 'vitest';
import { EXPORT_FORMATS, exportDoc, exportFileName, renderExport, type ExportFormat } from '../../src/devtools/panel/utils/report-export';
import { RULE_CATEGORIES, type AuditIssue, type AuditReport, type ComponentCluster } from '../../src/types/audit';

const NOW = Date.UTC(2026, 11, 6, 12, 0, 0);
const KEY = 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789';
const EMAIL = 'jane.doe@example.com';

const issue = (o: Partial<AuditIssue> = {}): AuditIssue => ({
  dedupeKey: 'layout/clipped-text::g::clipped', ruleId: 'layout/clipped-text', source: 'native', category: 'layout-responsive', severity: 'warning', confidence: 'likely', outcome: 'fail',
  title: 'Text is cut off', explanation: 'Two elements clip their text.', evidence: { width: '120px' }, occurrenceCount: 2, elementIds: ['el-1', 'el-2'],
  selectors: ['main > .note', 'main > .other'], currentValue: 'clipped', expectedValue: 'visible', fix: 'Add an ellipsis.', ...o,
});

const cluster = (o: Partial<ComponentCluster> = {}): ComponentCluster => ({
  clusterId: 'button:md:solid', componentType: 'button', detectionConfidence: 'likely', sizeBucket: 'md', consistencyScore: 72, totalInstances: 6,
  recommendedSpec: { 'border-radius': { value: '8px', share: 0.83 } }, outliers: [{ elementId: 'el-9', selector: 'main > button.odd', diffs: { 'border-radius': { actual: '2px', expected: '8px' } } }], ...o,
});

function report(o: { issues?: AuditIssue[]; critical?: AuditIssue[]; review?: AuditIssue[]; clusters?: ComponentCluster[] } = {}): AuditReport {
  const categoryScores = Object.fromEntries(RULE_CATEGORIES.map((c, i) => [c, { score: i === 6 ? null : 90 - i, weight: 0, effectiveWeight: 0, applicableChecks: 0, failedChecks: 0, deductions: 0 }]));
  return {
    schemaVersion: 3, url: 'https://shop.test/products', viewport: { label: 'desktop', width: 1280, height: 800, emulated: false }, timestamp: 1, score: 84,
    scoreExplanation: ['Start at 100', 'Final score: 84'], categoryScores, criticalIssues: o.critical ?? [], issues: o.issues ?? [issue()], needsReview: o.review ?? [], clusters: o.clusters ?? [cluster()],
    discovered: {}, coverage: { scannedElements: 120, framesScanned: 1, framesSkipped: [{ origin: 'https://ads.test', reason: 'not-granted' }], closedShadowRootsScanned: 0, excludedSubtrees: 0, a11yCoverage: { axeElements: 100, nativeFallbackElements: 0 }, provenanceSource: 'unknown', cdpFeatures: [] },
    timing: { collectMs: 1, axeMs: 1, analyzeMs: 1, totalMs: 3 },
  } as unknown as AuditReport;
}

const formats = EXPORT_FORMATS.map((f) => f.id);
const render = (r: AuditReport, f: ExportFormat, includeUrl = true) => renderExport(r, f, { includeUrl, now: NOW });

describe('what an export holds', () => {
  const doc = exportDoc(report({ critical: [issue({ severity: 'critical', criticalDomain: 'layout', title: 'Page scrolls sideways', dedupeKey: 'layout/horizontal-overflow::p::page' })], review: [issue({ outcome: 'needs-review', title: 'Check this' })] }), { includeUrl: true, now: NOW });

  it('has the score, categories, findings, review items and groups', () => {
    expect(doc).toMatchObject({ format: 'sde-deslop-report', schemaVersion: 3, exportedAt: '2026-12-06T12:00:00.000Z', score: 84 });
    expect(doc.page).toEqual({ url: 'https://shop.test/products', viewport: 'desktop', width: 1280, height: 800 });
    expect(doc.categories).toHaveLength(RULE_CATEGORIES.length);
    expect(doc.categories.at(-1)!.score).toBeNull();
    expect(doc.issues.map((i) => i.title)).toEqual(['Page scrolls sideways', 'Text is cut off']);
    expect(doc.issues[0]!.severity).toBe('critical (layout)');
    expect(doc.needsReview.map((i) => i.title)).toEqual(['Check this']);
    expect(doc.components[0]).toMatchObject({ id: 'button:md:solid', consistency: 72, instances: 6, spec: { 'border-radius': '8px (83% of the group)' } });
    expect(doc.components[0]!.outliers[0]).toEqual({ selector: 'main > button.odd', differences: { 'border-radius': '2px instead of 8px' } });
    expect(doc.coverage).toEqual({ elements: 120, frames: 1, framesNotScanned: 1, checkedByAxe: 100 });
  });
  it('has no element ids and no styles', () => {
    for (const f of formats) {
      const text = render(report(), f);
      expect(text, f).not.toMatch(/el-1|el-2|el-9|elementIds|elementId/);
    }
  });
  it('caps the selectors and outliers it lists', () => {
    const many = issue({ selectors: Array.from({ length: 60 }, (_, i) => `.s${i}`), occurrenceCount: 60 });
    expect(exportDoc(report({ issues: [many] }), { includeUrl: true, now: NOW }).issues[0]!.selectors).toHaveLength(25);
    const outliers = Array.from({ length: 50 }, (_, i) => ({ elementId: `e${i}`, selector: `.o${i}`, diffs: {} }));
    expect(exportDoc(report({ clusters: [cluster({ outliers })] }), { includeUrl: true, now: NOW }).components[0]!.outliers).toHaveLength(20);
  });
});

describe('the page address', () => {
  it('is left out when asked, in every format', () => {
    for (const f of formats) {
      expect(render(report(), f, true), f).toContain('shop.test/products');
      expect(render(report(), f, false), f).not.toContain('shop.test');
    }
  });
});

describe('secrets', () => {
  const leaky = report({
    issues: [issue({ title: `Button "${EMAIL}" is cut off`, explanation: `Found key ${KEY}`, evidence: { note: `contact ${EMAIL}` }, fix: `Remove ${KEY}`, selectors: [`main > a[href="mailto:${EMAIL}"]`], currentValue: KEY })],
    review: [issue({ outcome: 'needs-review', title: `Review ${KEY}` })],
    clusters: [cluster({ clusterId: `button:${EMAIL}`, outliers: [{ elementId: 'x', selector: `.k-${KEY}`, diffs: { color: { actual: EMAIL, expected: KEY } } }] })],
  });
  for (const f of formats) {
    it(`does not survive into the ${f} export`, () => {
      const text = render(leaky, f);
      expect(text).not.toContain('sk-ant-api03');
      expect(text).not.toContain('jane.doe');
      expect(text).toContain('[redacted:');
    });
  }
});

describe('JSON', () => {
  it('parses back to the document', () => {
    const text = render(report(), 'json');
    expect(text.endsWith('\n')).toBe(true);
    const parsed = JSON.parse(text) as { format: string; issues: Array<{ ruleId: string; helpUrl: string | null; expected: string | null }> };
    expect(parsed.format).toBe('sde-deslop-report');
    expect(parsed.issues[0]).toMatchObject({ ruleId: 'layout/clipped-text', helpUrl: null, expected: 'visible' });
  });
  it('stays valid JSON when a value is masked or holds quotes', () => {
    const text = render(report({ issues: [issue({ title: `say "hi" ${KEY}`, fix: 'a\\b\nc' })] }), 'json');
    expect(() => JSON.parse(text)).not.toThrow();
  });
});

describe('Markdown', () => {
  it('has the sections and escapes markup in text', () => {
    const text = render(report({ issues: [issue({ title: 'A <b>bold</b> [link](x) *star* |pipe|', selectors: ['a`b'] })], review: [issue({ outcome: 'needs-review', title: 'Look' })] }), 'markdown');
    expect(text).toContain('# SDE-Deslop report');
    expect(text).toContain('Score: **84/100**');
    expect(text).toContain('## Categories');
    expect(text).toContain('## Findings (1)');
    expect(text).toContain('## Needs a human check (1)');
    expect(text).toContain('## Component groups (1)');
    expect(text).toContain('A \\<b\\>bold\\</b\\> \\[link\\](x) \\*star\\* \\|pipe\\|');
    expect(text).toContain("`a'b`"); // a backtick cannot end its own code span
    expect(text).not.toContain('<b>');
  });
  it('says so when nothing failed', () => {
    expect(render(report({ issues: [], clusters: [] }), 'markdown')).toContain('No failing findings.');
  });
});

describe('HTML', () => {
  const hostile = report({ issues: [issue({ title: '<script>alert(1)</script><img src=x onerror=alert(2)>', fix: '"><svg onload=alert(3)>', helpUrl: 'javascript:alert(4)' })], clusters: [cluster({ clusterId: '<i>x</i>' })] });
  const html = render(hostile, 'html');

  it('escapes everything it prints', () => {
    expect(html).not.toMatch(/<script|<img|<svg|<i>x/);
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
  });
  it('is one self-contained file: inline style, a policy that forbids loading anything, no scripts or external resources', () => {
    expect(html).toContain("default-src 'none'; style-src 'unsafe-inline'");
    const plain = render(report(), 'html');
    expect(plain).not.toMatch(/<script|<link|<img|<iframe|src=|@import|url\(/i);
    expect(html).not.toMatch(/<script|<link|<img|<iframe|<svg/i); // hostile text stays text, never becomes markup
    expect(html.startsWith('<!doctype html>')).toBe(true);
  });
  it('links only to https documentation', () => {
    expect(html).not.toContain('javascript:');
    const ok = render(report({ issues: [issue({ helpUrl: 'https://dequeuniversity.com/rules/axe/4.10/button-name' })] }), 'html');
    expect(ok).toContain('<a href="https://dequeuniversity.com/rules/axe/4.10/button-name" rel="noopener noreferrer">');
    expect(render(report({ issues: [issue({ helpUrl: 'http://insecure.test/x' })] }), 'html')).not.toContain('insecure.test');
    expect(render(report({ issues: [issue({ helpUrl: 'https://x.test/"onmouseover="alert(1)' })] }), 'html')).not.toContain('onmouseover');
  });
});

describe('file names', () => {
  it('carry the date and the format, and never the site', () => {
    expect(exportFileName('markdown', NOW)).toBe('sde-deslop-report-2026-12-06.md');
    expect(exportFileName('json', NOW)).toBe('sde-deslop-report-2026-12-06.json');
    expect(exportFileName('html', NOW)).toBe('sde-deslop-report-2026-12-06.html');
  });
});
