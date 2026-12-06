// Precision and recall for the eval corpus (PLAN §13.3). Pure: findings and labels in, numbers out.
//
// Every failing finding must be classified TP or FP by a label; findings nobody has judged are "unlabeled" and fail the
// gate, so the corpus cannot silently drift. Seeded defects are the known-true findings, and they also drive recall.
// needs-review findings are never scored, so they are not part of precision (they are counted and listed separately).

export type Tier = 'definite' | 'likely' | 'heuristic';
export type Verdict = 'TP' | 'FP';

/** PLAN §3 targets. */
export const PRECISION_TARGETS: Record<Tier, number> = { definite: 0.98, likely: 0.85, heuristic: 0.6 };
export const RECALL_TARGET = 0.9;

export interface Finding {
  ruleId: string;
  confidence: Tier;
  severity: string;
  title: string;
  selectors: string[];
  occurrences: number;
}

/** `ruleId` may end in `*` (a prefix). `contains` is matched against the finding's selectors; omit it to match any. */
export interface Matcher {
  ruleId: string;
  contains?: string;
  note?: string;
}
export type SeededDefect = Matcher;
export interface VerdictLabel extends Matcher {
  verdict: Verdict;
}

export interface SiteLabels {
  id: string;
  /** 'synthetic' = authored with a known ground truth. 'real' = a saved snapshot of a real site judged by reviewers. */
  kind: 'synthetic' | 'real';
  stack: string;
  viewport: { width: number; height: number };
  /** The team's design tokens (CSS variables, a Tailwind theme or W3C JSON), imported through the settings before the findings are read. Pages without it are scanned with no tokens. */
  tokens?: string;
  /** Defects deliberately placed on the page. Every one must be found (recall); a finding that matches is a TP. */
  seeded: SeededDefect[];
  /** Judgements for everything else the tool reports. */
  verdicts: VerdictLabel[];
}

export function matches(m: Matcher, f: Pick<Finding, 'ruleId' | 'selectors'>): boolean {
  const ruleOk = m.ruleId.endsWith('*') ? f.ruleId.startsWith(m.ruleId.slice(0, -1)) : f.ruleId === m.ruleId;
  if (!ruleOk) return false;
  return m.contains === undefined || f.selectors.some((s) => s.includes(m.contains!));
}

export interface Classified {
  finding: Finding;
  verdict: Verdict | 'unlabeled';
  via: 'seeded' | 'label' | null;
  note?: string;
}

export function classify(findings: readonly Finding[], labels: Pick<SiteLabels, 'seeded' | 'verdicts'>): Classified[] {
  return findings.map((finding): Classified => {
    const seeded = labels.seeded.find((s) => matches(s, finding));
    if (seeded) return { finding, verdict: 'TP', via: 'seeded', ...(seeded.note ? { note: seeded.note } : {}) };
    const label = labels.verdicts.find((v) => matches(v, finding));
    if (label) return { finding, verdict: label.verdict, via: 'label', ...(label.note ? { note: label.note } : {}) };
    return { finding, verdict: 'unlabeled', via: null };
  });
}

export interface Recall {
  found: number;
  total: number;
  missed: SeededDefect[];
}

export function recall(seeded: readonly SeededDefect[], findings: readonly Finding[]): Recall {
  const missed = seeded.filter((s) => !findings.some((f) => matches(s, f)));
  return { found: seeded.length - missed.length, total: seeded.length, missed: [...missed] };
}

export interface Counts {
  tp: number;
  fp: number;
  unlabeled: number;
  /** TP / (TP + FP); null when nothing was judged. */
  precision: number | null;
}

const counts = (items: readonly Classified[]): Counts => {
  const tp = items.filter((i) => i.verdict === 'TP').length;
  const fp = items.filter((i) => i.verdict === 'FP').length;
  return { tp, fp, unlabeled: items.filter((i) => i.verdict === 'unlabeled').length, precision: tp + fp === 0 ? null : tp / (tp + fp) };
};

export interface SiteResult {
  id: string;
  kind: SiteLabels['kind'];
  stack: string;
  score: number;
  classified: Classified[];
  recall: Recall;
  needsReview: number;
}

export interface Summary {
  sites: number;
  findings: number;
  byTier: Record<Tier, Counts & { target: number; met: boolean | null }>;
  byRule: Array<{ ruleId: string; tier: Tier; counts: Counts; belowTarget: boolean }>;
  recall: { found: number; total: number; rate: number | null; met: boolean | null };
  unlabeled: number;
  /** Rules whose measured precision is under their tier's target: PLAN §3 says to mute them by default. */
  experimental: string[];
}

const TIERS: Tier[] = ['definite', 'likely', 'heuristic'];

