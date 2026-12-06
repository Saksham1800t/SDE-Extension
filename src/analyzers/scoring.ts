// Scoring, exactly as specified in PLAN §12. Pure.
import type { AuditIssue, CategoryScore, RuleCategory } from '../types/audit';
import { RULE_CATEGORIES } from '../types/audit';
import type { ScoringConfig } from '../types/config';
import { DEFAULT_SCORING_CONFIG } from '../types/config';
import { round } from './parse';

/** penalty(issue) = base[severity] x confidenceMult[confidence] x (1 + log2(occurrenceCount)); needs-review = 0. */
export function penaltyOf(issue: AuditIssue, cfg: ScoringConfig = DEFAULT_SCORING_CONFIG): number {
  if (issue.outcome !== 'fail') return 0; // needs-review is never scored
  const n = Math.max(1, issue.occurrenceCount);
  return cfg.base[issue.severity] * cfg.confidenceMult[issue.confidence] * (1 + Math.log2(n));
}

export interface ScoringInput {
  issues: readonly AuditIssue[];
  /** Rule-level checks that had something to evaluate on this page, per category. 0 = not applicable. */
  applicableChecks: Readonly<Partial<Record<RuleCategory, number>>>;
}

export interface ScoringResult {
  score: number;
  scoreExplanation: string[];
  categoryScores: Record<RuleCategory, CategoryScore>;
  /** The same issues with the exact score impact appended to each explanation. */
  issues: AuditIssue[];
}

const pct = (x: number) => `${round(x * 100, 1)}%`;
const signed = (x: number) => `−${round(x, 1)}`;

interface Cap {
  value: number;
  reason: string;
}

