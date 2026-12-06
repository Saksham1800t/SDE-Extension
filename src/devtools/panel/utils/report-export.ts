// Exports a finished report as Markdown, JSON or one self-contained HTML file (PLAN §14, v0.5). Pure: a report in, text out.
//
// What an export holds: the score, the category scores, every finding (rule, severity, confidence, title, explanation, evidence,
// the selectors the scan already redacted, the fix) and the component groups. It holds no element ids, computed styles, accessible
// names or page text. Every string is passed through the redactor again, so even a value that slipped through earlier is masked.
// Nothing here writes to the clipboard or sends anything: the panel offers the text as a file download.
import { redactText } from '../../../content/redactor';
import type { AuditIssue, AuditReport, ComponentCluster, RuleCategory } from '../../../types/audit';
import { RULE_CATEGORIES } from '../../../types/audit';

export type ExportFormat = 'markdown' | 'json' | 'html';

export const EXPORT_FORMATS: ReadonlyArray<{ id: ExportFormat; label: string; extension: string; mime: string }> = [
  { id: 'markdown', label: 'Markdown', extension: 'md', mime: 'text/markdown' },
  { id: 'json', label: 'JSON', extension: 'json', mime: 'application/json' },
  { id: 'html', label: 'HTML (one file)', extension: 'html', mime: 'text/html' },
];

export interface ExportOptions {
  /** Put the page address (query string and fragment already removed) in the export. */
  includeUrl: boolean;
  /** When the export was made, as epoch milliseconds. */
  now: number;
}

const MAX_SELECTORS = 25;
const MAX_OUTLIERS = 20;

interface ExportedIssue {
  ruleId: string;
  severity: string;
  confidence: string;
  category: RuleCategory;
  title: string;
  explanation: string;
  found: string;
  expected: string | null;
  fix: string;
  evidence: Record<string, string>;
  occurrences: number;
  selectors: string[];
  helpUrl: string | null;
}

interface ExportedCluster {
  id: string;
  type: ComponentCluster['componentType'];
  consistency: number;
  instances: number;
  spec: Record<string, string>;
  outliers: Array<{ selector: string; differences: Record<string, string> }>;
}

/** The one shape all three formats are made from. */
export interface ExportDoc {
  format: 'sde-deslop-report';
  schemaVersion: number;
  exportedAt: string;
  page: { url: string | null; viewport: string; width: number; height: number };
  score: number;
  scoreNotes: string[];
  categories: Array<{ category: RuleCategory; score: number | null }>;
  issues: ExportedIssue[];
  needsReview: ExportedIssue[];
  components: ExportedCluster[];
  coverage: { elements: number; frames: number; framesNotScanned: number; checkedByAxe: number };
}

export const clean = (s: string): string => redactText(s);

