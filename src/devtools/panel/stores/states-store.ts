// The interaction-state check (PLAN §8.7c) as seen from the panel: ask the service worker to look at a set of elements through the
// debugger, and keep what it found. Unlike the screen-size and color-scheme runs nothing is changed on the page for long: the worker
// opens a session for the one request and ends it itself.
import { analyzeStates, type StateAnalysis } from '../../../analyzers/interaction-states';
import type { PanelToWorker, WorkerToPanel } from '../../../types/messages';
import type { StateTarget } from '../../../types/states';
import type { CdpFailure } from '../../../types/viewport';

export interface StatesRun {
  status: 'idle' | 'running' | 'done' | 'failed';
  analysis: StateAnalysis | null;
  failure: { kind: CdpFailure; message: string } | null;
}

export interface StatesDeps {
  tabId: number;
  send: (m: PanelToWorker) => void;
  requestPermission: () => Promise<boolean>;
  targets: StateTarget[];
  timeoutMs?: number;
}

const IDLE: StatesRun = { status: 'idle', analysis: null, failure: null };

export function createStatesStore() {
  let state: StatesRun = IDLE;
  const listeners = new Set<() => void>();
  let waiting: ((m: WorkerToPanel) => void) | null = null;
  let starting = false;
  const set = (next: StatesRun) => {
    state = next;
    listeners.forEach((l) => l());
  };

  const store = {
    getState: (): StatesRun => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    reset(): void {
      waiting = null; // a late answer for the page that was left is dropped
      set(IDLE);
    },
    /** The worker's answer: `cdp/states` when it worked, `cdp/state` (failed) when it did not. */
    onMessage(msg: WorkerToPanel): void {
      if (msg.kind !== 'cdp/states' && !(msg.kind === 'cdp/state' && msg.state === 'failed')) return;
      const w = waiting;
      waiting = null;
      w?.(msg);
    },
    async run(deps: StatesDeps): Promise<void> {
      if (starting || state.status === 'running') return;
      starting = true;
      const granted = await deps.requestPermission().finally(() => {
        starting = false;
      }); // first await: still inside the click
      if (!granted) return set({ status: 'failed', analysis: null, failure: { kind: 'permission', message: 'The debugger permission was not given, so hover and keyboard focus cannot be tried.' } });
      if (deps.targets.length === 0) return set({ status: 'failed', analysis: null, failure: { kind: 'error', message: 'There are no buttons, inputs or selects in the scan to try. Scan the page first.' } });

      set({ status: 'running', analysis: null, failure: null });
      const answer = await new Promise<WorkerToPanel | null>((resolve) => {
        const timer = setTimeout(() => {
          waiting = null;
          resolve(null);
        }, deps.timeoutMs ?? 60_000);
        waiting = (m) => {
          clearTimeout(timer);
          resolve(m);
        };
        deps.send({ kind: 'cdp/probe-states', tabId: deps.tabId, targets: deps.targets });
      });
      if ((store.getState() as StatesRun).status !== 'running') return; // reset while waiting
      if (!answer) {
        deps.send({ kind: 'cdp/release', tabId: deps.tabId });
        return set({ status: 'failed', analysis: null, failure: { kind: 'error', message: 'The browser did not answer when asked to try the elements.' } });
      }
      if (answer.kind === 'cdp/states') return set({ status: 'done', analysis: analyzeStates(answer.result), failure: null });
      if (answer.kind === 'cdp/state') return set({ status: 'failed', analysis: null, failure: { kind: answer.failure ?? 'error', message: answer.message ?? 'The elements could not be tried.' } });
    },
  };
  return store;
}

export type StatesStore = ReturnType<typeof createStatesStore>;
export const statesStore: StatesStore = createStatesStore();
