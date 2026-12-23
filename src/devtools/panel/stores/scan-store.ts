// Small store for the scan lifecycle: sends the requests, feeds chunks to the analysis worker and
// keeps the latest (partial or final) result. One store per view (RULES.md).
//
// Viewport-first (PLAN §9.1a). One scan is up to four requests that share a session id, run one after the other:
//
//   large page:  native viewport -> axe viewport -> native rest -> axe rest
//   small page:  native viewport -> native rest   -> axe viewport (= everything) -> axe rest (nothing to do)
//
// A "small page" is one the content script scanned completely in the viewport request (`coversPage`), so it keeps the older order of
// native results first, then accessibility. Between phases there is no grace window: only the last request of each kind waits for slower
// frames, and chunks from a frame that is late for an earlier phase are still accepted.
import type { HealthResult } from '../../../types/analysis';
import type { RuleConfig, ScoringConfig } from '../../../types/config';
import type { PanelToWorker, ScanPhase, WorkerToPanel } from '../../../types/messages';
import type { FromWorker, ToWorker } from '../worker-protocol';

export type ScanStatus = 'idle' | 'scanning' | 'done' | 'error';

export interface AxeState {
  status: 'idle' | 'running' | 'done' | 'unavailable';
  error: string | null;
}

/** Keeping the report up to date after the scan (PLAN §9.3). */
export interface LiveState {
  /** How many times the report has been updated since the scan. */
  updates: number;
  /** The page changed faster than it could be read, so it is no longer watched. */
  paused: boolean;
  /** A change was taken in without checking accessibility again (a large page): those results are the last full scan's. */
  a11yStale: boolean;
}

export interface ScanState {
  live: LiveState;
  status: ScanStatus;
  axe: AxeState;
  requestId: string | null;
  scannedElements: number;
  /** The top frame finished its viewport pass, so a first (preliminary, unless the page is small) result is on screen. */
  viewportReady: boolean;
  result: HealthResult | null;
  error: string | null;
}

export interface WorkerLike {
  postMessage(msg: ToWorker): void;
  onmessage: ((ev: { data: FromWorker }) => void) | null;
  terminate(): void;
}

export interface ScanStoreDeps {
  createWorker: () => WorkerLike;
  /** After the top frame reports done for the last request of a kind, wait this long for more frames before finishing. */
  frameGraceMs?: number;
  /** Give up if the top frame never finishes a native request. */
  timeoutMs?: number;
  /** Give up on an accessibility request after this long. */
  axeTimeoutMs?: number;
  now?: () => number;
}

const IDLE_AXE: AxeState = { status: 'idle', error: null };
const IDLE_LIVE: LiveState = { updates: 0, paused: false, a11yStale: false };
const IDLE: ScanState = { live: IDLE_LIVE, status: 'idle', axe: IDLE_AXE, requestId: null, scannedElements: 0, viewportReady: false, result: null, error: null };
type Chunk = Extract<WorkerToPanel, { kind: 'scan/chunk' }>;
type AxeChunk = Extract<WorkerToPanel, { kind: 'axe/chunk' }>;
type Delta = Extract<WorkerToPanel, { kind: 'live/delta' }>;

