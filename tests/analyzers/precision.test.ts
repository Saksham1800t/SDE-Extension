import { describe, expect, it } from 'vitest';
import { classify, gate, matches, pct, PRECISION_TARGETS, recall, renderMarkdown, summarize, type Finding, type SiteResult, type Tier } from '../eval/precision';
import { p95, percentile } from '../stress/stats';

const f = (ruleId: string, o: Partial<Finding> = {}): Finding => ({ ruleId, confidence: 'definite', severity: 'warning', title: ruleId, selectors: ['main > div#a'], occurrences: 1, ...o });

describe('matching', () => {
  it('matches a rule exactly or by prefix, and a selector by substring', () => {
    expect(matches({ ruleId: 'axe/image-alt' }, f('axe/image-alt'))).toBe(true);
    expect(matches({ ruleId: 'axe/image-alt' }, f('axe/image-altx'))).toBe(false);
    expect(matches({ ruleId: 'component/*' }, f('component/outlier-padding'))).toBe(true);
    expect(matches({ ruleId: 'axe/*' }, f('layout/overflow'))).toBe(false);
    expect(matches({ ruleId: 'axe/image-alt', contains: '#a' }, f('axe/image-alt'))).toBe(true);
    expect(matches({ ruleId: 'axe/image-alt', contains: '#zzz' }, f('axe/image-alt'))).toBe(false);
  });
  it('matches a finding with several selectors if any of them fits', () => {
    expect(matches({ ruleId: 'r', contains: '#second' }, f('r', { selectors: ['#first', 'div#second'] }))).toBe(true);
  });
});

describe('classify', () => {
  const labels = {
    seeded: [{ ruleId: 'axe/image-alt', contains: '#hero' }],
    verdicts: [{ ruleId: 'axe/region', verdict: 'FP' as const, note: 'landmark exists' }, { ruleId: 'layout/*', verdict: 'TP' as const }],
  };
  it('a seeded defect is a TP', () => {
    expect(classify([f('axe/image-alt', { selectors: ['img#hero'] })], labels)[0]).toMatchObject({ verdict: 'TP', via: 'seeded' });
  });
  it('a verdict label decides everything else, and carries its note', () => {
    const [fp, tp] = classify([f('axe/region'), f('layout/clipped-text')], labels);
    expect(fp).toMatchObject({ verdict: 'FP', via: 'label', note: 'landmark exists' });
    expect(tp).toMatchObject({ verdict: 'TP', via: 'label' });
  });
  it('anything nobody judged is unlabeled, never assumed correct', () => {
    expect(classify([f('axe/heading-order')], labels)[0]).toMatchObject({ verdict: 'unlabeled', via: null });
  });
  it('a seeded match wins over a contradicting verdict', () => {
    const both = { seeded: [{ ruleId: 'r' }], verdicts: [{ ruleId: 'r', verdict: 'FP' as const }] };
    expect(classify([f('r')], both)[0]!.verdict).toBe('TP');
  });
});

describe('recall', () => {
  it('counts seeded defects that were found and lists the ones that were not', () => {
    const r = recall([{ ruleId: 'a' }, { ruleId: 'b', contains: '#x' }, { ruleId: 'c' }], [f('a'), f('b', { selectors: ['#x'] })]);
    expect(r).toMatchObject({ found: 2, total: 3 });
    expect(r.missed).toEqual([{ ruleId: 'c' }]);
  });
  it('a defect on the wrong element is a miss', () => {
    expect(recall([{ ruleId: 'b', contains: '#x' }], [f('b', { selectors: ['#y'] })]).found).toBe(0);
  });
});

function site(id: string, items: Array<[Finding, 'TP' | 'FP' | 'unlabeled']>, seeded = { found: 0, total: 0 }): SiteResult {
  return {
    id, kind: 'synthetic', stack: 'test', score: 90, needsReview: 0,
    classified: items.map(([finding, verdict]) => ({ finding, verdict, via: verdict === 'unlabeled' ? null : 'label' })),
    recall: { ...seeded, missed: [] },
  };
}
const many = (n: number, tier: Tier, verdict: 'TP' | 'FP', ruleId = `r-${tier}`): Array<[Finding, 'TP' | 'FP']> => Array.from({ length: n }, () => [f(ruleId, { confidence: tier }), verdict]);

