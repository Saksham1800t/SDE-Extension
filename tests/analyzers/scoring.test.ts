import { describe, expect, it } from 'vitest';
import { computeScore, penaltyOf } from '../../src/analyzers/scoring';
import type { AuditIssue, Confidence, RuleCategory, Severity } from '../../src/types/audit';
import { DEFAULT_SCORING_CONFIG as cfg } from '../../src/types/config';

let n = 0;
function issue(o: Partial<AuditIssue> = {}): AuditIssue {
  return {
    dedupeKey: `k${++n}`, ruleId: 'rule/a', source: 'native', category: 'layout-responsive', severity: 'warning', confidence: 'definite',
    outcome: 'fail', title: 't', explanation: 'why.', evidence: {}, occurrenceCount: 1, elementIds: [], selectors: [], currentValue: '', fix: 'f', ...o,
  };
}
const score = (issues: AuditIssue[], applicable: Partial<Record<RuleCategory, number>> = { 'layout-responsive': 4 }) => computeScore({ issues, applicableChecks: applicable });

describe('penalty = base x confidenceMult x (1 + log2(n))', () => {
  const bases: Record<Severity, number> = { critical: 25, warning: 8, info: 2 };
  const mults: Record<Confidence, number> = { definite: 1, likely: 0.6, heuristic: 0.3 };
  for (const sev of Object.keys(bases) as Severity[]) {
    for (const conf of Object.keys(mults) as Confidence[]) {
      it(`${sev} / ${conf} with 1 occurrence`, () => {
        expect(penaltyOf(issue({ severity: sev, confidence: conf }))).toBeCloseTo(bases[sev] * mults[conf], 10);
      });
    }
  }
  it.each([[1, 1], [2, 2], [4, 3], [8, 4], [16, 5]])('%i occurrences scale by %f', (count, factor) => {
    expect(penaltyOf(issue({ occurrenceCount: count }))).toBeCloseTo(8 * factor, 10);
  });
  it('scales sub-linearly for non-powers of two', () => {
    expect(penaltyOf(issue({ occurrenceCount: 3 }))).toBeCloseTo(8 * (1 + Math.log2(3)), 10);
  });
  it('treats 0 occurrences as 1 and never returns NaN', () => {
    expect(penaltyOf(issue({ occurrenceCount: 0 }))).toBe(8);
  });
  it('needs-review issues cost nothing, at any severity', () => {
    expect(penaltyOf(issue({ outcome: 'needs-review', severity: 'critical' }))).toBe(0);
  });
  it('honours custom configuration', () => {
    expect(penaltyOf(issue(), { ...cfg, base: { ...cfg.base, warning: 10 } })).toBe(10);
  });
});

describe('rule cap (30 critical, 15 warning, 6 info, per ruleId)', () => {
  it('caps the summed penalty of one rule', () => {
    const r = score([issue({ severity: 'critical', occurrenceCount: 8 })]); // 25 x 4 = 100 -> 30
    expect(r.categoryScores['layout-responsive'].deductions).toBe(30);
    expect(r.categoryScores['layout-responsive'].score).toBe(70);
  });
  it('shares the cap across several issues of the same rule', () => {
    const r = score([issue({ ruleId: 'r/x', severity: 'critical' }), issue({ ruleId: 'r/x', severity: 'critical' })]); // 25 + 25 -> 30
    expect(r.categoryScores['layout-responsive'].deductions).toBe(30);
  });
  it('does not cap across different rules', () => {
    const r = score([issue({ ruleId: 'r/1', severity: 'critical' }), issue({ ruleId: 'r/2', severity: 'critical' })]);
    expect(r.categoryScores['layout-responsive'].deductions).toBe(50);
  });
  it('caps a warning rule lower than a critical one', () => {
    const r = score([issue({ severity: 'warning', occurrenceCount: 27 })]); // 8 x 5.75 = 46 -> 15
    expect(r.categoryScores['layout-responsive'].deductions).toBe(15);
    expect(score([issue({ severity: 'info', occurrenceCount: 22 })]).categoryScores['layout-responsive'].deductions).toBe(6); // 2 x 5.46 = 10.9 -> 6
  });
  it('caps a rule by the highest severity among its issues', () => {
    const r = score([issue({ ruleId: 'r/x', severity: 'warning', occurrenceCount: 27 }), issue({ ruleId: 'r/x', severity: 'critical', occurrenceCount: 1 })]); // 46 + 25 -> 30
    expect(r.categoryScores['layout-responsive'].deductions).toBe(30);
  });
  it('leaves penalties under the cap untouched', () => {
    expect(score([issue()]).categoryScores['layout-responsive'].deductions).toBe(8);
  });
});

