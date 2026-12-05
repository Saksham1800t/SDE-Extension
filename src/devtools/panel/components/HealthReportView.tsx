import { useState } from 'react';
import type { ScanState } from '../stores/scan-store';
import { ComponentReport } from './ComponentReport';
import { DiscoveryPanel } from './DiscoveryPanel';
import type { AuditIssue } from '../../../types/audit';
import { reviewStore } from '../stores/review-store';
import { buildPrompt } from '../utils/prompt-builder';
import { IssueList } from './IssueList';
import { ScoreHeader } from './ScoreHeader';

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded bg-neutral-100 px-3 py-1.5">
      <div className="text-lg font-semibold tabular-nums">{value.toLocaleString()}</div>
      <div className="text-xs text-neutral-600">{label}</div>
    </div>
  );
}

type Tab = 'health' | 'issues' | 'review' | 'components';

/** Renders whatever the analysis worker has so far; partial results are labelled, never hidden. */
export function HealthReportView({ scan }: { scan: ScanState }) {
  const [tab, setTab] = useState<Tab>('health');
  const { status, result, scannedElements, error, axe } = scan;

  if (status === 'error') {
    return <p role="alert" className="rounded border border-red-300 bg-red-50 p-3 text-red-800">{error}</p>;
  }
  if (status === 'idle') {
    return <p className="text-neutral-600">Press “Scan page” to audit this page.</p>;
  }

  const report = result?.report;
  const a11yRunning = axe.status === 'running' || (status === 'done' && axe.status === 'idle');
  // Viewport-first: the first result describes what is on screen while the rest of the page is still being scanned.
  const viewportOnly = status === 'scanning' && result?.coverage === 'viewport';
  const failing = report ? [...report.criticalIssues, ...report.issues] : [];
  // Opening the review screen is the only thing these do: the prompt is built, never copied or sent from here.
  const reviewPrompt = (issues: AuditIssue[]) => {
    if (report && result) reviewStore.open(buildPrompt({ report, elements: result.promptElements }, issues));
  };
  const reviewCluster = (clusterId: string) => reviewPrompt(failing.filter((i) => i.ruleId.startsWith('component/') && i.dedupeKey.split('::')[1] === clusterId));
  const tabs: Array<{ id: Tab; label: string; count?: number }> = [
    { id: 'health', label: 'Health' },
    { id: 'issues', label: 'Issues', count: failing.length },
    { id: 'review', label: 'Needs review', count: report?.needsReview.length ?? 0 },
    { id: 'components', label: 'Components', count: report?.clusters.length ?? 0 },
  ];

  return (
    <div className="space-y-3" data-testid="health-report" data-partial={status === 'scanning' ? 'true' : 'false'} data-coverage={result?.coverage ?? 'pending'} data-a11y={axe.status}>
      <p className="text-xs text-neutral-700" role="status" data-testid="scan-status">
        {viewportOnly
          ? `Viewport checked · ${scannedElements.toLocaleString()} elements so far. Scanning the rest of the page…`
          : status === 'scanning'
            ? `Scanning… ${scannedElements.toLocaleString()} elements so far`
            : `Scan complete · ${scannedElements.toLocaleString()} elements`}
      </p>
      {viewportOnly && (
        <p className="rounded border border-sky-300 bg-sky-50 p-2 text-xs text-sky-900" role="status" data-testid="coverage-note">
          Preliminary: this report covers what is on screen. Component groups, the palette and page-wide layout checks are re-evaluated when the full scan finishes, so some findings may change or disappear.
        </p>
      )}
      {a11yRunning && (
        <p className="text-xs text-neutral-700" role="status" data-testid="a11y-status">Accessibility checks running… the score is provisional until they finish.</p>
      )}
      {axe.status === 'unavailable' && (
        <p className="rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" role="status" data-testid="a11y-status">
          Accessibility checks (axe-core) did not complete{axe.error ? `: ${axe.error}` : ''}. The score covers layout and components only.
        </p>
      )}
      {axe.status === 'done' && <p className="sr-only" data-testid="a11y-status">Accessibility checks complete.</p>}

      {!report ? (
        <p className="text-neutral-600">Analysing…</p>
      ) : (
        <>
          <div role="tablist" aria-label="Report sections" className="flex gap-1 border-b border-neutral-200">
            {tabs.map((t) => (
              <button
                key={t.id}
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={tab === t.id}
                aria-controls={`panel-${t.id}`}
                type="button"
                onClick={() => setTab(t.id)}
                className={`-mb-px border-b-2 px-3 py-1.5 text-sm ${tab === t.id ? 'border-neutral-900 font-medium' : 'border-transparent text-neutral-600 hover:text-neutral-900'}`}
              >
                {t.label}
                {t.count !== undefined && <span className="ml-1 text-xs text-neutral-600" data-testid={`count-${t.id}`}>({t.count})</span>}
              </button>
            ))}
          </div>

          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="space-y-3">
            {tab === 'health' && result && (
              <>
                <ScoreHeader report={report} partial={result.partial} viewportOnly={viewportOnly} a11yStatus={axe.status === 'idle' && status === 'done' ? 'running' : axe.status} />
                <div className="flex flex-wrap gap-2" data-testid="coverage">
                  <Stat label="elements" value={result.stats.scannedElements} />
                  <Stat label="visible" value={result.stats.visibleElements} />
                  <Stat label="frames" value={result.stats.framesScanned} />
                  <Stat label="closed shadow roots" value={result.stats.closedShadowRootsScanned} />
                  <Stat label="excluded subtrees" value={result.stats.excludedSubtrees} />
                  <Stat label="checked by axe-core" value={report.coverage.a11yCoverage.axeElements} />
                </div>
                {report.coverage.a11yCoverage.nativeFallbackElements > 0 && (
                  <p className="text-xs text-neutral-700" data-testid="fallback-note">
                    {report.coverage.a11yCoverage.nativeFallbackElements} text element{report.coverage.a11yCoverage.nativeFallbackElements === 1 ? '' : 's'} inside closed shadow roots
                    {report.coverage.a11yCoverage.nativeFallbackElements === 1 ? ' was' : ' were'} checked for color contrast only. axe-core cannot enter closed roots, so ARIA, names and other rules are <strong>not covered</strong> there.
                  </p>
                )}
                <DiscoveryPanel discovered={report.discovered} />
              </>
            )}
            {tab === 'issues' && <IssueList mode="issues" issues={failing} onCopyPrompt={reviewPrompt} {...(a11yRunning ? { pendingNote: 'Accessibility checks are still running.' } : viewportOnly ? { pendingNote: 'Only what is on screen has been scanned so far.' } : {})} />}
            {tab === 'review' && <IssueList mode="review" issues={report.needsReview} />}
            {tab === 'components' && <ComponentReport clusters={report.clusters} onCopyCluster={reviewCluster} />}
          </div>
        </>
      )}
    </div>
  );
}
