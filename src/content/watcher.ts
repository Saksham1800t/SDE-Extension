// Watches a scanned page and reads again only what changed (PLAN §9.3). Never writes to the page.
import { DEFAULT_RULE_CONFIG } from '../types/config';
import { TimeSlicer } from '../utils/yield';
import type { AxeRuleSlice } from '../types/a11y';
import type { LiveDelta, MovedElement } from '../types/live';
import type { ElementSnapshot } from '../types/snapshot';
import { createBatcher, outermost, type Batcher } from './change-batcher';
import type { ElementRegistry } from './element-registry';
import { OVERLAY_TAG } from './overlay';
import { newScanSession, scanDocument, type ScanSession } from './scanner';

/** Past this many changed elements in one batch, reading the whole page is simpler and no slower. */
const MAX_DIRTY = 300;
const BUSY_LIMIT = 5;
const MIN_MAX_WAIT_MS = 2000;
const CHUNK_SIZE = 250;

export interface WatchStart {
  watchId: string;
  debounceMs: number;
  axe: boolean;
}

export interface WatcherDeps {
  doc: Document;
  registry: ElementRegistry<Element>;
  exclusions: () => Promise<{ isExcluded: (el: Element) => boolean; prepare: (root: Document | ShadowRoot) => (el: Element) => boolean; selector: string }>;
  checkAxe: (roots: readonly Element[], selector: string, isExcluded: (el: Element) => boolean, signal: AbortSignal) => Promise<AxeRuleSlice[]>;
  send: (watchId: string, delta: LiveDelta) => Promise<unknown>;
  busy: (watchId: string) => void;
}

/** A change to a stylesheet, or one that cannot be narrowed down, means everything has to be read again. */
const WHOLE = 'whole';
type Change = Element | typeof WHOLE;

const placeKey = (x: number, y: number, width: number, height: number, visible: boolean): string =>
  `${Math.round(x)},${Math.round(y)},${Math.round(width)},${Math.round(height)},${visible ? 1 : 0}`;

/** The element above, through shadow hosts and same-origin frames. */
function above(el: Element): Element | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  if ('host' in root) return (root as ShadowRoot).host;
  return el.ownerDocument.defaultView?.frameElement ?? null;
}

const onPage = (el: Element): boolean => el.isConnected && el.ownerDocument.defaultView !== null;

const isStyleNode = (n: Node): boolean => {
  const el = n.nodeType === 3 ? n.parentElement : (n as Element);
  if (!el || el.nodeType !== 1) return false;
  return el.localName === 'style' || (el.localName === 'link' && /\bstylesheet\b/i.test(el.getAttribute('rel') ?? ''));
};

const isOurs = (n: Node): boolean => n.nodeType === 1 && (n as Element).localName === OVERLAY_TAG;

