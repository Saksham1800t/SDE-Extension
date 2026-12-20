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
import { forcedColorsStore } from '../stores/forced-colors-store';
import { listenersStore } from '../stores/listeners-store';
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
            {a.summary.disabled > 0 && ` ${a.summary.disabled} disabled ${a.summary.disabled === 1 ? 'element was' : 'elements were'} compared with the enabled ones.`}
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
          <span>Presses Tab through the page, as a person using a keyboard would, and notes where focus goes: whether it gets stuck, ends up under a fixed bar or out of sight, or skips things, and whether each stop looks any different with focus on it. It presses only Tab: nothing is activated or typed. Where focus was and where the page was scrolled are put back. Pages that act on key presses will see the Tab presses.</span>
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
            {a.summary.focusRing.compared > 0 && ` Focus was compared with and without on ${a.summary.focusRing.compared}: ${a.summary.focusRing.missing} show nothing.`}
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
          <p className="text-xs text-fg-2">The focus ring is also checked for the grouped buttons, inputs and selects under “Hover and keyboard focus” above. These are not part of the score.</p>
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

function ForcedColorsSection({ onRun, busy }: { onRun: () => void; busy: boolean }) {
  const run = useSyncExternalStore(forcedColorsStore.subscribe, forcedColorsStore.getState);
  const running = run.status === 'running';
  const a = run.analysis;
  return (
    <div className="space-y-3" data-testid="forced-section">
      <div className="space-y-2">
        <SectionTitle>Forced colors</SectionTitle>
        <p className="flex items-start gap-1.5 text-sm text-fg-2">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>Looks at what marks the edge of each button and field, asks the browser to show the page with forced colors on (the setting behind Windows High Contrast), and looks again, to find controls that turn into plain text. Nothing is clicked or changed; the setting is put back afterwards.</span>
        </p>
        <button type="button" className={btnPrimary} disabled={running || busy} onClick={onRun} data-testid="forced-run">
          {running ? 'Looking…' : a ? 'Run again' : 'Check forced colors'}
        </button>
        {run.failure && (
          <p role="alert" className="rounded-lg border border-err-line bg-err-bg px-3 py-2 text-sm text-err" data-testid="forced-failure" data-kind={run.failure.kind}>
            {run.failure.message}
          </p>
        )}
      </div>
      {a && (
        <div className="space-y-2" data-testid="forced-results">
          <p className="text-sm" data-testid="forced-summary">
            {a.summary.controls === 0
              ? 'There are no buttons or fields to look at.'
              : a.summary.relyOnColor === 0
                ? `${a.summary.controls} button${a.summary.controls === 1 ? '' : 's'} and field${a.summary.controls === 1 ? '' : 's'} looked at; each has a border or outline, or looks like plain text on purpose.`
                : `${a.summary.controls} button${a.summary.controls === 1 ? '' : 's'} and field${a.summary.controls === 1 ? '' : 's'} looked at: ${a.summary.relyOnColor} get their edge only from a color or shadow, and ${a.summary.lost} of those have no edge with forced colors on.`}
          </p>
          {a.findings.length > 0 && (
            <ul className="flex flex-col gap-2 text-sm">
              {a.findings.map((f) => (
                <li key={f.id} className="flex flex-col gap-0.5" data-testid="forced-finding" data-tag={f.tag} data-edge={f.edge}>
                  <span className={TONE[f.severity]}>{f.title}</span>
                  <code className="break-all text-xs text-fg-2">{f.path}</code>
                  <span className="text-xs text-fg-2">{f.explanation}</span>
                  <span className="text-xs text-fg-2">{f.fix}</span>
                </li>
              ))}
            </ul>
          )}
          <p className="text-xs text-fg-2">Only buttons, fields and elements marked as buttons that you can see are counted, not links, and not what is inside a shadow tree. These are not part of the score.</p>
        </div>
      )}
    </div>
  );
}

