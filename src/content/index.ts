// Content script entry (injected per granted origin, all frames). PLAN §5.1.
// Never writes to the host DOM. Elements are identified through the WeakMap registry only.
import { isWorkerToContent, type ContentToWorker, type PhaseInfo } from '../types/messages';
import { DEFAULT_RULE_CONFIG } from '../types/config';
import { registry } from './element-registry';
import { newAxeSession, preloadAxe, runAxe, runAxeOn, type AxeSession } from './axe-runner';
import { createWatcher } from './watcher';
import { createOverlay } from './overlay';
import { compileExclusions, createMatcher, DEFAULT_EXCLUSIONS, domSelectorValidator, isExclusionsConfig } from './exclusions';
import { intersectsViewport } from './scan-utils';
import { newScanSession, scanDocument, UNASSIGNED_FRAME, type ScanSession } from './scanner';

const EXCLUSIONS_KEY = 'uilint.exclusions';
const CHUNK_SIZE = 250;

declare global {
  // Lives in the isolated world only, so the page cannot see it (PLAN §7.3).
  var __uilint:
    | { lookup: (id: string) => Element | null; overlayState: () => ReturnType<ReturnType<typeof createOverlay>['state']> }
    | undefined;
}

async function loadExclusions() {
  const stored: unknown = (await chrome.storage.local.get(EXCLUSIONS_KEY))[EXCLUSIONS_KEY];
  const cfg = isExclusionsConfig(stored) ? stored : DEFAULT_EXCLUSIONS;
  const compiled = compileExclusions(cfg, domSelectorValidator(document));
  return { ...createMatcher(compiled), selector: compiled.selector };
}

/** A same-origin parent frame scans this frame through contentDocument, so this instance stays idle. */
function parentScansUs(): boolean {
  if (window === window.top) return false;
  try {
    return window.parent.document !== null;
  } catch {
    return false; // cross-origin parent: this frame must scan itself
  }
}

const send = (m: ContentToWorker) => chrome.runtime.sendMessage(m).catch(() => undefined);
const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError';

let currentScan: AbortController | null = null;
let currentAxe: AbortController | null = null;

// Viewport-first (PLAN §9.1a): the 'viewport' request creates a session, the 'rest' request of the same sessionId continues it.
// A 'rest' request whose session is missing or different (a reload in between, a frame that joined late) simply does everything,
// because nothing is then known to be reported already.
let scanSession: ScanSession | null = null;
let axeSession: AxeSession | null = null;

function sessionFor<S extends { id: string }>(current: S | null, info: PhaseInfo, make: (id: string) => S): { session: S | undefined; next: S | null } {
  if (info.phase === undefined) return { session: undefined, next: current };
  const id = info.sessionId ?? '';
  if (info.phase === 'viewport' || current === null || current.id !== id) {
    const fresh = make(id);
    return { session: fresh, next: fresh };
  }
  return { session: current, next: current };
}

const watcher = createWatcher({
  doc: document,
  registry,
  exclusions: loadExclusions,
  checkAxe: (roots, exclusionSelector, isExcluded, signal) =>
    runAxeOn(document, roots, { registry, exclusionSelector, isExcluded, signal, chunkSize: DEFAULT_RULE_CONFIG.axeChunkSize }),
  send: (watchId, delta) => send({ kind: 'live/delta', watchId, frameId: UNASSIGNED_FRAME, delta }),
  busy: (watchId) => void send({ kind: 'live/busy', watchId }),
});

const onScreen = (el: Element): boolean =>
  intersectsViewport(el.getBoundingClientRect(), { width: window.innerWidth, height: window.innerHeight }, DEFAULT_RULE_CONFIG.viewportMarginPx);