export function summarize(results: readonly SiteResult[]): Summary {
  const all = results.flatMap((r) => r.classified);
  const byTier = Object.fromEntries(
    TIERS.map((tier) => {
      const c = counts(all.filter((i) => i.finding.confidence === tier));
      return [tier, { ...c, target: PRECISION_TARGETS[tier], met: c.precision === null ? null : c.precision >= PRECISION_TARGETS[tier] }];
    }),
  ) as Summary['byTier'];

  const rules = new Map<string, Classified[]>();
  for (const i of all) rules.set(`${i.finding.ruleId}|${i.finding.confidence}`, [...(rules.get(`${i.finding.ruleId}|${i.finding.confidence}`) ?? []), i]);
  const byRule = [...rules.entries()]
    .map(([key, items]) => {
      const [ruleId, tier] = key.split('|') as [string, Tier];
      const c = counts(items);
      return { ruleId, tier, counts: c, belowTarget: c.precision !== null && c.precision < PRECISION_TARGETS[tier] };
    })
    .sort((a, b) => a.ruleId.localeCompare(b.ruleId));

  const found = results.reduce((n, r) => n + r.recall.found, 0);
  const total = results.reduce((n, r) => n + r.recall.total, 0);
  return {
    sites: results.length,
    findings: all.length,
    byTier,
    byRule,
    recall: { found, total, rate: total === 0 ? null : found / total, met: total === 0 ? null : found / total >= RECALL_TARGET },
    unlabeled: all.filter((i) => i.verdict === 'unlabeled').length,
    experimental: byRule.filter((r) => r.belowTarget).map((r) => r.ruleId),
  };
}

export interface Gate {
  pass: boolean;
  failures: string[];
}

/** The release gate: every tier at its target, recall at its target, nothing left unlabeled. */
export function gate(summary: Summary, opts: { allowUnlabeled?: boolean } = {}): Gate {
  const failures: string[] = [];
  for (const tier of TIERS) {
    const t = summary.byTier[tier];
    if (t.met === false) failures.push(`${tier} precision ${pct(t.precision!)} is below the ${pct(t.target)} target (${t.tp} TP, ${t.fp} FP)`);
  }
  if (summary.recall.met === false) failures.push(`recall ${pct(summary.recall.rate!)} is below the ${pct(RECALL_TARGET)} target (${summary.recall.found}/${summary.recall.total} seeded defects found)`);
  if (summary.unlabeled > 0 && !opts.allowUnlabeled) failures.push(`${summary.unlabeled} finding(s) have no label: judge each one as TP or FP`);
  return { pass: failures.length === 0, failures };
}

export const pct = (x: number): string => `${(x * 100).toFixed(1)}%`;

export function renderMarkdown(summary: Summary, results: readonly SiteResult[], g: Gate): string {
  const lines: string[] = [];
  const synthetic = results.every((r) => r.kind === 'synthetic');
  lines.push('# Eval report', '');
  if (synthetic) {
    lines.push(
      '> **This corpus is synthetic.** Every page was authored with a known ground truth, and the labels were written by one reviewer.',
      '> It exercises the rules and catches regressions. It does **not** satisfy PLAN §13.3, which asks for real sites judged by two reviewers,',
      '> so the precision numbers below say nothing about how often the tool is right on real-world pages.',
      '',
    );
  }
  lines.push(`Sites: ${summary.sites} · findings: ${summary.findings} · gate: **${g.pass ? 'PASS' : 'FAIL'}**`, '');
  for (const f of g.failures) lines.push(`- FAIL: ${f}`);
  if (g.failures.length) lines.push('');

  lines.push('## Precision by confidence tier', '', '| Tier | TP | FP | Unlabeled | Precision | Target | Met |', '|---|---|---|---|---|---|---|');
  for (const tier of TIERS) {
    const t = summary.byTier[tier];
    lines.push(`| ${tier} | ${t.tp} | ${t.fp} | ${t.unlabeled} | ${t.precision === null ? 'n/a' : pct(t.precision)} | ${pct(t.target)} | ${t.met === null ? 'n/a' : t.met ? 'yes' : '**no**'} |`);
  }
  lines.push('', `## Recall on seeded defects: ${summary.recall.found}/${summary.recall.total}${summary.recall.rate === null ? '' : ` (${pct(summary.recall.rate)}, target ${pct(RECALL_TARGET)})`}`, '');

  lines.push('## Precision by rule', '', '| Rule | Tier | TP | FP | Unlabeled | Precision |', '|---|---|---|---|---|---|');
  for (const r of summary.byRule) {
    lines.push(`| ${r.ruleId} | ${r.tier} | ${r.counts.tp} | ${r.counts.fp} | ${r.counts.unlabeled} | ${r.counts.precision === null ? 'n/a' : pct(r.counts.precision)}${r.belowTarget ? ' (below target: experimental)' : ''} |`);
  }

  lines.push('', '## Sites', '', '| Site | Stack | Score | Findings | TP | FP | Unlabeled | Seeded found | Needs review |', '|---|---|---|---|---|---|---|---|---|');
  for (const r of results) {
    const c = counts(r.classified);
    lines.push(`| ${r.id} | ${r.stack} | ${r.score} | ${r.classified.length} | ${c.tp} | ${c.fp} | ${c.unlabeled} | ${r.recall.found}/${r.recall.total} | ${r.needsReview} |`);
  }

  const bad = results.flatMap((r) => [
    ...r.classified.filter((c) => c.verdict === 'FP' || c.verdict === 'unlabeled').map((c) => `- ${r.id}: **${c.verdict}** ${c.finding.ruleId} (${c.finding.confidence}) "${c.finding.title}" ${c.finding.selectors[0] ?? ''}${c.note ? ` — ${c.note}` : ''}`),
    ...r.recall.missed.map((m) => `- ${r.id}: **missed** seeded defect ${m.ruleId}${m.contains ? ` @ ${m.contains}` : ''}${m.note ? ` — ${m.note}` : ''}`),
  ]);
  if (bad.length) lines.push('', '## False positives, unlabeled findings and misses', '', ...bad);
  return lines.join('\n') + '\n';
}
