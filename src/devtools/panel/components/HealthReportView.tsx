import { useRef, useState, type KeyboardEvent } from 'react';
import type { ScanState } from '../stores/scan-store';
import { ComponentReport } from './ComponentReport';
import { DiscoveryPanel } from './DiscoveryPanel';
import type { AuditIssue } from '../../../types/audit';
import { reviewStore } from '../stores/review-store';
import { buildPrompt } from '../utils/prompt-builder';
import { BaselinePanel } from './BaselinePanel';
import { ExportSection } from './ExportSection';
import { IssueList } from './IssueList';
import { ScoreHeader } from './ScoreHeader';
import { SkippedFrames } from './SkippedFrames';
import type { StateTarget } from '../../../types/states';
import { ViewsPanel } from './ViewsPanel';
import { AlertIcon, CheckCircleIcon, ClockIcon, InfoIcon, SectionTitle, StateCard, XCircleIcon } from './ui';

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="flex flex-col gap-0.5 rounded-lg border border-line bg-surface p-2.5 transition hover:-translate-y-0.5 hover:border-accent-line hover:shadow-[0_8px_20px_-8px_var(--accent-glow)]">
      <span className="text-lg font-bold tabular-nums">{value.toLocaleString()}</span>
      <span className="text-xs text-fg-2">{label}</span>
    </div>
  );
}

type Tab = 'health' | 'issues' | 'review' | 'components' | 'views' | 'baseline';

function Banner({ tone, icon, children, testId }: { tone: 'accent' | 'warn' | 'ok'; icon: React.ReactNode; children: React.ReactNode; testId?: string }) {
  const cls = tone === 'warn' ? 'border-warn-line bg-warn-bg text-warn' : tone === 'ok' ? 'border-ok-line bg-ok-bg text-ok' : 'border-accent-line bg-accent-soft text-accent-soft-fg';
  return (
    <p className={`flex items-start gap-2 rounded-lg border px-3 py-2.5 text-sm ${cls}`} role="status" {...(testId ? { 'data-testid': testId } : {})}>
      <span className="mt-px shrink-0">{icon}</span>
      <span>{children}</span>
    </p>
  );
}

