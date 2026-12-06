// Exports the comparison with a baseline (PLAN §14, v0.5) as Markdown, JSON or one self-contained HTML file. Pure.
//
// It holds what the comparison itself holds: the two scores, the category changes, the findings that are new, resolved or changed
// (rule, severity, confidence, title, how many places) and the component groups that moved. A baseline keeps no selectors, element
// ids or evidence, so neither does this. Every string is passed through the redactor again, the baseline's name included.
import { diffIsEmpty, type RegressionDiff } from '../../../analyzers/baseline';
import type { AuditReport } from '../../../types/audit';
import type { Baseline, StoredIssue } from '../../../types/baseline';
import { clean, code, esc, htmlPage, md, type ExportFormat, type ExportOptions } from './report-export';

export type ComparisonVerdict = 'regression' | 'no-regression' | 'no-change';

interface ExportedFinding {
  ruleId: string;
  severity: string;
  confidence: string;
  title: string;
  occurrences: number;
}

export interface ComparisonDoc {
  format: 'sde-deslop-comparison';
  schemaVersion: number;
  exportedAt: string;
  page: { url: string | null; viewport: string };
  baseline: { name: string; savedAt: string; score: number };
  current: { score: number };
  verdict: ComparisonVerdict;
  /** Scoring was recalibrated since the baseline was saved: no score or category changes are given. */
  recalibrated: boolean;
  scoreChange: number | null;
  categories: Array<{ category: string; before: number; after: number; change: number }>;
  newFindings: ExportedFinding[];
  resolvedFindings: ExportedFinding[];
  changedFindings: Array<{ ruleId: string; title: string; severity: { from: string; to: string }; confidence: { from: string; to: string }; worse: boolean }>;
  components: Array<{ id: string; type: string; change: string; before: number | null; after: number | null }>;
}

const finding = (i: StoredIssue): ExportedFinding => ({ ruleId: i.ruleId, severity: i.severity, confidence: i.confidence, title: clean(i.title), occurrences: i.occurrences });

export function comparisonDoc(baseline: Baseline, report: AuditReport, diff: RegressionDiff, opts: ExportOptions): ComparisonDoc {
  return {
    format: 'sde-deslop-comparison',
    schemaVersion: report.schemaVersion,
    exportedAt: new Date(opts.now).toISOString(),
    page: { url: opts.includeUrl ? clean(report.url) : null, viewport: report.viewport.label },
    baseline: { name: clean(baseline.name), savedAt: new Date(baseline.createdAt).toISOString(), score: baseline.score },
    current: { score: report.score },
    verdict: diffIsEmpty(diff) ? 'no-change' : diff.regressed ? 'regression' : 'no-regression',
    recalibrated: diff.recalibrated,
    scoreChange: diff.scoreDelta,
    categories: diff.categoryDeltas.map((c) => ({ category: c.category, before: c.before, after: c.after, change: c.delta })),
    newFindings: diff.added.map(finding),
    resolvedFindings: diff.resolved.map(finding),
    changedFindings: diff.changed.map((c) => ({ ruleId: c.ruleId, title: clean(c.title), severity: c.severity, confidence: c.confidence, worse: c.worse })),
    components: diff.clusters.map((c) => ({ id: clean(c.clusterId), type: c.componentType, change: c.change, before: c.before, after: c.after })),
  };
}

const VERDICT_TEXT: Record<ComparisonVerdict, string> = {
  regression: 'Regression: something got worse since the baseline.',
  'no-regression': 'No regression: nothing got worse since the baseline.',
  'no-change': 'No changes since the baseline.',
};
const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);
const findingLine = (f: ExportedFinding): string => `${f.title} (${f.ruleId}, ${f.severity}, ${f.confidence}${f.occurrences > 1 ? `, ${f.occurrences} places` : ''})`;
const changedLine = (c: ComparisonDoc['changedFindings'][number]): string =>
  `${c.title} (${c.ruleId}): ${[c.severity.from !== c.severity.to ? `${c.severity.from} → ${c.severity.to}` : '', c.confidence.from !== c.confidence.to ? `${c.confidence.from} → ${c.confidence.to}` : ''].filter(Boolean).join(', ')}${c.worse ? ' (worse)' : ''}`;
const componentLine = (c: ComparisonDoc['components'][number]): string => `${c.type} group ${c.id}: ${c.change === 'new' ? 'new' : c.change === 'gone' ? 'gone' : `${c.change}, ${c.before} → ${c.after}`}`;

