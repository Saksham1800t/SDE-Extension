import { useSyncExternalStore } from 'react';
import { compareSizes } from '../../../analyzers/viewport-compare';
import { VIEWPORT_PRESETS } from '../../../types/viewport';
import { viewportStore } from '../stores/viewport-store';
import { btnPrimary, InfoIcon, SectionTitle } from './ui';

interface Props {
  /** Starts a run. Called straight from the click, because the browser's permission prompt needs it. */
  onRun: () => void;
  /** A scan is going on already. */
  busy: boolean;
}

const TONE: Record<string, string> = { critical: 'text-err', warning: 'text-warn', info: 'text-fg-2' };

/** Scan the same page at phone, tablet and desktop sizes and see what changes. Needs the opt-in debugger permission. */
export function ViewportsPanel({ onRun, busy }: Props) {
  const run = useSyncExternalStore(viewportStore.subscribe, viewportStore.getState);
  const running = run.status === 'running';
  const comparison = run.results.length > 0 ? compareSizes(run.results.map((r) => ({ id: r.preset.id, label: r.preset.label, report: r.report }))) : null;
  const label = (id: string) => VIEWPORT_PRESETS.find((p) => p.id === id)?.label ?? id;

  return (
    <div className="space-y-4" data-testid="viewports-panel">
      <div className="space-y-2">
        <SectionTitle>Screen sizes</SectionTitle>
        <p className="flex items-start gap-1.5 text-sm text-fg-2">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>
            Shows this page at {VIEWPORT_PRESETS.map((p) => p.label).join(', ')} and scans each. It uses the browser&apos;s debugger, so Chrome asks for permission once and shows
            “started debugging this browser” while it runs. The page is put back to its own size afterwards. If you have DevTools device mode on, turn it off first: ending the run clears it.
          </span>
        </p>
        <button type="button" className={btnPrimary} disabled={running || busy} onClick={onRun} data-testid="viewports-run">
          {running ? `Scanning ${label(run.current ?? '')}…` : run.results.length > 0 ? 'Run again' : 'Scan at other sizes'}
        </button>
        {run.failure && (
          <p role="alert" className="rounded-lg border border-err-line bg-err-bg px-3 py-2 text-sm text-err" data-testid="viewports-failure" data-kind={run.failure.kind}>
            {run.failure.message}
          </p>
        )}
      </div>

      {comparison && (
        <div className="space-y-3" data-testid="viewports-results" data-status={run.status}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-fg-2">
                <th className="py-1 pr-2 font-medium">Size</th>
                <th className="py-1 pr-2 font-medium">Score</th>
                <th className="py-1 pr-2 font-medium">Critical</th>
                <th className="py-1 pr-2 font-medium">Other</th>
                <th className="py-1 font-medium">To check</th>
              </tr>
            </thead>
            <tbody>
              {comparison.sizes.map((s) => (
                <tr key={s.id} className="border-t border-line" data-testid="viewport-row" data-size={s.id} data-score={s.score}>
                  <td className="py-1.5 pr-2">{s.label}</td>
                  <td className="py-1.5 pr-2 font-semibold tabular-nums">{s.score}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{s.critical}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{s.issues}</td>
                  <td className="py-1.5 tabular-nums">{s.needsReview}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-1" data-testid="viewports-differing">
            <h4 className="text-xs font-semibold uppercase tracking-wide">
              {comparison.differing.length === 0 ? 'Same findings at every size' : `Only at some sizes (${comparison.differing.length})`}
            </h4>
            <p className="text-xs text-fg-2">{comparison.everywhere} finding{comparison.everywhere === 1 ? '' : 's'} appear{comparison.everywhere === 1 ? 's' : ''} at every size.</p>
            {comparison.differing.length > 0 && (
              <ul className="flex flex-col gap-1.5 text-sm">
                {comparison.differing.map((f) => (
                  <li key={f.dedupeKey} className="flex flex-col gap-0.5" data-testid="viewport-finding" data-rule-id={f.ruleId}>
                    <span className={TONE[f.severity]}>{f.title}</span>
                    <span className="text-xs text-fg-2">
                      at {f.presentAt.map(label).join(', ')} · not at {f.absentAt.map(label).join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-xs text-fg-2">Each size was scanned fully, with the accessibility checks. The report above is the page at its real size.</p>
        </div>
      )}
    </div>
  );
}