export function createWatcher(deps: WatcherDeps) {
  const roots = new Set<Document | ShadowRoot>();
  /** Every element the panel knows about, and where it was. */
  const known = new Map<string, string>();
  let styleIndexes: ScanSession['styleIndexes'] = new WeakMap();
  let observer: MutationObserver | null = null;
  let batcher: Batcher<Change> | null = null;
  let waiting = new Set<Change>();
  let current: WatchStart | null = null;
  let abort = new AbortController();

  const note = (change: Change) => {
    if (batcher) batcher.add(change);
    else if (waiting.size <= MAX_DIRTY) waiting.add(change); // between the scan and `start`
  };

  const onRecords = (records: MutationRecord[]) => {
    for (const r of records) {
      const target: Node = r.target;
      if (r.type === 'childList') {
        const changed = [...r.addedNodes, ...r.removedNodes];
        if (changed.every(isOurs)) continue;
        if (changed.some(isStyleNode)) {
          styleIndexes = new WeakMap();
          note(WHOLE);
          continue;
        }
      }
      let el: Element | null =
        target.nodeType === 1 ? (target as Element) : target.nodeType === 3 ? target.parentElement : target.nodeType === 11 ? (target as ShadowRoot).host : (target as Document).documentElement;
      if (!el || el.localName === OVERLAY_TAG) continue;
      if (isStyleNode(el)) {
        styleIndexes = new WeakMap();
        note(WHOLE);
        continue;
      }
      if (el.closest('head')) continue; // titles and meta tags change nothing that is measured
      el = el.localName === 'body' ? el.ownerDocument.documentElement : el;
      note(el);
    }
  };

  const observe = (root: Document | ShadowRoot) => {
    observer ??= new MutationObserver(onRecords);
    observer.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  };

  const disconnect = () => {
    observer?.disconnect();
    observer = null;
    batcher?.reset();
    batcher = null;
    waiting = new Set();
    abort.abort();
    abort = new AbortController();
    current = null;
  };

  const track = (elements: readonly ElementSnapshot[]) => {
    for (const e of elements) known.set(e.id, placeKey(e.rectDoc.x, e.rectDoc.y, e.rectDoc.width, e.rectDoc.height, e.visible));
  };

  const addRoot = (root: Document | ShadowRoot) => {
    if (roots.has(root)) return;
    roots.add(root);
    if (observer) observe(root);
  };

  /** Where the elements that were not read again are now. Also finds the ones that left the page. */
  const sweep = async (read: ReadonlySet<string>): Promise<{ gone: string[]; moved: MovedElement[] }> => {
    const gone: string[] = [];
    const moved: MovedElement[] = [];
    const slicer = new TimeSlicer(DEFAULT_RULE_CONFIG.sliceBudgetMs);
    let n = 0;
    for (const [id, was] of known) {
      if (read.has(id)) continue;
      if (++n % 64 === 0) await slicer.tick();
      const el = deps.registry.lookup(id);
      if (!el || !onPage(el)) {
        gone.push(id);
        known.delete(id);
        continue;
      }
      const r = el.getBoundingClientRect();
      const win = el.ownerDocument.defaultView!;
      // Same place as before: taken to be as visible as before. Asking about every element would double the cost of this pass.
      const place = placeKey(r.x + win.scrollX, r.y + win.scrollY, r.width, r.height, false).slice(0, -1);
      if (was.startsWith(place)) continue;
      const visible = r.width > 0 && r.height > 0 && el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true });
      const now = `${place}${visible ? 1 : 0}`;
      known.set(id, now);
      moved.push({ id, x: r.x, y: r.y, width: r.width, height: r.height, scrollX: win.scrollX, scrollY: win.scrollY, visible });
    }
    return { gone, moved };
  };

  const rescan = async (changes: Set<Change>, watch: WatchStart, signal: AbortSignal): Promise<void> => {
    const exclusions = await deps.exclusions();
    const doc = deps.doc;
    const elements = [...changes].filter((c): c is Element => c !== WHOLE);
    const whole = changes.has(WHOLE) || elements.length > MAX_DIRTY;
    const excluded = (el: Element): boolean => {
      for (let p: Element | null = el; p; p = above(p)) if (exclusions.isExcluded(p)) return true;
      return false;
    };
    const dirty = whole ? [doc.documentElement] : outermost(elements.filter((el) => onPage(el) && !excluded(el)), above);
    const singles = new Set<Element>();
    for (const el of dirty) for (let p = above(el); p; p = above(p)) singles.add(p);

    const read: ElementSnapshot[] = [];
    const meta = await scanDocument(doc, {
      isExcluded: exclusions.isExcluded,
      prepareExcluded: exclusions.prepare,
      budgetMs: DEFAULT_RULE_CONFIG.sliceBudgetMs,
      chunkSize: CHUNK_SIZE,
      registry: deps.registry,
      subtrees: dirty,
      singles: [...singles],
      session: { ...newScanSession(), styleIndexes },
      stylesheetIndex: true,
      onRoot: addRoot,
      signal,
      onChunk: (chunk) => void read.push(...chunk),
    });
    const replaced = dirty.map((el) => deps.registry.getId(el));
    const readIds = new Set(read.map((e) => e.id));
    const { gone, moved } = await sweep(readIds);
    track(read);
    // axe reads the whole page on every run, so on a large page it would freeze it after each change. Those keep the last scan's results.
    const recheck = watch.axe && doc.getElementsByTagName('*').length <= DEFAULT_RULE_CONFIG.liveAxeMaxElements;
    const axe = recheck ? await deps.checkAxe(dirty, exclusions.selector, exclusions.isExcluded, signal) : undefined;
    if (signal.aborted) return;
    if (read.length === 0 && gone.length === 0 && moved.length === 0) return;
    await deps.send(watch.watchId, { replaced, gone, elements: read, moved, documentScroll: meta.documentScroll, viewport: meta.viewport, ...(axe ? { axe } : {}) });
  };

  return {
    /** A new scan is starting: forget everything and watch from here on, so nothing that changes during the scan is missed. */
    begin(): void {
      disconnect();
      roots.clear();
      known.clear();
      styleIndexes = new WeakMap();
      roots.add(deps.doc);
      observe(deps.doc);
    },
    addRoot,
    track,
    start(watch: WatchStart): void {
      const early = observer ? waiting : new Set<Change>();
      if (!observer) for (const root of roots) observe(root); // stopped before: changes made meanwhile are not known
      waiting = new Set();
      batcher?.reset();
      current = watch;
      const signal = abort.signal;
      batcher = createBatcher<Change>({
        debounceMs: watch.debounceMs,
        maxWaitMs: Math.max(MIN_MAX_WAIT_MS, watch.debounceMs * 3),
        busyLimit: BUSY_LIMIT,
        flush: async (changes) => {
          try {
            await rescan(changes, watch, signal);
          } catch (e) {
            if (!(e instanceof DOMException && e.name === 'AbortError')) throw e;
          }
        },
        onBusy: () => {
          if (current === watch) deps.busy(watch.watchId);
          disconnect();
        },
      });
      for (const change of early) batcher.add(change);
    },
    stop: disconnect,
  };
}

export type Watcher = ReturnType<typeof createWatcher>;