/** Renders whatever the analysis worker has so far; partial results are labelled, never hidden. */
export function HealthReportView({ scan, onIncludeFrame, onRunViews, liveUpdates = false }: { liveUpdates?: boolean; scan: ScanState; onIncludeFrame?: (origin: string) => Promise<boolean>; onRunViews?: { sizes: () => void; schemes: () => void; states: (targets: StateTarget[]) => void; keyboard: () => void; motion: () => void; forcedColors: () => void; listeners: () => void } }) {
  const [tab, setTab] = useState<Tab>('health');
  const tabRefs = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const { status, result, scannedElements, error, axe } = scan;

  if (status === 'error') {
    return (
      <div className="flex flex-1 flex-col p-4">
        <div role="alert">
          <StateCard icon={<XCircleIcon size={20} />} tone="err" title="Scan interrupted">
            <p className="max-w-[340px] text-sm text-fg-2">{error}</p>
          </StateCard>
        </div>
      </div>
    );
  }
  if (status === 'idle') {
    return (
      <div className="flex flex-1 flex-col p-4">
        <StateCard icon={<InfoIcon size={20} />} title="Ready to scan">
          <p className="max-w-[340px] text-sm text-fg-2">Press “Scan page” to audit this page.</p>
        </StateCard>
      </div>
    );
  }

  const report = result?.report;
  const a11yRunning = axe.status === 'running' || (status === 'done' && axe.status === 'idle');
  // Viewport-first: the first result describes what is on screen while the rest of the page is still being scanned.
  const viewportOnly = status === 'scanning' && result?.coverage === 'viewport';
  const complete = status === 'done' && axe.status === 'done' && !result?.partial;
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
    ...(onRunViews ? [{ id: 'views' as const, label: 'Views' }] : []),
    { id: 'baseline', label: 'Baseline' },
  ];
  const onTabKey = (e: KeyboardEvent, i: number) => {
    const next = e.key === 'ArrowRight' ? (i + 1) % tabs.length : e.key === 'ArrowLeft' ? (i - 1 + tabs.length) % tabs.length : null;
    if (next === null) return;
    e.preventDefault();
    const id = tabs[next]!.id;
    setTab(id);
    tabRefs.current[id]?.focus();
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="health-report" data-partial={status === 'scanning' ? 'true' : 'false'} data-coverage={result?.coverage ?? 'pending'} data-a11y={axe.status}>
      <p className="border-b border-line px-4 py-1.5 text-xs font-medium" role="status" aria-live="polite" data-testid="scan-status">
        {viewportOnly
          ? `Viewport checked · ${scannedElements.toLocaleString()} elements so far. Scanning the rest of the page…`
          : status === 'scanning'
            ? `Scanning… ${scannedElements.toLocaleString()} elements so far`
            : `Scan complete · ${scannedElements.toLocaleString()} elements`}
        {complete && liveUpdates && !scan.live.paused && (
          <span className="text-fg-3" data-testid="live-status" data-updates={scan.live.updates}>
            {scan.live.updates === 0 ? ' · following changes' : ` · updated ${scan.live.updates === 1 ? 'once' : `${scan.live.updates} times`} since the scan`}
          </span>
        )}
      </p>

      {report && (
        <div role="tablist" aria-label="Report sections" className="thin-scroll z-10 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-line bg-glass px-3 backdrop-blur">
          {tabs.map((t, i) => {
            const selected = tab === t.id;
            return (
              <button
                key={t.id}
                ref={(el) => void (tabRefs.current[t.id] = el)}
                role="tab"
                id={`tab-${t.id}`}
                aria-selected={selected}
                aria-controls={`panel-${t.id}`}
                tabIndex={selected ? 0 : -1}
                type="button"
                onClick={() => setTab(t.id)}
                onKeyDown={(e) => onTabKey(e, i)}
                className={`-mb-px inline-flex h-9 items-center gap-1.5 whitespace-nowrap border-b-2 px-2.5 text-sm font-semibold transition-colors ${selected ? 'border-accent text-accent' : 'border-transparent text-fg-2 hover:text-fg'}`}
              >
                {t.label}
                {t.count !== undefined && (
                  <span className={`rounded-full border px-1.5 text-xs font-semibold ${selected ? 'border-accent-line bg-accent-soft text-accent-soft-fg' : 'border-line bg-surface text-fg-2'}`} data-testid={`count-${t.id}`}>{t.count}</span>
                )}
              </button>
            );
          })}
        </div>
      )}

      <div className="thin-scroll flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4">
        {viewportOnly && (
          <Banner tone="accent" icon={<ClockIcon size={16} />} testId="coverage-note">
            Preliminary: this report covers what is on screen. Component groups, the palette and page-wide layout checks are re-evaluated when the full scan finishes, so some findings may change or disappear.
          </Banner>
        )}
        {scan.live.paused && (
          <Banner tone="warn" icon={<AlertIcon size={16} />} testId="live-paused">
            The page is busy, so live updates are paused: it changes faster than it can be read again. Press “Rescan” to read it as it is now.
          </Banner>
        )}
        {scan.live.a11yStale && (
          <Banner tone="accent" icon={<InfoIcon size={16} />} testId="live-a11y-stale">
            This page is too large to check accessibility again after each change, so those results are from the last full scan. Press “Rescan” to update them.
          </Banner>
        )}
        {a11yRunning && (
          <Banner tone="accent" icon={<ClockIcon size={16} />} testId="a11y-status">Accessibility checks running… the score is provisional until they finish.</Banner>
        )}
        {axe.status === 'unavailable' && (
          <Banner tone="warn" icon={<AlertIcon size={16} />} testId="a11y-status">
            Accessibility checks (axe-core) did not complete{axe.error ? `: ${axe.error}` : ''}. The score covers layout and components only.
          </Banner>
        )}
        {axe.status === 'done' && <p className="sr-only" data-testid="a11y-status">Accessibility checks complete.</p>}
        {axe.status === 'done' && status === 'done' && report && failing.length === 0 && (
          <Banner tone="ok" icon={<CheckCircleIcon size={16} />}>Clean pass. All active accessibility, layout and component checks passed.</Banner>
        )}

        {!report ? (
          <p className="text-fg-2">Analysing…</p>
        ) : (
          <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className="anim-enter flex flex-col gap-4" key={tab}>
            {tab === 'health' && result && (
              <>
                <ScoreHeader report={report} partial={result.partial} viewportOnly={viewportOnly} a11yStatus={axe.status === 'idle' && status === 'done' ? 'running' : axe.status} />
                <div className="space-y-2">
                  <SectionTitle>Scan coverage</SectionTitle>
                  <div className="grid grid-cols-3 gap-2" data-testid="coverage">
                    <Stat label="elements" value={result.stats.scannedElements} />
                    <Stat label="visible" value={result.stats.visibleElements} />
                    <Stat label="frames" value={result.stats.framesScanned} />
                    <Stat label="closed shadow roots" value={result.stats.closedShadowRootsScanned} />
                    <Stat label="excluded subtrees" value={result.stats.excludedSubtrees} />
                    <Stat label="checked by axe-core" value={report.coverage.a11yCoverage.axeElements} />
                  </div>
                </div>
                {onIncludeFrame && <SkippedFrames frames={report.coverage.framesSkipped} onInclude={onIncludeFrame} />}
                {report.coverage.a11yCoverage.nativeFallbackElements > 0 && (
                  <p className="rounded-lg border border-line bg-surface p-3 text-sm text-fg-2" data-testid="fallback-note">
                    {report.coverage.a11yCoverage.nativeFallbackElements} text element{report.coverage.a11yCoverage.nativeFallbackElements === 1 ? '' : 's'} inside closed shadow roots
                    {report.coverage.a11yCoverage.nativeFallbackElements === 1 ? ' was' : ' were'} checked for color contrast only. axe-core cannot enter closed roots, so ARIA, names and other rules are <strong>not covered</strong> there.
                  </p>
                )}
                <DiscoveryPanel discovered={report.discovered} />
                <ExportSection report={report} complete={complete} />
              </>
            )}
            {tab === 'issues' && <IssueList mode="issues" issues={failing} onCopyPrompt={reviewPrompt} {...(a11yRunning ? { pendingNote: 'Accessibility checks are still running.' } : viewportOnly ? { pendingNote: 'Only what is on screen has been scanned so far.' } : {})} />}
            {tab === 'review' && <IssueList mode="review" issues={report.needsReview} />}
            {tab === 'components' && <ComponentReport clusters={report.clusters} onCopyCluster={reviewCluster} />}
            {tab === 'views' && onRunViews && <ViewsPanel onRunViewports={onRunViews.sizes} onRunSchemes={onRunViews.schemes} onRunStates={onRunViews.states} onRunKeyboard={onRunViews.keyboard} onRunMotion={onRunViews.motion} onRunForcedColors={onRunViews.forcedColors} onRunListeners={onRunViews.listeners} clusters={report.clusters} scanning={status === 'scanning'} />}
            {tab === 'baseline' && <BaselinePanel report={report} complete={complete} />}
          </div>
        )}
      </div>
    </div>
  );
}