function issueOf(i: AuditIssue): ExportedIssue {
  return {
    ruleId: i.ruleId,
    severity: i.criticalDomain ? `critical (${i.criticalDomain})` : i.severity,
    confidence: i.confidence,
    category: i.category,
    title: clean(i.title),
    explanation: clean(i.explanation),
    found: clean(i.currentValue),
    expected: i.expectedValue === undefined ? null : clean(i.expectedValue),
    fix: clean(i.fix),
    evidence: Object.fromEntries(Object.entries(i.evidence).map(([k, v]) => [clean(k), clean(v)])),
    occurrences: i.occurrenceCount,
    selectors: i.selectors.slice(0, MAX_SELECTORS).map(clean),
    helpUrl: i.helpUrl && /^https:\/\/[^\s"'<>]+$/.test(i.helpUrl) ? i.helpUrl : null,
  };
}

function clusterOf(c: ComponentCluster): ExportedCluster {
  return {
    id: clean(c.clusterId),
    type: c.componentType,
    consistency: c.consistencyScore,
    instances: c.totalInstances,
    spec: Object.fromEntries(Object.entries(c.recommendedSpec).map(([k, v]) => [k, `${clean(v.value)} (${Math.round(v.share * 100)}% of the group)`])),
    outliers: c.outliers.slice(0, MAX_OUTLIERS).map((o) => ({
      selector: clean(o.selector),
      differences: Object.fromEntries(Object.entries(o.diffs).map(([k, d]) => [k, `${clean(d.actual)} instead of ${clean(d.expected)}`])),
    })),
  };
}

export function exportDoc(report: AuditReport, opts: ExportOptions): ExportDoc {
  return {
    format: 'sde-deslop-report',
    schemaVersion: report.schemaVersion,
    exportedAt: new Date(opts.now).toISOString(),
    page: { url: opts.includeUrl ? clean(report.url) : null, viewport: report.viewport.label, width: report.viewport.width, height: report.viewport.height },
    score: report.score,
    scoreNotes: report.scoreExplanation.map(clean),
    categories: RULE_CATEGORIES.map((category) => ({ category, score: report.categoryScores[category]?.score ?? null })),
    issues: [...report.criticalIssues, ...report.issues].map(issueOf),
    needsReview: report.needsReview.map(issueOf),
    components: report.clusters.map(clusterOf),
    coverage: {
      elements: report.coverage.scannedElements,
      frames: report.coverage.framesScanned,
      framesNotScanned: report.coverage.framesSkipped.length,
      checkedByAxe: report.coverage.a11yCoverage.axeElements,
    },
  };
}

// ---------- JSON ----------

export const toJson = (doc: ExportDoc): string => `${JSON.stringify(doc, null, 2)}\n`;

// ---------- Markdown ----------

/** Plain text that cannot start markup: the characters Markdown and its inline HTML treat as special are escaped. */
export const md = (s: string): string => s.replace(/\r?\n/g, ' ').replace(/[\\`*_[\]<>|]/g, (c) => `\\${c}`);
export const code = (s: string): string => `\`${s.replace(/`/g, "'").replace(/\r?\n/g, ' ')}\``;

function issueMd(i: ExportedIssue, n: number): string[] {
  const lines = [`### ${n}. ${md(i.title)}`, '', `- Rule: ${code(i.ruleId)} (${md(i.severity)}, ${i.confidence})`, `- Found: ${md(i.found || 'n/a')}${i.expected ? `   Expected: ${md(i.expected)}` : ''}`];
  lines.push(`- ${md(i.explanation)}`);
  const ev = Object.entries(i.evidence).filter(([k]) => k !== 'rule');
  if (ev.length) lines.push(`- Evidence: ${ev.map(([k, v]) => `${md(k)}=${md(v)}`).join('; ')}`);
  if (i.selectors.length) {
    lines.push(`- Affected (${i.occurrences}): ${i.selectors.map(code).join(', ')}${i.occurrences > i.selectors.length ? `, and ${i.occurrences - i.selectors.length} more` : ''}`);
  }
  lines.push(`- Fix: ${md(i.fix)}`);
  if (i.helpUrl) lines.push(`- More: <${i.helpUrl}>`);
  lines.push('');
  return lines;
}

export function toMarkdown(doc: ExportDoc): string {
  const out: string[] = ['# SDE-Deslop report', ''];
  out.push(`- Score: **${doc.score}/100**`);
  if (doc.page.url) out.push(`- Page: ${code(doc.page.url)}`);
  out.push(`- Screen: ${doc.page.viewport}, ${doc.page.width}×${doc.page.height}`, `- Exported: ${doc.exportedAt}`);
  out.push(`- Scanned: ${doc.coverage.elements} elements in ${doc.coverage.frames} frame${doc.coverage.frames === 1 ? '' : 's'}${doc.coverage.framesNotScanned ? `; ${doc.coverage.framesNotScanned} frame${doc.coverage.framesNotScanned === 1 ? '' : 's'} from other sites not scanned` : ''}`, '');
  out.push('## Categories', '', '| Category | Score |', '|---|---|');
  for (const c of doc.categories) out.push(`| ${c.category} | ${c.score ?? 'not applicable'} |`);
  out.push('');
  if (doc.scoreNotes.length) out.push('## How the score was reached', '', ...doc.scoreNotes.map((n) => `- ${md(n)}`), '');
  out.push(`## Findings (${doc.issues.length})`, '');
  if (doc.issues.length === 0) out.push('No failing findings.', '');
  doc.issues.forEach((i, n) => out.push(...issueMd(i, n + 1)));
  if (doc.needsReview.length) {
    out.push(`## Needs a human check (${doc.needsReview.length})`, '', 'These were not scored: they cannot be decided from the page alone.', '');
    doc.needsReview.forEach((i, n) => out.push(...issueMd(i, n + 1)));
  }
  if (doc.components.length) {
    out.push(`## Component groups (${doc.components.length})`, '');
    for (const c of doc.components) {
      out.push(`### ${md(c.type)} group ${code(c.id)}`, '', `- Consistency: ${c.consistency}/100 across ${c.instances} instances`);
      const spec = Object.entries(c.spec);
      if (spec.length) out.push(`- Most common values: ${spec.map(([k, v]) => `${md(k)}: ${md(v)}`).join('; ')}`);
      for (const o of c.outliers) out.push(`- Outlier ${code(o.selector)}: ${Object.entries(o.differences).map(([k, v]) => `${md(k)} ${md(v)}`).join('; ')}`);
      out.push('');
    }
  }
  return `${out.join('\n').trimEnd()}\n`;
}

// ---------- HTML ----------

export const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export const STYLE = `
  :root { color-scheme: light dark; }
  body { font: 15px/1.5 system-ui, sans-serif; max-width: 860px; margin: 0 auto; padding: 24px; }
  h1 { margin: 0 0 8px; } h2 { margin-top: 32px; border-bottom: 1px solid #8884; padding-bottom: 4px; }
  .meta { color: #666; margin: 0 0 16px; } .score { font-size: 40px; font-weight: 700; }
  table { border-collapse: collapse; } td, th { border: 1px solid #8886; padding: 4px 10px; text-align: left; }
  article { border: 1px solid #8886; border-radius: 8px; padding: 12px 16px; margin: 12px 0; }
  article h3 { margin: 0 0 6px; font-size: 16px; } dl { margin: 0; } dt { font-weight: 600; margin-top: 6px; }
  dd { margin: 0; } code { font: 13px ui-monospace, monospace; background: #8882; padding: 1px 4px; border-radius: 3px; overflow-wrap: anywhere; }
  .tag { font-size: 12px; border: 1px solid #8886; border-radius: 999px; padding: 0 8px; margin-left: 6px; }
`;

function issueHtml(i: ExportedIssue): string {
  const rows: string[] = [`<dt>Found</dt><dd>${esc(i.found || 'n/a')}${i.expected ? ` &rarr; expected ${esc(i.expected)}` : ''}</dd>`, `<dt>Why</dt><dd>${esc(i.explanation)}</dd>`];
  const ev = Object.entries(i.evidence).filter(([k]) => k !== 'rule');
  if (ev.length) rows.push(`<dt>Evidence</dt><dd>${ev.map(([k, v]) => `${esc(k)}=${esc(v)}`).join('; ')}</dd>`);
  if (i.selectors.length) {
    rows.push(`<dt>Affected (${i.occurrences})</dt><dd>${i.selectors.map((s) => `<code>${esc(s)}</code>`).join(' ')}${i.occurrences > i.selectors.length ? ` and ${i.occurrences - i.selectors.length} more` : ''}</dd>`);
  }
  rows.push(`<dt>Fix</dt><dd>${esc(i.fix)}</dd>`);
  if (i.helpUrl) rows.push(`<dt>More</dt><dd><a href="${esc(i.helpUrl)}" rel="noopener noreferrer">${esc(i.helpUrl)}</a></dd>`);
  return `<article><h3>${esc(i.title)}<span class="tag">${esc(i.severity)}</span><span class="tag">${esc(i.confidence)}</span></h3><p><code>${esc(i.ruleId)}</code></p><dl>${rows.join('')}</dl></article>`;
}

/** The page around the body: inline style only, and a policy that forbids loading anything. */
export function htmlPage(title: string, body: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>${STYLE}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

/** One file: inline style, no script, no images or fonts to load. The policy in the page forbids everything but its own style. */
export function toHtml(doc: ExportDoc): string {
  const body: string[] = [`<h1>SDE-Deslop report</h1>`, `<p class="score">${doc.score}<small>/100</small></p>`];
  const meta = [doc.page.url ? `<code>${esc(doc.page.url)}</code>` : '', `${esc(doc.page.viewport)}, ${doc.page.width}&times;${doc.page.height}`, `exported ${esc(doc.exportedAt)}`].filter(Boolean);
  body.push(`<p class="meta">${meta.join(' &middot; ')}</p>`);
  body.push(`<p class="meta">Scanned ${doc.coverage.elements} elements in ${doc.coverage.frames} frame${doc.coverage.frames === 1 ? '' : 's'}${doc.coverage.framesNotScanned ? `; ${doc.coverage.framesNotScanned} from other sites not scanned` : ''}.</p>`);
  body.push('<h2>Categories</h2><table><tr><th>Category</th><th>Score</th></tr>', ...doc.categories.map((c) => `<tr><td>${esc(c.category)}</td><td>${c.score ?? 'not applicable'}</td></tr>`), '</table>');
  if (doc.scoreNotes.length) body.push('<h2>How the score was reached</h2><ul>', ...doc.scoreNotes.map((n) => `<li>${esc(n)}</li>`), '</ul>');
  body.push(`<h2>Findings (${doc.issues.length})</h2>`, doc.issues.length ? doc.issues.map(issueHtml).join('') : '<p>No failing findings.</p>');
  if (doc.needsReview.length) body.push(`<h2>Needs a human check (${doc.needsReview.length})</h2><p>These were not scored: they cannot be decided from the page alone.</p>`, doc.needsReview.map(issueHtml).join(''));
  if (doc.components.length) {
    body.push(`<h2>Component groups (${doc.components.length})</h2>`);
    for (const c of doc.components) {
      const spec = Object.entries(c.spec).map(([k, v]) => `${esc(k)}: ${esc(v)}`).join('; ');
      const outliers = c.outliers.map((o) => `<li><code>${esc(o.selector)}</code>: ${Object.entries(o.differences).map(([k, v]) => `${esc(k)} ${esc(v)}`).join('; ')}</li>`).join('');
      body.push(`<article><h3>${esc(c.type)} group <code>${esc(c.id)}</code></h3><p>Consistency ${c.consistency}/100 across ${c.instances} instances.${spec ? ` Most common values: ${spec}.` : ''}</p>${outliers ? `<ul>${outliers}</ul>` : ''}</article>`);
    }
  }
  return htmlPage('SDE-Deslop report', body.join('\n'));
}

export function renderExport(report: AuditReport, format: ExportFormat, opts: ExportOptions): string {
  const doc = exportDoc(report, opts);
  return format === 'json' ? toJson(doc) : format === 'html' ? toHtml(doc) : toMarkdown(doc);
}

export function exportFileName(format: ExportFormat, now: number): string {
  const ext = EXPORT_FORMATS.find((f) => f.id === format)?.extension ?? 'txt';
  return `sde-deslop-report-${new Date(now).toISOString().slice(0, 10)}.${ext}`;
}