export const comparisonJson = (doc: ComparisonDoc): string => `${JSON.stringify(doc, null, 2)}\n`;

export function comparisonMarkdown(doc: ComparisonDoc): string {
  const out: string[] = ['# SDE-Deslop comparison', '', `**${VERDICT_TEXT[doc.verdict]}**`, ''];
  out.push(`- Baseline: ${md(doc.baseline.name)} (saved ${doc.baseline.savedAt}, score ${doc.baseline.score})`);
  out.push(doc.scoreChange === null ? `- Score now: ${doc.current.score}` : `- Score: ${doc.baseline.score} → **${doc.current.score}** (${signed(doc.scoreChange)})`);
  if (doc.page.url) out.push(`- Page: ${code(doc.page.url)}`);
  out.push(`- Screen: ${doc.page.viewport}`, `- Exported: ${doc.exportedAt}`, '');
  if (doc.recalibrated) out.push('Scoring was recalibrated since the baseline was saved, so scores are not compared. Findings still are.', '');
  const list = (title: string, items: string[]) => {
    if (items.length) out.push(`## ${title} (${items.length})`, '', ...items.map((t) => `- ${md(t)}`), '');
  };
  if (doc.categories.length) out.push('## Categories', '', '| Category | Before | After | Change |', '|---|---|---|---|', ...doc.categories.map((c) => `| ${md(c.category)} | ${c.before} | ${c.after} | ${signed(c.change)} |`), '');
  list('New findings', doc.newFindings.map(findingLine));
  list('Resolved', doc.resolvedFindings.map(findingLine));
  list('Changed', doc.changedFindings.map(changedLine));
  list('Component groups', doc.components.map(componentLine));
  return `${out.join('\n').trimEnd()}\n`;
}

export function comparisonHtml(doc: ComparisonDoc): string {
  const body: string[] = ['<h1>SDE-Deslop comparison</h1>', `<p><strong>${esc(VERDICT_TEXT[doc.verdict])}</strong></p>`];
  body.push(doc.scoreChange === null ? `<p class="score">${doc.current.score}<small>/100</small></p>` : `<p class="score">${doc.baseline.score} &rarr; ${doc.current.score}<small> (${signed(doc.scoreChange)})</small></p>`);
  const meta = [doc.page.url ? `<code>${esc(doc.page.url)}</code>` : '', `${esc(doc.page.viewport)}`, `baseline ${esc(doc.baseline.name)}, saved ${esc(doc.baseline.savedAt)}`, `exported ${esc(doc.exportedAt)}`].filter(Boolean);
  body.push(`<p class="meta">${meta.join(' &middot; ')}</p>`);
  if (doc.recalibrated) body.push('<p>Scoring was recalibrated since the baseline was saved, so scores are not compared. Findings still are.</p>');
  if (doc.categories.length) body.push('<h2>Categories</h2><table><tr><th>Category</th><th>Before</th><th>After</th><th>Change</th></tr>', ...doc.categories.map((c) => `<tr><td>${esc(c.category)}</td><td>${c.before}</td><td>${c.after}</td><td>${signed(c.change)}</td></tr>`), '</table>');
  const list = (title: string, items: string[]) => {
    if (items.length) body.push(`<h2>${title} (${items.length})</h2><ul>`, ...items.map((t) => `<li>${esc(t)}</li>`), '</ul>');
  };
  list('New findings', doc.newFindings.map(findingLine));
  list('Resolved', doc.resolvedFindings.map(findingLine));
  list('Changed', doc.changedFindings.map(changedLine));
  list('Component groups', doc.components.map(componentLine));
  return htmlPage('SDE-Deslop comparison', body.join('\n'));
}

export function renderComparison(baseline: Baseline, report: AuditReport, diff: RegressionDiff, format: ExportFormat, opts: ExportOptions): string {
  const doc = comparisonDoc(baseline, report, diff, opts);
  return format === 'json' ? comparisonJson(doc) : format === 'html' ? comparisonHtml(doc) : comparisonMarkdown(doc);
}

export function comparisonFileName(format: ExportFormat, now: number): string {
  const ext = format === 'markdown' ? 'md' : format;
  return `sde-deslop-comparison-${new Date(now).toISOString().slice(0, 10)}.${ext}`;
}
