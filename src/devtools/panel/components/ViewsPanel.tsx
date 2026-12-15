import { useSyncExternalStore } from 'react';
import { compareSizes } from '../../../analyzers/viewport-compare';
import { VIEWPORT_PRESETS } from '../../../types/viewport';
import { pickStateTargets } from '../../../analyzers/interaction-states';
import type { ComponentCluster } from '../../../types/audit';
import type { StateTarget } from '../../../types/states';
import { schemeStore, viewportStore, type EmulationStore } from '../stores/emulation-store';
import { WALK_END_TEXT } from '../../../analyzers/keyboard-walk';
import { keyboardStore } from '../stores/keyboard-store';
import { motionStore } from '../stores/motion-store';
import { statesStore } from '../stores/states-store';
import { btnPrimary, InfoIcon, SectionTitle } from './ui';

const TONE: Record<string, string> = { critical: 'text-err', warning: 'text-warn', info: 'text-fg-2' };

interface SectionProps {
  store: EmulationStore;
  /** Prefix of the test ids: "viewport" gives viewports-run, viewport-row, and so on. */
  name: 'viewport' | 'scheme';
  title: string;
  intro: string;
  start: string;
  /** Called straight from the click, because the browser's permission prompt needs it. */
  onRun: () => void;
  busy: boolean;
  columnTitle: string;
  footnote: string;
}