export function computeScore(input: ScoringInput, cfg: ScoringConfig = DEFAULT_SCORING_CONFIG): ScoringResult {
  const { issues } = input;

  // 1. Per-rule penalty, capped at ruleCap[severity]. A rule is capped by the highest severity among its issues, and
  //    several issues of one rule share that cap proportionally.
  const rawByRule = new Map<string, number>();
  const capByRule = new Map<string, number>();
  for (const i of issues) {
    rawByRule.set(i.ruleId, (rawByRule.get(i.ruleId) ?? 0) + penaltyOf(i, cfg));
    if (i.outcome === 'fail') capByRule.set(i.ruleId, Math.max(capByRule.get(i.ruleId) ?? 0, cfg.ruleCap[i.severity]));
  }
  const capOf = (ruleId: string): number => capByRule.get(ruleId) ?? cfg.ruleCap.critical;
  const capFactor = (ruleId: string): number => {
    const raw = rawByRule.get(ruleId) ?? 0;
    return raw > capOf(ruleId) ? capOf(ruleId) / raw : 1;
  };
  const cappedByRule = new Map([...rawByRule].map(([id, raw]) => [id, Math.min(raw, capOf(id))] as const));

  // 2. Category deductions and applicability.
  const failedRules: Record<RuleCategory, Set<string>> = Object.fromEntries(RULE_CATEGORIES.map((c) => [c, new Set<string>()])) as Record<RuleCategory, Set<string>>;
  const categoryOfRule = new Map<string, RuleCategory>();
  for (const i of issues) {
    categoryOfRule.set(i.ruleId, i.category);
    if (i.outcome === 'fail') failedRules[i.category].add(i.ruleId);
  }
  const deductions = Object.fromEntries(RULE_CATEGORIES.map((c) => [c, 0])) as Record<RuleCategory, number>;
  for (const [ruleId, capped] of cappedByRule) deductions[categoryOfRule.get(ruleId)!] += capped;

  const applicable = (c: RuleCategory) => Math.max(input.applicableChecks[c] ?? 0, failedRules[c].size);
  const live = RULE_CATEGORIES.filter((c) => applicable(c) > 0);
  const weightSum = live.reduce((s, c) => s + cfg.weights[c], 0);

  const categoryScores = Object.fromEntries(
    RULE_CATEGORIES.map((c) => {
      const isLive = applicable(c) > 0;
      const entry: CategoryScore = {
        score: isLive ? Math.min(100, Math.max(0, 100 - deductions[c])) : null, // null = not applicable here
        weight: cfg.weights[c],
        effectiveWeight: isLive && weightSum > 0 ? cfg.weights[c] / weightSum : 0,
        applicableChecks: applicable(c),
        failedChecks: failedRules[c].size,
        deductions: round(deductions[c], 2),
      };
      return [c, entry] as const;
    }),
  ) as Record<RuleCategory, CategoryScore>;

  // 3. Weighted raw score (an empty page has nothing to deduct, so it scores 100).
  const rawScore = live.length === 0 ? 100 : live.reduce((s, c) => s + categoryScores[c].score! * categoryScores[c].effectiveWeight, 0);

  // 4. Critical caps apply after weighting; the lowest applicable cap wins.
  const criticalCount = (domain: 'accessibility' | 'layout') => issues.filter((i) => i.outcome === 'fail' && i.severity === 'critical' && i.criticalDomain === domain).length;
  const caps: Cap[] = [];
  if (cfg.criticalCaps.enabled) {
    const a = criticalCount('accessibility');
    const l = criticalCount('layout');
    if (a >= 1) caps.push({ value: a >= 2 ? cfg.criticalCaps.accessibility.many : cfg.criticalCaps.accessibility.one, reason: `${a} critical accessibility issue${a === 1 ? '' : 's'}` });
    if (l >= 1) caps.push({ value: l >= 2 ? cfg.criticalCaps.layout.many : cfg.criticalCaps.layout.one, reason: `${l} critical layout issue${l === 1 ? '' : 's'}` });
  }
  const lowestCap = caps.length ? Math.min(...caps.map((c) => c.value)) : null;
  const score = Math.round(lowestCap === null ? rawScore : Math.min(rawScore, lowestCap));

  // 5. Explanation, in the order PLAN §12.2 lists it.
  const lines: string[] = [];
  for (const c of RULE_CATEGORIES) {
    const s = categoryScores[c];
    lines.push(
      s.score === null
        ? `${c}: not applicable on this page (weight ${pct(s.weight)} redistributed)`
        : `${c}: ${round(s.score, 1)} (−${round(s.deductions, 1)} from ${s.failedChecks} failed of ${s.applicableChecks} checks; weight ${pct(s.weight)}, effective ${pct(s.effectiveWeight)})`,
    );
  }
  lines.push(live.length === 0 ? 'Raw score: 100 (no checks were applicable)' : `Raw score: ${round(rawScore, 1)}`);
  if (!cfg.criticalCaps.enabled) lines.push('Critical caps: turned off');
  for (const cap of caps) lines.push(`Cap ${cap.value}: ${cap.reason}${cap.value === lowestCap ? '' : ' (a lower cap applies)'}`);
  lines.push(
    lowestCap !== null && rawScore > lowestCap ? `Final score: ${score} (capped from ${round(rawScore, 1)} to ${lowestCap})` : `Final score: ${score}`,
  );

  // 6. Exact impact on each issue.
  const scored = issues.map((i): AuditIssue => {
    if (i.outcome !== 'fail') return { ...i, explanation: `${i.explanation} Needs review: not scored.` };
    const cat = categoryScores[i.category];
    const inCategory = penaltyOf(i, cfg) * capFactor(i.ruleId);
    const overall = inCategory * cat.effectiveWeight;
    const capped = capFactor(i.ruleId) < 1 ? ` (this rule is capped at ${capOf(i.ruleId)} points)` : '';
    return { ...i, explanation: `${i.explanation} Score impact: ${signed(inCategory)} points in ${i.category}, about ${signed(overall)} overall${capped}.` };
  });

  return { score, scoreExplanation: lines, categoryScores, issues: scored };
}