async function runScan(requestId: string, info: PhaseInfo): Promise<void> {
  currentScan?.abort();
  const ctrl = new AbortController();
  currentScan = ctrl;
  if (info.phase === 'viewport') preloadAxe(); // the accessibility request follows this one; see preloadAxe
  const { session, next } = sessionFor(scanSession, info, newScanSession);
  scanSession = next;
  if (info.phase !== 'rest') watcher.begin();
  try {
    const exclusions = await loadExclusions();
    const meta = await scanDocument(document, {
      isExcluded: exclusions.isExcluded,
      prepareExcluded: exclusions.prepare,
      budgetMs: DEFAULT_RULE_CONFIG.sliceBudgetMs,
      chunkSize: CHUNK_SIZE,
      phase: info.phase ?? 'all',
      ...(session ? { session } : {}),
      viewportMarginPx: DEFAULT_RULE_CONFIG.viewportMarginPx,
      viewportFirstMinElements: DEFAULT_RULE_CONFIG.viewportFirstMinElements,
      stylesheetIndex: true,
      signal: ctrl.signal,
      onRoot: watcher.addRoot,
      onChunk: (elements) => {
        watcher.track(elements);
        void send({ kind: 'scan/chunk', requestId, frameId: UNASSIGNED_FRAME, elements, done: false });
      },
    });
    const frameMeta = { ...meta, context: window === window.top ? ('main' as const) : ('iframe-cross-origin' as const) };
    await send({ kind: 'scan/chunk', requestId, frameId: UNASSIGNED_FRAME, elements: [], done: true, meta: frameMeta });
  } catch (e) {
    if (!isAbort(e)) throw e;
  }
}

/** The accessibility stage: separate from the scan, streamed chunk by chunk. */
async function runAxeStage(requestId: string, info: PhaseInfo): Promise<void> {
  currentAxe?.abort();
  const ctrl = new AbortController();
  currentAxe = ctrl;
  const { session, next } = sessionFor(axeSession, info, newAxeSession);
  axeSession = next;
  try {
    const exclusions = await loadExclusions();
    const meta = await runAxe(document, {
      phase: info.phase ?? 'all',
      ...(session ? { session } : {}),
      isOnScreen: onScreen,
      viewportFirstMinElements: DEFAULT_RULE_CONFIG.viewportFirstMinElements,
      chunkSize: DEFAULT_RULE_CONFIG.axeChunkSize,
      exclusionSelector: exclusions.selector,
      isExcluded: exclusions.isExcluded,
      registry,
      signal: ctrl.signal,
      onRules: async (rules) => {
        if (rules.length > 0) await send({ kind: 'axe/chunk', requestId, frameId: UNASSIGNED_FRAME, rules, done: false });
      },
    });
    await send({ kind: 'axe/chunk', requestId, frameId: UNASSIGNED_FRAME, rules: [], done: true, meta });
  } catch (e) {
    if (isAbort(e)) return;
    await send({ kind: 'axe/chunk', requestId, frameId: UNASSIGNED_FRAME, rules: [], done: true, error: e instanceof Error ? e.message : String(e) });
  }
}

// Guard against double injection (registered script + immediate executeScript).
if (!globalThis.__uilint) {
  const overlay = createOverlay(document, registry);
  // Only visible in this extension's isolated world, never to the page.
  globalThis.__uilint = { lookup: (id) => registry.lookup(id), overlayState: () => overlay.state() };
  chrome.runtime.onMessage.addListener((raw: unknown, _sender, sendResponse) => {
    if (!isWorkerToContent(raw)) return; // unknown messages are dropped
    if (raw.kind === 'content/ping') {
      sendResponse(true);
      return;
    }
    // Every frame gets highlight and clear; a frame draws only the elements in its own registry.
    if (raw.kind === 'overlay/highlight') return overlay.show(raw.items, raw.scroll);
    if (raw.kind === 'overlay/clear') return overlay.clear();
    if (parentScansUs()) return;
    if (raw.kind === 'watch/stop') return watcher.stop();
    if (raw.kind === 'watch/start') {
      // A frame that joined after the scan, or was reloaded since, has nothing to compare with.
      if (scanSession?.id === raw.watchId) watcher.start({ watchId: raw.watchId, debounceMs: raw.debounceMs, axe: raw.axe });
      return;
    }
    const info: PhaseInfo = { ...(raw.phase ? { phase: raw.phase } : {}), ...(raw.sessionId !== undefined ? { sessionId: raw.sessionId } : {}) };
    if (raw.kind === 'scan/request') void runScan(raw.requestId, info);
    else void runAxeStage(raw.requestId, info);
  });
}