function Section({ store, name, title, intro, start, onRun, busy, columnTitle, footnote }: SectionProps) {
  const run = useSyncExternalStore(store.subscribe, store.getState);
  const running = run.status === 'running';
  const comparison = run.results.length > 0 ? compareSizes(run.results.map((r) => ({ id: r.step.id, label: r.step.label, report: r.report }))) : null;
  const label = (id: string) => run.results.find((r) => r.step.id === id)?.step.label ?? VIEWPORT_PRESETS.find((p) => p.id === id)?.label ?? (id === 'dark' ? 'Dark' : id === 'light' ? 'Light' : id);

  return (
    <div className="space-y-3" data-testid={`${name}s-section`}>
      <div className="space-y-2">
        <SectionTitle>{title}</SectionTitle>
        <p className="flex items-start gap-1.5 text-sm text-fg-2">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>{intro}</span>
        </p>
        <button type="button" className={btnPrimary} disabled={running || busy} onClick={onRun} data-testid={`${name}s-run`}>
          {running ? `Scanning ${label(run.current ?? '')}…` : run.results.length > 0 ? 'Run again' : start}
        </button>
        {run.failure && (
          <p role="alert" className="rounded-lg border border-err-line bg-err-bg px-3 py-2 text-sm text-err" data-testid={`${name}s-failure`} data-kind={run.failure.kind}>
            {run.failure.message}
          </p>
        )}
      </div>

      {comparison && (
        <div className="space-y-3" data-testid={`${name}s-results`} data-status={run.status}>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-fg-2">
                <th className="py-1 pr-2 font-medium">{columnTitle}</th>
                <th className="py-1 pr-2 font-medium">Score</th>
                <th className="py-1 pr-2 font-medium">Critical</th>
                <th className="py-1 pr-2 font-medium">Other</th>
                <th className="py-1 font-medium">To check</th>
              </tr>
            </thead>
            <tbody>
              {comparison.sizes.map((s) => (
                <tr key={s.id} className="border-t border-line" data-testid={`${name}-row`} data-size={s.id} data-score={s.score}>
                  <td className="py-1.5 pr-2">{s.label}</td>
                  <td className="py-1.5 pr-2 font-semibold tabular-nums">{s.score}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{s.critical}</td>
                  <td className="py-1.5 pr-2 tabular-nums">{s.issues}</td>
                  <td className="py-1.5 tabular-nums">{s.needsReview}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="space-y-1" data-testid={`${name}s-differing`}>
            <h4 className="text-xs font-semibold uppercase tracking-wide">{comparison.differing.length === 0 ? 'Same findings in every one' : `Only in some (${comparison.differing.length})`}</h4>
            <p className="text-xs text-fg-2">
              {comparison.everywhere} finding{comparison.everywhere === 1 ? '' : 's'} appear{comparison.everywhere === 1 ? 's' : ''} in every one.
            </p>
            {comparison.differing.length > 0 && (
              <ul className="flex flex-col gap-1.5 text-sm">
                {comparison.differing.map((f) => (
                  <li key={f.dedupeKey} className="flex flex-col gap-0.5" data-testid={`${name}-finding`} data-rule-id={f.ruleId}>
                    <span className={TONE[f.severity]}>{f.title}</span>
                    <span className="text-xs text-fg-2">
                      in {f.presentAt.map(label).join(', ')} · not in {f.absentAt.map(label).join(', ')}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <p className="text-xs text-fg-2">{footnote}</p>
        </div>
      )}
    </div>
  );
}

function StatesSection({ onRun, clusters, busy }: { onRun: (targets: StateTarget[]) => void; clusters: readonly ComponentCluster[]; busy: boolean }) {
  const run = useSyncExternalStore(statesStore.subscribe, statesStore.getState);
  const running = run.status === 'running';
  const a = run.analysis;
  return (
    <div className="space-y-3" data-testid="states-section">
      <div className="space-y-2">
        <SectionTitle>Hover and keyboard focus</SectionTitle>
        <p className="flex items-start gap-1.5 text-sm text-fg-2">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>Makes the browser treat the buttons, inputs and selects found by the scan as hovered, keyboard-focused and pressed, one at a time, and checks whether they look different and whether their text stays readable. It uses the same debugger permission as the checks above and leaves the page as it was. Elements inside other frames or shadow trees are not covered.</span>
        </p>
        <button type="button" className={btnPrimary} disabled={running || busy} onClick={() => onRun(pickStateTargets(clusters))} data-testid="states-run">
          {running ? 'Trying…' : a ? 'Run again' : 'Check hover and focus'}
        </button>
        {run.failure && (
          <p role="alert" className="rounded-lg border border-err-line bg-err-bg px-3 py-2 text-sm text-err" data-testid="states-failure" data-kind={run.failure.kind}>
            {run.failure.message}
          </p>
        )}
      </div>
      {a && (
        <div className="space-y-2" data-testid="states-results">
          <p className="text-sm" data-testid="states-summary">
            {a.summary.checked} element{a.summary.checked === 1 ? '' : 's'} tried: {a.summary.withFocusIndicator} show keyboard focus, {a.summary.withHoverChange} change on hover, {a.summary.withPressedChange} change when pressed. Text contrast was worked out for {a.summary.contrastJudged} of them.
            {a.summary.unresolved > 0 && ` ${a.summary.unresolved} could not be found to try.`}
          </p>
          {a.findings.length === 0 ? (
            <p className="text-xs text-fg-2">Nothing stood out.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {a.findings.map((f) => (
                <li key={f.id} className="flex flex-col gap-0.5" data-testid="state-finding" data-kind={f.kind} data-selector={f.selector}>
                  <span className={TONE[f.severity]}>{f.title}</span>
                  <code className="break-all text-xs text-fg-2">{f.selector}</code>
                  <span className="text-xs text-fg-2">{f.fix}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-fg-2">Read from the page's computed styles, not from how it looks on screen. These are not part of the score.</p>
        </div>
      )}
    </div>
  );
}

function KeyboardSection({ onRun, busy }: { onRun: () => void; busy: boolean }) {
  const run = useSyncExternalStore(keyboardStore.subscribe, keyboardStore.getState);
  const running = run.status === 'running';
  const a = run.analysis;
  return (
    <div className="space-y-3" data-testid="keyboard-section">
      <div className="space-y-2">
        <SectionTitle>Keyboard walk</SectionTitle>
        <p className="flex items-start gap-1.5 text-sm text-fg-2">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>Presses Tab through the page, as a person using a keyboard would, and notes where focus goes: whether it gets stuck, ends up under a fixed bar or out of sight, or skips things. It presses only Tab: nothing is activated or typed. Where focus was and where the page was scrolled are put back. Pages that act on key presses will see the Tab presses.</span>
        </p>
        <button type="button" className={btnPrimary} disabled={running || busy} onClick={onRun} data-testid="keyboard-run">
          {running ? 'Pressing Tab…' : a ? 'Run again' : 'Walk through with Tab'}
        </button>
        {run.failure && (
          <p role="alert" className="rounded-lg border border-err-line bg-err-bg px-3 py-2 text-sm text-err" data-testid="keyboard-failure" data-kind={run.failure.kind}>
            {run.failure.message}
          </p>
        )}
      </div>
      {a && (
        <div className="space-y-2" data-testid="keyboard-results">
          <p className="text-sm" data-testid="keyboard-summary" data-ended={a.summary.ended}>
            {a.summary.stops} tab stop{a.summary.stops === 1 ? '' : 's'} visited; {WALK_END_TEXT[a.summary.ended]}.
          </p>
          {a.findings.length === 0 ? (
            <p className="text-xs text-fg-2">Nothing stood out.</p>
          ) : (
            <ul className="flex flex-col gap-2 text-sm">
              {a.findings.map((f) => (
                <li key={f.id} className="flex flex-col gap-0.5" data-testid="keyboard-finding" data-kind={f.kind}>
                  <span className={TONE[f.severity]}>{f.title}</span>
                  <code className="break-all text-xs text-fg-2">
                    {f.path}
                    {f.more > 0 && ` and ${f.more} more`}
                  </code>
                  <span className="text-xs text-fg-2">{f.explanation}</span>
                  <span className="text-xs text-fg-2">{f.fix}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-fg-2">Whether the focus ring shows is checked under “Hover and keyboard focus” above. These are not part of the score.</p>
        </div>
      )}
    </div>
  );
}

function MotionSection({ onRun, busy }: { onRun: () => void; busy: boolean }) {
  const run = useSyncExternalStore(motionStore.subscribe, motionStore.getState);
  const running = run.status === 'running';
  const a = run.analysis;
  return (
    <div className="space-y-3" data-testid="motion-section">
      <div className="space-y-2">
        <SectionTitle>Reduced motion</SectionTitle>
        <p className="flex items-start gap-1.5 text-sm text-fg-2">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>Lists what is animating on the page, asks the browser to behave as if “reduce motion” were chosen, and lists it again, to find movement that carries on for people who asked for less of it. Nothing is paused or changed; the setting is put back afterwards.</span>
        </p>
        <button type="button" className={btnPrimary} disabled={running || busy} onClick={onRun} data-testid="motion-run">
          {running ? 'Looking…' : a ? 'Run again' : 'Check reduced motion'}
        </button>
        {run.failure && (
          <p role="alert" className="rounded-lg border border-err-line bg-err-bg px-3 py-2 text-sm text-err" data-testid="motion-failure" data-kind={run.failure.kind}>
            {run.failure.message}
          </p>
        )}
      </div>
      {a && (
        <div className="space-y-2" data-testid="motion-results">
          <p className="text-sm" data-testid="motion-summary">
            {a.summary.longBefore === 0
              ? 'Nothing on the page keeps moving for long.'
              : `${a.summary.longBefore} long-running or endless animation${a.summary.longBefore === 1 ? '' : 's'}: ${a.summary.stopped} stopped with reduced motion, ${a.summary.persistent} did not.`}
          </p>
          {a.findings.length > 0 && (
            <ul className="flex flex-col gap-2 text-sm">
              {a.findings.map((f) => (
                <li key={f.id} className="flex flex-col gap-0.5" data-testid="motion-finding" data-name={f.name}>
                  <span className={TONE[f.severity]}>{f.title}</span>
                  <code className="break-all text-xs text-fg-2">{f.path}</code>
                  <span className="text-xs text-fg-2">{f.explanation}</span>
                  <span className="text-xs text-fg-2">{f.fix}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-fg-2">Only animations that start by themselves and run for more than five seconds are counted. These are not part of the score.</p>
        </div>
      )}
    </div>
  );
}

interface Props {
  onRunViewports: () => void;
  onRunMotion: () => void;
  onRunKeyboard: () => void;
  onRunSchemes: () => void;
  onRunStates: (targets: StateTarget[]) => void;
  clusters: readonly ComponentCluster[];
  /** A scan is going on already. */
  scanning: boolean;
}

/** The same page under other conditions, through the opt-in debugger permission: other screen sizes, and the light and dark color schemes. */
export function ViewsPanel({ onRunViewports, onRunSchemes, onRunStates, onRunKeyboard, onRunMotion, clusters, scanning }: Props) {
  const sizes = useSyncExternalStore(viewportStore.subscribe, viewportStore.getState);
  const schemes = useSyncExternalStore(schemeStore.subscribe, schemeStore.getState);
  const states = useSyncExternalStore(statesStore.subscribe, statesStore.getState);
  const keyboard = useSyncExternalStore(keyboardStore.subscribe, keyboardStore.getState);
  const motion = useSyncExternalStore(motionStore.subscribe, motionStore.getState);
  const other = (r: { status: string }) => r.status === 'running';
  return (
    <div className="space-y-6" data-testid="views-panel">
      <Section
        store={viewportStore}
        name="viewport"
        title="Screen sizes"
        intro={`Shows this page at ${VIEWPORT_PRESETS.map((p) => p.label).join(', ')} and scans each. It uses the browser's debugger, so Chrome asks for permission once and shows “started debugging this browser” while it runs. The page is put back afterwards. If you have DevTools device mode on, turn it off first: ending the run clears it.`}
        start="Scan at other sizes"
        onRun={onRunViewports}
        busy={scanning || other(schemes) || other(states) || other(keyboard) || other(motion)}
        columnTitle="Size"
        footnote="Each size was scanned fully, with the accessibility checks. The report above is the page at its real size."
      />
      <Section
        store={schemeStore}
        name="scheme"
        title="Light and dark"
        intro="Shows this page with a light and then a dark color scheme preferred, and scans each, so text that is readable in one and not the other shows up. It uses the same debugger permission and bar as screen sizes, and the page's own setting is put back afterwards. Pages that do not change with the color scheme will give the same result twice."
        start="Scan light and dark"
        onRun={onRunSchemes}
        busy={scanning || other(sizes) || other(states) || other(keyboard) || other(motion)}
        columnTitle="Scheme"
        footnote="Each scheme was scanned fully, with the accessibility checks. The report above is the page as your browser shows it."
      />
      <StatesSection onRun={onRunStates} clusters={clusters} busy={scanning || other(sizes) || other(schemes) || other(keyboard) || other(motion)} />
      <KeyboardSection onRun={onRunKeyboard} busy={scanning || other(sizes) || other(schemes) || other(states) || other(motion)} />
      <MotionSection onRun={onRunMotion} busy={scanning || other(sizes) || other(schemes) || other(states) || other(keyboard)} />
    </div>
  );
}