export function createScanStore({ createWorker, frameGraceMs = 400, timeoutMs = 30_000, axeTimeoutMs = 120_000, now = () => performance.now() }: ScanStoreDeps) {
  let startedAt = 0;
  let sid: string | null = null; // the session id; also the id of the native viewport request
  let coversPage = false;
  let viewportHandled = false;
  let nativeRestPending = false; // large page: the native rest request is waiting for the axe viewport request to end
  let axeStarted = false;
  let axeFailed = false;
  let restTopDone = false;
  let axeGrace: ReturnType<typeof setTimeout> | null = null;
  let axeTimeout: ReturnType<typeof setTimeout> | null = null;
  let lastSend: ((m: PanelToWorker) => void) | null = null;
  let lastTabId = 0;
  let state: ScanState = IDLE;
  const listeners = new Set<() => void>();
  let worker: WorkerLike | null = null;
  let config: RuleConfig | null = null;
  let scoring: ScoringConfig | undefined;
  let graceTimer: ReturnType<typeof setTimeout> | null = null;
  let timeoutTimer: ReturnType<typeof setTimeout> | null = null;

  const ids = {
    nativeViewport: () => sid ?? '',
    nativeRest: () => `${sid}-rest`,
    axeViewport: () => `${sid}-axe`,
    axeRest: () => `${sid}-axe-rest`,
  };

  const set = (patch: Partial<ScanState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const clearTimers = () => {
    if (graceTimer) clearTimeout(graceTimer);
    if (timeoutTimer) clearTimeout(timeoutTimer);
    graceTimer = timeoutTimer = null;
  };
  const clearAxeTimers = () => {
    if (axeGrace) clearTimeout(axeGrace);
    if (axeTimeout) clearTimeout(axeTimeout);
    axeGrace = axeTimeout = null;
  };
  const ensureWorker = (): WorkerLike => {
    if (!worker) {
      worker = createWorker();
      if (config) worker.postMessage({ kind: 'config', config, scoring });
      worker.onmessage = (ev) => {
        if (ev.data.kind === 'result') set({ result: ev.data.result });
      };
    }
    return worker;
  };

  const sendRequest = (kind: 'scan/start' | 'axe/start', requestId: string, phase: ScanPhase): void => {
    lastSend?.({ kind, tabId: lastTabId, requestId, phase, sessionId: sid ?? '' });
  };

  /** Native requests share one timeout that restarts with each request: a page that is slow in the viewport is not "timed out" in the rest. */
  const startNative = (phase: ScanPhase): void => {
    if (timeoutTimer) clearTimeout(timeoutTimer);
    timeoutTimer = setTimeout(() => store.fail('The scan timed out. Reload the page and try again.'), timeoutMs);
    sendRequest('scan/start', phase === 'viewport' ? ids.nativeViewport() : ids.nativeRest(), phase);
  };

  const startNativeRest = (): void => {
    nativeRestPending = false;
    restTopDone = false;
    startNative('rest');
  };

  const startAxe = (phase: ScanPhase): void => {
    if (!lastSend || axeFailed) return;
    if (!axeStarted) {
      axeStarted = true;
      ensureWorker().postMessage({ kind: 'axe/begin' });
      set({ axe: { status: 'running', error: null } });
    }
    if (axeTimeout) clearTimeout(axeTimeout);
    axeTimeout = setTimeout(() => axeEnded(true, 'The accessibility checks timed out.'), axeTimeoutMs);
    sendRequest('axe/start', phase === 'viewport' ? ids.axeViewport() : ids.axeRest(), phase);
  };

  /** The whole accessibility stage is over (finished, failed or timed out). A large page may still owe its native rest request. */
  const axeEnded = (unavailable: boolean, error: string | null): void => {
    clearAxeTimers();
    if (unavailable) axeFailed = true;
    ensureWorker().postMessage({ kind: 'axe/finish', unavailable });
    set({ axe: { status: unavailable ? 'unavailable' : 'done', error } });
    if (nativeRestPending) startNativeRest(); // never lose the rest of the page because the accessibility run failed
  };

  /** The axe viewport request has ended without ending the stage: continue with whatever is next. */
  const axeViewportDone = (): void => {
    clearAxeTimers();
    if (nativeRestPending) startNativeRest();
    else startAxe('rest'); // small page: the native results were already final, now the rest request for any frame that has more
  };

  const finish = (): void => {
    clearTimers();
    ensureWorker().postMessage({ kind: 'finish', collectMs: Math.round(now() - startedAt) });
    set({ status: 'done' });
    // Large page: the viewport axe run is already behind us, so only its rest is left. Small page: the accessibility stage starts now.
    startAxe(coversPage ? 'viewport' : 'rest');
  };

  const store = {
    getState: (): ScanState => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },

    begin(send: (m: PanelToWorker) => void, tabId: number): string {
      clearTimers();
      clearAxeTimers();
      lastSend = send;
      lastTabId = tabId;
      coversPage = false;
      viewportHandled = false;
      nativeRestPending = false;
      axeStarted = false;
      axeFailed = false;
      restTopDone = false;
      startedAt = now();
      const requestId = `scan-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
      sid = requestId;
      ensureWorker().postMessage({ kind: 'reset' });
      state = { live: IDLE_LIVE, status: 'scanning', axe: IDLE_AXE, requestId, scannedElements: 0, viewportReady: false, result: null, error: null };
      listeners.forEach((l) => l());
      startNative('viewport');
      return requestId;
    },

    onChunk(msg: Chunk): void {
      if (state.status !== 'scanning' || sid === null) return;
      const isViewport = msg.requestId === ids.nativeViewport();
      const isRest = msg.requestId === ids.nativeRest();
      if (!isViewport && !isRest) return; // stale scan
      ensureWorker().postMessage({ kind: 'chunk', frameId: msg.frameId, elements: msg.elements, done: msg.done, ...(msg.meta ? { meta: msg.meta } : {}) });
      set({ scannedElements: state.scannedElements + msg.elements.length });

      if (isViewport && msg.done && msg.frameId === 0 && !viewportHandled) {
        viewportHandled = true;
        clearTimers(); // this native request is over; the accessibility request that follows has its own timeout
        coversPage = msg.meta?.coversPage === true;
        ensureWorker().postMessage({ kind: 'viewport-done', coversPage });
        set({ viewportReady: true });
        if (coversPage) startNativeRest();
        else {
          nativeRestPending = true;
          startAxe('viewport');
        }
        return;
      }
      if (isRest) {
        if (msg.done && msg.frameId === 0) restTopDone = true;
        if (graceTimer) clearTimeout(graceTimer);
        graceTimer = restTopDone ? setTimeout(finish, frameGraceMs) : null;
      }
    },

    onAxeChunk(msg: AxeChunk): void {
      if (sid === null || !axeStarted) return;
      const isViewport = msg.requestId === ids.axeViewport();
      const isRest = msg.requestId === ids.axeRest();
      if (!isViewport && !isRest) return; // stale stage
      if (msg.error && msg.frameId === 0) return axeEnded(true, msg.error);
      ensureWorker().postMessage({ kind: 'axe/chunk', frameId: msg.frameId, rules: msg.rules, phase: isViewport ? 'viewport' : 'rest', ...(msg.meta ? { meta: msg.meta } : {}) });
      if (!msg.done || msg.frameId !== 0) return;
      if (isViewport) return axeViewportDone();
      if (axeGrace) clearTimeout(axeGrace);
      axeGrace = setTimeout(() => axeEnded(false, null), frameGraceMs);
    },

    /** A watched page changed. Only the scan that is on screen is updated. */
    onDelta(msg: Delta): void {
      if (state.status !== 'done' || msg.watchId !== sid) return;
      ensureWorker().postMessage({ kind: 'delta', frameId: msg.frameId, delta: msg.delta });
      const a11yStale = state.live.a11yStale || (state.axe.status === 'done' && msg.delta.axe === undefined);
      set({ live: { ...state.live, updates: state.live.updates + 1, a11yStale } });
    },

    onBusy(watchId: string): void {
      if (watchId === sid) set({ live: { ...state.live, paused: true } });
    },

    fail(message: string, requestId?: string): void {
      if (requestId && sid !== null && (requestId === ids.axeViewport() || requestId === ids.axeRest())) return axeEnded(true, message);
      if (requestId && requestId !== ids.nativeViewport() && requestId !== ids.nativeRest()) return;
      clearTimers();
      clearAxeTimers();
      set({ status: 'error', error: message });
    },

    /** Settings changed: the analysis worker re-scores the current scan with them (and uses them for the next one). */
    setConfig(next: RuleConfig, nextScoring?: ScoringConfig): void {
      config = next;
      scoring = nextScoring;
      worker?.postMessage({ kind: 'config', config: next, scoring: nextScoring });
    },

    /** Back to "nothing scanned yet", for a panel that now looks at another tab or page (the side panel follows the active tab). */
    reset(): void {
      clearTimers();
      clearAxeTimers();
      sid = null; // chunks of the scan that was running are now stale and are dropped
      worker?.postMessage({ kind: 'reset' });
      state = IDLE;
      listeners.forEach((l) => l());
    },

    dispose(): void {
      clearTimers();
      clearAxeTimers();
      worker?.terminate();
      worker = null;
      listeners.clear();
    },
  };
  return store;
}

export type ScanStore = ReturnType<typeof createScanStore>;

export const scanStore: ScanStore = createScanStore({
  createWorker: () => new Worker(new URL('../analysis.worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike,
});