describe('category score', () => {
  it('= 100 - sum of penalties, clamped to [0, 100]', () => {
    const many = Array.from({ length: 6 }, (_, i) => issue({ ruleId: `r/${i}`, severity: 'critical' })); // 150 deducted
    expect(score(many).categoryScores['layout-responsive'].score).toBe(0);
    expect(score([]).categoryScores['layout-responsive'].score).toBe(100);
  });
  it('is null when no check was applicable, and that category is excluded from the weights', () => {
    const r = score([], { 'layout-responsive': 2 });
    expect(r.categoryScores.accessibility.score).toBeNull();
    expect(r.categoryScores.accessibility.effectiveWeight).toBe(0);
  });
  it('treats a category with failures as applicable even if the analyzer reported 0 checks', () => {
    const r = score([issue()], {});
    expect(r.categoryScores['layout-responsive'].score).toBe(92);
    expect(r.categoryScores['layout-responsive'].applicableChecks).toBe(1);
  });
  it('counts failed checks as distinct failing rules', () => {
    const r = score([issue({ ruleId: 'r/1' }), issue({ ruleId: 'r/1' }), issue({ ruleId: 'r/2' }), issue({ ruleId: 'r/3', outcome: 'needs-review' })]);
    expect(r.categoryScores['layout-responsive'].failedChecks).toBe(2);
  });
});

describe('weights are renormalised over applicable categories', () => {
  it('effective weights sum to 1 and keep their proportions', () => {
    const r = score([], { 'layout-responsive': 1, 'component-consistency': 1, accessibility: 1 }); // .2, .2, .3
    const eff = r.categoryScores;
    expect(eff.accessibility.effectiveWeight).toBeCloseTo(0.3 / 0.7, 10);
    expect(eff['layout-responsive'].effectiveWeight).toBeCloseTo(0.2 / 0.7, 10);
    expect(eff['component-consistency'].effectiveWeight).toBeCloseTo(0.2 / 0.7, 10);
    const total = Object.values(eff).reduce((s, c) => s + c.effectiveWeight, 0);
    expect(total).toBeCloseTo(1, 10);
  });
  it('raw score = sum of category score x effective weight', () => {
    // layout 100 - 8 = 92 (weight .2), components 100 - 25 = 75 (weight .2) -> equal effective weights: 83.5
    const r = score([issue(), issue({ ruleId: 'component/x', category: 'component-consistency', severity: 'critical' })], { 'layout-responsive': 1, 'component-consistency': 1 });
    expect(r.score).toBe(84); // 83.5 rounds to 84
    expect(r.scoreExplanation).toContain('Raw score: 83.5');
  });
  it('a lone applicable category carries the whole score', () => {
    expect(score([issue()], { 'layout-responsive': 1 }).score).toBe(92);
  });
  it('an empty page with nothing applicable scores 100', () => {
    const r = score([], {});
    expect(r.score).toBe(100);
    expect(r.scoreExplanation).toContain('Raw score: 100 (no checks were applicable)');
  });
  it('rounds the final score to an integer', () => {
    expect(Number.isInteger(score([issue({ confidence: 'likely' })]).score)).toBe(true); // 100 - 4.8 = 95.2
    expect(score([issue({ confidence: 'likely' })]).score).toBe(95);
  });
});