describe('summarize and gate', () => {
  it('computes precision per tier against the PLAN targets', () => {
    const s = summarize([site('a', [...many(49, 'definite', 'TP'), ...many(1, 'definite', 'FP'), ...many(17, 'likely', 'TP'), ...many(3, 'likely', 'FP'), ...many(3, 'heuristic', 'TP'), ...many(2, 'heuristic', 'FP')])]);
    expect(s.byTier.definite).toMatchObject({ tp: 49, fp: 1, precision: 0.98, met: true });
    expect(s.byTier.likely).toMatchObject({ tp: 17, fp: 3, met: true }); // exactly 85%
    expect(s.byTier.heuristic).toMatchObject({ precision: 0.6, met: true });
    expect(s.byTier.definite.target).toBe(PRECISION_TARGETS.definite);
  });

  it('a tier just under its target fails the gate with a readable reason', () => {
    const s = summarize([site('a', [...many(48, 'definite', 'TP'), ...many(2, 'definite', 'FP')])]); // 96%
    expect(s.byTier.definite.met).toBe(false);
    const g = gate(s);
    expect(g.pass).toBe(false);
    expect(g.failures[0]).toMatch(/definite precision 96\.0% is below the 98\.0% target \(48 TP, 2 FP\)/);
  });

  it('is n/a (not a pass or a fail) for a tier with nothing judged', () => {
    const s = summarize([site('a', many(5, 'definite', 'TP'))]);
    expect(s.byTier.heuristic).toMatchObject({ precision: null, met: null });
    expect(gate(s).pass).toBe(true);
  });

  it('breaks precision down per rule and marks rules below target as experimental', () => {
    const s = summarize([site('a', [...many(9, 'likely', 'TP', 'good'), ...many(1, 'likely', 'FP', 'good'), ...many(1, 'likely', 'TP', 'bad'), ...many(1, 'likely', 'FP', 'bad')])]);
    const bad = s.byRule.find((r) => r.ruleId === 'bad')!;
    expect(bad).toMatchObject({ belowTarget: true });
    expect(bad.counts.precision).toBe(0.5);
    expect(s.byRule.find((r) => r.ruleId === 'good')!.belowTarget).toBe(false); // 90% is above the 85% target for the likely tier
    expect(s.experimental).toContain('bad');
  });

  it('treats unlabeled findings as a failure unless explicitly allowed', () => {
    const s = summarize([site('a', [...many(10, 'definite', 'TP'), [f('mystery'), 'unlabeled']])]);
    expect(s.unlabeled).toBe(1);
    expect(gate(s).failures.join()).toMatch(/1 finding\(s\) have no label/);
    expect(gate(s, { allowUnlabeled: true }).pass).toBe(true);
  });

  it('computes recall across sites and fails the gate below 90%', () => {
    const ok = summarize([site('a', [], { found: 9, total: 10 })]);
    expect(ok.recall).toMatchObject({ rate: 0.9, met: true });
    const bad = summarize([site('a', [], { found: 4, total: 5 }), site('b', [], { found: 4, total: 5 })]);
    expect(bad.recall).toMatchObject({ found: 8, total: 10, met: false });
    expect(gate(bad).failures.join()).toMatch(/recall 80\.0% is below the 90\.0% target \(8\/10/);
  });

  it('passes when everything meets its target', () => {
    const s = summarize([site('a', [...many(60, 'definite', 'TP'), ...many(9, 'likely', 'TP'), ...many(1, 'likely', 'FP')], { found: 5, total: 5 })]);
    expect(gate(s)).toEqual({ pass: true, failures: [] });
  });
});

describe('report', () => {
  it('says plainly that a synthetic corpus does not satisfy PLAN §13.3', () => {
    const results = [site('a', [...many(3, 'definite', 'TP'), [f('axe/region'), 'FP']], { found: 1, total: 1 })];
    const md = renderMarkdown(summarize(results), results, gate(summarize(results)));
    expect(md).toContain('This corpus is synthetic');
    expect(md).toContain('does **not** satisfy PLAN §13.3');
    expect(md).toContain('## False positives, unlabeled findings and misses');
    expect(md).toContain('**FP** axe/region');
  });
  it('omits the synthetic warning for real sites', () => {
    const real: SiteResult = { ...site('r', many(2, 'definite', 'TP')), kind: 'real' };
    expect(renderMarkdown(summarize([real]), [real], gate(summarize([real])))).not.toContain('synthetic');
  });
  it('formats percentages', () => {
    expect(pct(0.98)).toBe('98.0%');
  });
});

describe('stress statistics', () => {
  it('uses nearest-rank percentiles', () => {
    expect(percentile([10, 20, 30, 40, 50], 50)).toBe(30);
    expect(p95([1, 2, 3, 4, 5])).toBe(5); // 5 samples: P95 is the maximum
    expect(p95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
    expect(percentile([7], 95)).toBe(7);
    expect(() => percentile([], 50)).toThrow();
  });
});
