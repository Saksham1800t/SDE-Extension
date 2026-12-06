// The multi-viewport audit (PLAN §8.7), as seen from the panel. For each screen size: ask the service worker to show the page at that
// size through the debugger, scan it, keep the report. The page is always put back and the debugger detached at the end, however the
// run ends (finished, failed, cancelled from the browser's debugging bar, or the panel closed).
import type { AuditReport } from '../../../types/audit';
import type { PanelToWorker, WorkerToPanel } from '../../../types/messages';
import { VIEWPORT_PRESETS, type CdpFailure, type ViewportPreset } from '../../../types/viewport';

export interface ViewportResult {
  preset: ViewportPreset;
  report: AuditReport;
}

export interface ViewportRun {
  status: 'idle' | 'running' | 'done' | 'failed';
  /** The size being scanned now. */
  current: string | null;
  results: ViewportResult[];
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
  presets?: readonly ViewportPreset[];
  /** How long to wait for the service worker to say a size has been applied. */
  applyTimeoutMs?: number;
}

const IDLE: ViewportRun = { status: 'idle', current: null, results: [], failure: null };

export function createViewportStore() {
  let state: ViewportRun = IDLE;
  const listeners = new Set<() => void>();
  let waiting: ((m: CdpStateMsg) => void) | null = null;
  let detachedMessage: string | null = null;
  let cancelled = false;
  let starting = false;
  const set = (next: ViewportRun) => {
    state = next;
    listeners.forEach((l) => l());
  };

  const store = {
    getState: (): ViewportRun => state,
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
      const results: ViewportResult[] = [];
      let failure: ViewportRun['failure'] = null;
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
        for (const preset of deps.presets ?? VIEWPORT_PRESETS) {
          if (cancelled) break;
          set({ status: 'running', current: preset.id, results: [...results], failure: null });
          const reply = waitFor(deps.applyTimeoutMs ?? 30_000);
          deps.send({ kind: 'cdp/emulate', tabId: deps.tabId, preset });
          const applied = await reply;
          if (!applied) {
            failure = { kind: 'error', message: 'The browser did not answer when asked to resize the page.' };
            break;
          }
          if (applied.state !== 'applied') {
            failure = applied.state === 'detached' ? { kind: 'cancelled', message: applied.message ?? 'Debugging ended.' } : { kind: applied.failure ?? 'error', message: applied.message ?? 'The page could not be resized.' };
            break;
          }
          const report = await deps.scan();
          if (cancelled) break;
          if (detachedMessage) {
            failure = { kind: 'cancelled', message: detachedMessage };
            break;
          }
          if (!report) {
            failure = { kind: 'scan', message: `The scan at ${preset.label} did not finish.` };
            break;
          }
          results.push({ preset, report: { ...report, viewport: { ...report.viewport, emulated: true } } });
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

export type ViewportStore = ReturnType<typeof createViewportStore>;
export const viewportStore: ViewportStore = createViewportStore();
