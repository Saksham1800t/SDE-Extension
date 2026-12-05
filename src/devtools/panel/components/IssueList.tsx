import { useSyncExternalStore } from 'react';
import type { AuditIssue, Severity } from '../../../types/audit';
import { itemsForIssue, overlayStore } from '../stores/overlay-store';

const SEVERITY_ORDER: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
const SEVERITY_STYLE: Record<Severity, string> = {
  critical: 'bg-red-100 text-red-800',
  warning: 'bg-amber-100 text-amber-900',
  info: 'bg-neutral-100 text-neutral-800',
};

function byImportance(a: AuditIssue, b: AuditIssue): number {
  return SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.occurrenceCount - a.occurrenceCount || a.dedupeKey.localeCompare(b.dedupeKey);
}

function IssueItem({ issue, onCopyPrompt }: { issue: AuditIssue; onCopyPrompt?: (issues: AuditIssue[]) => void }) {
  const { activeKey } = useSyncExternalStore(overlayStore.subscribe, overlayStore.getState);
  const active = activeKey === issue.dedupeKey;
  const canHighlight = issue.elementIds.length > 0;
  return (
    <li className="rounded border border-neutral-200 p-3" data-testid="issue" data-rule-id={issue.ruleId} data-severity={issue.severity} data-outcome={issue.outcome} data-confidence={issue.confidence} data-source={issue.source} data-title={issue.title} data-occurrences={issue.occurrenceCount} data-selectors={issue.selectors.slice(0, 5).join(' | ')}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded px-1.5 py-0.5 text-xs font-medium ${SEVERITY_STYLE[issue.severity]}`}>
          {issue.criticalDomain ? `critical · ${issue.criticalDomain}` : issue.severity}
        </span>
        <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs text-neutral-700">{issue.confidence}</span>
        {issue.source === 'axe' && <span className="rounded bg-blue-50 px-1.5 py-0.5 text-xs text-blue-800">axe-core</span>}
        <h4 className="font-medium">{issue.title}</h4>
        {issue.occurrenceCount > 1 && <span className="text-xs text-neutral-600">× {issue.occurrenceCount}</span>}
        <button
          type="button"
          aria-pressed={active}
          disabled={!canHighlight}
          title={canHighlight ? 'Outline the affected elements on the page' : 'This finding is about the whole page'}
          onClick={() => overlayStore.toggle(issue.dedupeKey, itemsForIssue(issue))}
          className={`ml-auto rounded border px-2 py-0.5 text-xs disabled:opacity-40 ${active ? 'border-neutral-900 bg-neutral-900 text-white' : 'border-neutral-300 hover:bg-neutral-100'}`}
        >
          {active ? 'Hide on page' : 'Show on page'}
        </button>
        {onCopyPrompt && (
          <button
            type="button"
            onClick={() => onCopyPrompt([issue])}
            title="Build a prompt for your AI tool. You review it before anything is copied."
            className="rounded border border-neutral-300 px-2 py-0.5 text-xs hover:bg-neutral-100"
          >
            Copy prompt…
          </button>
        )}
      </div>
      <p className="mt-1 text-xs text-neutral-700">{issue.explanation}</p>
      <dl className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-neutral-700" data-testid="evidence">
        {Object.entries(issue.evidence).filter(([k]) => k !== 'rule').slice(0, 8).map(([k, v]) => (
          <div key={k} className="flex gap-1"><dt className="text-neutral-500">{k}</dt><dd className="font-mono">{v}</dd></div>
        ))}
      </dl>
      <p className="mt-1 text-xs"><span className="font-medium">Fix:</span> {issue.fix}</p>
      {issue.selectors.length > 0 && (
        <p className="mt-1 break-all font-mono text-xs text-neutral-600">
          {issue.selectors.slice(0, 3).join('  ·  ')}
          {issue.occurrenceCount > 3 && `  · +${issue.occurrenceCount - 3} more`}
        </p>
      )}
      {issue.helpUrl && (
        <a className="mt-1 inline-block text-xs text-blue-700 underline" href={issue.helpUrl} target="_blank" rel="noreferrer noopener">Learn more</a>
      )}
    </li>
  );
}

interface Props {
  issues: AuditIssue[];
  /** 'review' lists findings that could not be decided automatically; they are never scored. */
  mode: 'issues' | 'review';
  /** Shown instead of "nothing found" while some checks are still running. */
  pendingNote?: string;
  /** Opens the review screen for a prompt about these issues. Nothing is copied by calling it. */
  onCopyPrompt?: (issues: AuditIssue[]) => void;
}

export function IssueList({ issues, mode, pendingNote, onCopyPrompt }: Props) {
  const sorted = [...issues].sort(byImportance);
  const isReview = mode === 'review';
  return (
    <section data-testid={isReview ? 'needs-review' : 'issues'} aria-label={isReview ? 'Needs review' : 'Issues'}>
      {!isReview && onCopyPrompt && sorted.length > 0 && (
        <div className="mb-2 flex items-center gap-2">
          <button type="button" onClick={() => onCopyPrompt(sorted)} className="rounded border border-neutral-300 px-2 py-1 text-xs hover:bg-neutral-100" data-testid="copy-all">
            Copy prompt for all {sorted.length} issue{sorted.length === 1 ? '' : 's'}…
          </button>
          <span className="text-xs text-neutral-600">You will review the text before anything is copied.</span>
        </div>
      )}
      {isReview && <p className="mb-2 text-xs text-neutral-600">Checks that could not be decided automatically. They are listed for a human to look at and never change the score.</p>}
      {sorted.length === 0 ? (
        <p className="text-neutral-600" data-testid={isReview ? 'no-review' : 'no-issues'}>
          {isReview ? 'Nothing needs review.' : 'No issues found.'} {pendingNote}
        </p>
      ) : (
        <ul className="space-y-2">{sorted.map((i) => <IssueItem key={i.dedupeKey} issue={i} {...(!isReview && onCopyPrompt ? { onCopyPrompt } : {})} />)}</ul>
      )}
    </section>
  );
}
