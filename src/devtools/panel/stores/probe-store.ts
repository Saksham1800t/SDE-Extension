// A one-request debugger check as seen from the panel (hover and focus states, the keyboard walk): ask the service worker, wait for its
// answer, keep what came back. Unlike the screen-size and color-scheme runs nothing is changed on the page for long: the worker opens a
// session for the one request and ends it itself.
import type { PanelToWorker, WorkerToPanel } from '../../../types/messages';
import type { CdpFailure } from '../../../types/viewport';

export interface ProbeRun<A> {
  status: 'idle' | 'running' | 'done' | 'failed';
  analysis: A | null;
  failure: { kind: CdpFailure; message: string } | null;
}

export interface ProbeDeps<I> {
  tabId: number;
  send: (m: PanelToWorker) => void;
  /** Asks the browser for the `debugger` permission. Must be called straight from the click that started the run. */
  requestPermission: () => Promise<boolean>;
  input: I;
  timeoutMs?: number;
}

export interface ProbeConfig<I, R, A> {
  request: (tabId: number, input: I) => PanelToWorker;
  /** The result carried by this message, or null when the message is not the answer to this check. */
  resultOf: (msg: WorkerToPanel) => R | null;
  analyze: (result: R) => A;
  /** A reason not to start (nothing to try), or null. */
  nothingToDo: (input: I) => string | null;
  messages: { permission: string; noAnswer: string; failed: string };
}

export function createProbeStore<I, R, A>(cfg: ProbeConfig<I, R, A>) {
  const IDLE: ProbeRun<A> = { status: 'idle', analysis: null, failure: null };
  let state: ProbeRun<A> = IDLE;
  const listeners = new Set<() => void>();
  let waiting: ((m: WorkerToPanel) => void) | null = null;
  let starting = false;
  const set = (next: ProbeRun<A>) => {
    state = next;
    listeners.forEach((l) => l());
  };
  const fail = (kind: CdpFailure, message: string) => set({ status: 'failed', analysis: null, failure: { kind, message } });

  const store = {
    getState: (): ProbeRun<A> => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    reset(): void {
      const w = waiting;
      waiting = null; // a late answer for the page that was left is dropped
      set(IDLE);
      w?.({ kind: 'pong', at: 0 }); // lets a run that is waiting end; it sees that it was reset and says nothing more
    },
    /** Every message from the worker: the answer when it worked, `cdp/state` (failed) when it did not. */
    onMessage(msg: WorkerToPanel): void {
      if (cfg.resultOf(msg) === null && !(msg.kind === 'cdp/state' && msg.state === 'failed')) return;
      const w = waiting;
      waiting = null;
      w?.(msg);
    },
    async run(deps: ProbeDeps<I>): Promise<void> {
      if (starting || state.status === 'running') return;
      starting = true;
      const granted = await deps.requestPermission().finally(() => {
        starting = false;
      }); // first await: still inside the click
      if (!granted) return fail('permission', cfg.messages.permission);
      const nothing = cfg.nothingToDo(deps.input);
      if (nothing) return fail('error', nothing);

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
        deps.send(cfg.request(deps.tabId, deps.input));
      });
      if ((store.getState() as ProbeRun<A>).status !== 'running') return; // reset while waiting
      if (!answer) {
        deps.send({ kind: 'cdp/release', tabId: deps.tabId });
        return fail('error', cfg.messages.noAnswer);
      }
      const result = cfg.resultOf(answer);
      if (result !== null) return set({ status: 'done', analysis: cfg.analyze(result), failure: null });
      if (answer.kind === 'cdp/state') return fail(answer.failure ?? 'error', answer.message ?? cfg.messages.failed);
    },
  };
  return store;
}