describe('critical caps (applied after weighting)', () => {
  const crit = (domain: 'accessibility' | 'layout', ruleId: string, extra: Partial<AuditIssue> = {}) =>
    issue({ ruleId, severity: 'critical', criticalDomain: domain, category: domain === 'layout' ? 'layout-responsive' : 'accessibility', ...extra });
  const both = { 'layout-responsive': 4, accessibility: 4 };

  it('one critical accessibility issue caps at 70, two or more at 60', () => {
    const lowPenalty = (extra: Partial<AuditIssue>) => ({ confidence: 'heuristic' as const, ...extra }); // keep raw score high
    expect(score([crit('accessibility', 'a/1', lowPenalty({}))], both).score).toBe(70);
    expect(score([crit('accessibility', 'a/1', lowPenalty({})), crit('accessibility', 'a/2', lowPenalty({}))], both).score).toBe(60);
  });
  it('one critical layout issue caps at 80, two or more at 72', () => {
    const l = (id: string) => crit('layout', id, { confidence: 'heuristic' });
    expect(score([l('l/1')]).score).toBe(80);
    expect(score([l('l/1'), l('l/2')]).score).toBe(72);
  });
  it('the lower cap wins when both apply', () => {
    const r = score([crit('layout', 'l/1', { confidence: 'heuristic' }), crit('accessibility', 'a/1', { confidence: 'heuristic' })], both);
    expect(r.score).toBe(70);
    expect(r.scoreExplanation.some((l) => l.startsWith('Cap 80') && l.includes('a lower cap applies'))).toBe(true);
  });
  it('never raises a score that is already below the cap', () => {
    const r = score([crit('layout', 'l/1'), ...Array.from({ length: 4 }, (_, i) => issue({ ruleId: `w/${i}`, severity: 'critical' }))]);
    expect(r.score).toBeLessThan(80);
  });
  it('ignores needs-review and non-critical issues', () => {
    expect(score([crit('layout', 'l/1', { outcome: 'needs-review' })]).score).toBe(100);
    expect(score([crit('layout', 'l/1', { severity: 'warning', confidence: 'heuristic' })]).score).toBeGreaterThan(80);
  });
  it('can be turned off', () => {
    const off = { ...cfg, criticalCaps: { ...cfg.criticalCaps, enabled: false } };
    const r = computeScore({ issues: [crit('layout', 'l/1', { confidence: 'heuristic' })], applicableChecks: { 'layout-responsive': 1 } }, off);
    expect(r.score).toBe(Math.round(100 - 25 * 0.3));
    expect(r.scoreExplanation).toContain('Critical caps: turned off');
  });
});

describe('score explanation', () => {
  it('lists every category, then the raw score, each cap, then the final score, in order', () => {
    const r = score([issue({ severity: 'critical', criticalDomain: 'layout', confidence: 'heuristic' })]);
    const lines = r.scoreExplanation;
    expect(lines).toHaveLength(7 + 1 + 1 + 1);
    expect(lines[0]).toMatch(/^accessibility: not applicable on this page/);
    expect(lines[1]).toMatch(/^layout-responsive: 92\.5 \(−7\.5 from 1 failed of 4 checks; weight 20%, effective 100%\)/);
    expect(lines[7]).toBe('Raw score: 92.5');
    expect(lines[8]).toBe('Cap 80: 1 critical layout issue');
    expect(lines[9]).toBe('Final score: 80 (capped from 92.5 to 80)');
  });
  it('has no cap lines when nothing is capped', () => {
    expect(score([issue()]).scoreExplanation.at(-1)).toBe('Final score: 92');
  });
});

describe('issue impact text', () => {
  it('appends the exact points to the explanation', () => {
    const [i] = score([issue()], { 'layout-responsive': 1 }).issues;
    expect(i!.explanation).toBe('why. Score impact: −8 points in layout-responsive, about −8 overall.');
  });
  it('uses the effective weight for the overall figure', () => {
    const [i] = score([issue()], { 'layout-responsive': 1, accessibility: 1 }).issues; // .2 / .5 = 0.4
    expect(i!.explanation).toContain('about −3.2 overall');
  });
  it('shows the cap factor when a rule is capped', () => {
    const [i] = score([issue({ severity: 'critical', occurrenceCount: 8 })]).issues;
    expect(i!.explanation).toContain('−30 points in layout-responsive');
    expect(i!.explanation).toContain('capped at 30 points');
  });
  it('names the cap that matches the severity of the rule', () => {
    const [i] = score([issue({ severity: 'warning', occurrenceCount: 27 })]).issues;
    expect(i!.explanation).toContain('−15 points in layout-responsive');
    expect(i!.explanation).toContain('capped at 15 points');
  });
  it('says needs-review issues are not scored and does not mutate the input', () => {
    const input = issue({ outcome: 'needs-review' });
    const [out] = score([input]).issues;
    expect(out!.explanation).toBe('why. Needs review: not scored.');
    expect(input.explanation).toBe('why.');
  });
});

describe('determinism', () => {
  it('gives identical results for identical input', () => {
    const issues = [issue(), issue({ ruleId: 'r/2', severity: 'critical', criticalDomain: 'layout' })];
    expect(score(issues)).toEqual(score(issues));
  });
});