function ListenersSection({ onRun, busy }: { onRun: () => void; busy: boolean }) {
  const run = useSyncExternalStore(listenersStore.subscribe, listenersStore.getState);
  const running = run.status === 'running';
  const a = run.analysis;
  return (
    <div className="space-y-3" data-testid="keys-section">
      <div className="space-y-2">
        <SectionTitle>Keys on custom controls</SectionTitle>
        <p className="flex items-start gap-1.5 text-sm text-fg-2">
          <InfoIcon size={14} className="mt-0.5 shrink-0" />
          <span>Asks the browser which events the page listens for on its own-made buttons, links, checkboxes and switches, to find ones that answer a click and no key. Nothing is clicked, pressed or run.</span>
        </p>
        <button type="button" className={btnPrimary} disabled={running || busy} onClick={onRun} data-testid="keys-run">
          {running ? 'Looking…' : a ? 'Run again' : 'Check key handlers'}
        </button>
        {run.failure && (
          <p role="alert" className="rounded-lg border border-err-line bg-err-bg px-3 py-2 text-sm text-err" data-testid="keys-failure" data-kind={run.failure.kind}>
            {run.failure.message}
          </p>
        )}
      </div>
      {a && (
        <div className="space-y-2" data-testid="keys-results">
          <p className="text-sm" data-testid="keys-summary">
            {a.summary.controls === 0
              ? 'There are no custom controls that can take focus.'
              : `${a.summary.controls} custom control${a.summary.controls === 1 ? '' : 's'}: ${a.summary.handled} listen for keys, ${a.summary.mouseOnly} answer only the mouse, ${a.summary.unsure} cannot be told, ${a.summary.silent} listen for neither.`}
          </p>
          {a.findings.length > 0 && (
            <ul className="flex flex-col gap-2 text-sm">
              {a.findings.map((f) => (
                <li key={f.id} className="flex flex-col gap-0.5" data-testid="keys-finding" data-role={f.role}>
                  <span className={TONE[f.severity]}>{f.title}</span>
                  <code className="break-all text-xs text-fg-2">{f.path}</code>
                  <span className="text-xs text-fg-2">{f.explanation}</span>
                  <span className="text-xs text-fg-2">{f.fix}</span>
                </li>
              ))}
            </ul>
          )}
          {a.doubts.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm">To check by hand:</p>
              <ul className="flex flex-col gap-1.5">
                {a.doubts.map((d) => (
                  <li key={d.path} className="flex flex-col gap-0.5" data-testid="keys-doubt" data-role={d.role}>
                    <code className="break-all text-xs text-fg-2">{d.path}</code>
                    <span className="text-xs text-fg-2">{d.reason}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-xs text-fg-2">Only controls with a button, link, checkbox or switch role and a tabindex are looked at, not ones inside a shadow tree. Listening for keys does not prove the right keys are handled. These are not part of the score.</p>
        </div>
      )}
    </div>
  );
}

interface Props {
  onRunViewports: () => void;
  onRunMotion: () => void;
  onRunForcedColors: () => void;
  onRunListeners: () => void;
  onRunKeyboard: () => void;
  onRunSchemes: () => void;
  onRunStates: (targets: StateTarget[]) => void;
  clusters: readonly ComponentCluster[];
  /** A scan is going on already. */
  scanning: boolean;
}

/** The same page under other conditions, through the opt-in debugger permission: other screen sizes, and the light and dark color schemes. */
export function ViewsPanel({ onRunViewports, onRunSchemes, onRunStates, onRunKeyboard, onRunMotion, onRunForcedColors, onRunListeners, clusters, scanning }: Props) {
  const sizes = useSyncExternalStore(viewportStore.subscribe, viewportStore.getState);
  const schemes = useSyncExternalStore(schemeStore.subscribe, schemeStore.getState);
  const states = useSyncExternalStore(statesStore.subscribe, statesStore.getState);
  const keyboard = useSyncExternalStore(keyboardStore.subscribe, keyboardStore.getState);
  const motion = useSyncExternalStore(motionStore.subscribe, motionStore.getState);
  const forced = useSyncExternalStore(forcedColorsStore.subscribe, forcedColorsStore.getState);
  // A check is held back while a scan or another check is going: they share one debugger session.
  const keys = useSyncExternalStore(listenersStore.subscribe, listenersStore.getState);
  const runs = { sizes, schemes, states, keyboard, motion, forced, keys };
  const busyExcept = (self: keyof typeof runs) => scanning || Object.entries(runs).some(([name, r]) => name !== self && r.status === 'running');
  return (
    <div className="space-y-6" data-testid="views-panel">
      <Section
        store={viewportStore}
        name="viewport"
        title="Screen sizes"
        intro={`Shows this page at ${VIEWPORT_PRESETS.map((p) => p.label).join(', ')} and scans each. It uses the browser's debugger, so Chrome asks for permission once and shows “started debugging this browser” while it runs. The page is put back afterwards. If you have DevTools device mode on, turn it off first: ending the run clears it.`}
        start="Scan at other sizes"
        onRun={onRunViewports}
        busy={busyExcept('sizes')}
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
        busy={busyExcept('schemes')}
        columnTitle="Scheme"
        footnote="Each scheme was scanned fully, with the accessibility checks. The report above is the page as your browser shows it."
      />
      <StatesSection onRun={onRunStates} clusters={clusters} busy={busyExcept('states')} />
      <KeyboardSection onRun={onRunKeyboard} busy={busyExcept('keyboard')} />
      <MotionSection onRun={onRunMotion} busy={busyExcept('motion')} />
      <ForcedColorsSection onRun={onRunForcedColors} busy={busyExcept('forced')} />
      <ListenersSection onRun={onRunListeners} busy={busyExcept('keys')} />
    </div>
  );
}
