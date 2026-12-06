// Audits of one page in several emulated conditions (PLAN §8.7 screen sizes, §8.7b color schemes), as seen from the panel. For each
// step: ask the service worker to show the page that way through the debugger, scan it, keep the report. The page is always put back
// and the debugger detached at the end, however the run ends (finished, failed, cancelled from the browser's debugging bar, or the
// panel closed).
import type { AuditReport } from '../../../types/audit';
import type { PanelToWorker, WorkerToPanel } from '../../../types/messages';
import { COLOR_SCHEMES, VIEWPORT_PRESETS, type CdpFailure } from '../../../types/viewport';

/** One condition to audit under: a screen size, a color scheme. */
export interface EmulationStep {
  id: string;
  label: string;
  request: (tabId: number) => PanelToWorker;
}

export interface StepResult {
  step: Pick<EmulationStep, 'id' | 'label'>;
  report: AuditReport;
}

export const viewportSteps: readonly EmulationStep[] = VIEWPORT_PRESETS.map((preset) => ({ id: preset.id, label: preset.label, request: (tabId) => ({ kind: 'cdp/emulate', tabId, preset }) }));
export const schemeSteps: readonly EmulationStep[] = COLOR_SCHEMES.map((scheme) => ({ id: scheme, label: scheme === 'dark' ? 'Dark' : 'Light', request: (tabId) => ({ kind: 'cdp/scheme', tabId, scheme }) }));

export interface EmulationRun {
  status: 'idle' | 'running' | 'done' | 'failed';
  /** The size being scanned now. */
  current: string | null;
  results: StepResult[];
  failure: { kind: CdpFailure | 'cancelled' | 'scan'; message: string } | null;
}

type CdpStateMsg = Extract<WorkerToPanel, { kind: 'cdp/state' }>;

export interface RunDeps {
  tabId: number;
  send: (m: PanelToWorker) => void;
  /** Asks the browser for the `debugger` permission. Must be called straight from the click that started the run. */
  requestPermission: () => Promise<boolean>;
  /** Scans the page as it looks now and resolves with the finished report, or null when the scan failed. */
  scan: () => Promise<AuditReport | null>;
  steps: readonly EmulationStep[];
  /** How long to wait for the service worker to say a size has been applied. */
  applyTimeoutMs?: number;
}

const IDLE: EmulationRun = { status: 'idle', current: null, results: [], failure: null };

export function createEmulationStore() {
  let state: EmulationRun = IDLE;
  const listeners = new Set<() => void>();
  let waiting: ((m: CdpStateMsg) => void) | null = null;
  let detachedMessage: string | null = null;
  let cancelled = false;
  let starting = false;
  const set = (next: EmulationRun) => {
    state = next;
    listeners.forEach((l) => l());
  };

  const store = {
    getState: (): EmulationRun => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /** The panel is leaving this page (or closing): stop after the step in progress. The run still releases the page on its way out. */
    cancel(): void {
      if (state.status !== 'running') return;
      cancelled = true;
      const w = waiting;
      waiting = null;
      w?.({ kind: 'cdp/state', tabId: 0, state: 'detached', message: 'The audit was stopped.' });
    },
    reset(): void {
      store.cancel();
      set(IDLE);
    },

    /** Every `cdp/state` the service worker sends. */
    onCdpState(msg: CdpStateMsg): void {
      if (state.status !== 'running' || msg.state === 'released') return; // a late "released" belongs to a run that is already over
      if (msg.state === 'detached') detachedMessage = msg.message ?? 'Debugging ended.';
      const w = waiting;
      waiting = null;
      w?.(msg);
    },

    async run(deps: RunDeps): Promise<void> {
      if (starting || state.status === 'running') return;
      starting = true; // set before the first await, so a second click while the permission prompt is open does nothing
      const granted = await deps.requestPermission().finally(() => {
        starting = false;
      }); // first await: still inside the click
      if (!granted) return set({ ...IDLE, status: 'failed', failure: { kind: 'permission', message: 'The debugger permission was not given, so the page cannot be shown at other screen sizes.' } });

      detachedMessage = null;
      cancelled = false;
      set({ status: 'running', current: null, results: [], failure: null });
      const results: StepResult[] = [];
      let failure: EmulationRun['failure'] = null;
      const waitFor = (ms: number) =>
        new Promise<CdpStateMsg | null>((resolve) => {
          const timer = setTimeout(() => {
            waiting = null;
            resolve(null);
          }, ms);
          waiting = (m) => {
            clearTimeout(timer);
            resolve(m);
          };
        });

      try {
        for (const step of deps.steps) {
          if (cancelled) break;
          set({ status: 'running', current: step.id, results: [...results], failure: null });
          const reply = waitFor(deps.applyTimeoutMs ?? 30_000);
          deps.send(step.request(deps.tabId));
          const applied = await reply;
          if (!applied) {
            failure = { kind: 'error', message: 'The browser did not answer when asked to change how the page is shown.' };
            break;
          }
          if (applied.state !== 'applied') {
            failure = applied.state === 'detached' ? { kind: 'cancelled', message: applied.message ?? 'Debugging ended.' } : { kind: applied.failure ?? 'error', message: applied.message ?? 'The page could not be changed.' };
            break;
          }
          const report = await deps.scan();
          if (cancelled) break;
          if (detachedMessage) {
            failure = { kind: 'cancelled', message: detachedMessage };
            break;
          }
          if (!report) {
            failure = { kind: 'scan', message: `The scan for “${step.label}” did not finish.` };
            break;
          }
          results.push({ step: { id: step.id, label: step.label }, report: { ...report, viewport: { ...report.viewport, emulated: true } } });
        }
      } finally {
        // Always: put the page back and end the session.
        deps.send({ kind: 'cdp/release', tabId: deps.tabId });
      }
      if (cancelled) return set(IDLE); // the panel moved on: nothing from this run is shown
      set({ status: failure ? 'failed' : 'done', current: null, results, failure });
    },
  };
  return store;
}

export type EmulationStore = ReturnType<typeof createEmulationStore>;
export const viewportStore: EmulationStore = createEmulationStore();
export const schemeStore: EmulationStore = createEmulationStore();
