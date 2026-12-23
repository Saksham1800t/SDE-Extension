// Time-sliced collector: the only code that reads the DOM (PLAN §5.2, §9.1). Never writes to it.
import { TimeSlicer } from '../utils/yield';
import { isDevHostname } from '../utils/dev-origin';
import type { ComputedStyleSubset, ContextKind, ElementSnapshot, FrameMeta, PseudoSnapshot, Rect, StylesheetMeta } from '../types/snapshot';
import { registry as defaultRegistry, type ElementRegistry } from './element-registry';
import { classifyPseudoContent, guessRole, intersectsViewport, structuralSignature } from './scan-utils';
import { SelectorBuilder } from './selector';
import { redactSelector, redactUrl } from './redactor';
import { accessibleNameOf } from './accessible-name';
import { buildStyleIndex, type StyleIndex } from './stylesheet-index';

export interface ScanOptions {
  budgetMs: number;
  chunkSize: number;
  /** True for subtrees that must not be scanned (step 7 plugs exclusions.ts in here). */
  isExcluded?: (el: Element) => boolean;
  /** Preferred over `isExcluded` when given: builds the exclusion test for one root up front (one query instead of a `matches` per element). */
  prepareExcluded?: (root: Document | ShadowRoot) => (el: Element) => boolean;
  registry?: ElementRegistry<Element>;
  devAllowlist?: readonly string[];
  onChunk: (elements: ElementSnapshot[]) => void | Promise<void>;
  signal?: AbortSignal;
  /** Viewport-first scanning (PLAN §9.1a). Default 'all': one pass over everything. */
  phase?: ScanPhase;
  /** Shared by the 'viewport' and 'rest' requests of one scan. */
  session?: ScanSession;
  viewportMarginPx?: number;
  /** A viewport request on a page with at most this many elements does the whole page. */
  viewportFirstMinElements?: number;
  /** Read the page's stylesheets to find colors that are plain literals (PLAN §8.2, tier 2). */
  stylesheetIndex?: boolean;
  /** Read only these elements and what is inside them, instead of the whole document (incremental rescans, PLAN §9.3). */
  subtrees?: readonly Element[];
  /** Elements to read on their own, without what is inside them: the ancestors of a changed part. */
  singles?: readonly Element[];
  /** Told of each shadow root and same-origin frame document the walk goes into. */
  onRoot?: (root: Document | ShadowRoot) => void;
}

/** frameId is assigned by the service worker from sender.frameId; -1 = unassigned. */
export const UNASSIGNED_FRAME = -1;

const SKIP_SUBTREE = new Set(['HEAD', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
const NO_PSEUDO = new Set(['img', 'input', 'br', 'hr', 'video', 'audio', 'canvas', 'iframe', 'textarea', 'select', 'object', 'embed']);

interface PendingRoot {
  root: Document | ShadowRoot;
  context: ContextKind;
  /** Element that owns this root (shadow host or <iframe>); parent of the root's top-level elements. */
  hostId: string | null;
  /** The <iframe> whose document this root lives in; null for the frame's own document. */
  documentId: string | null;
  /** Begin at this element rather than at the top of the root. */
  start?: Element;
  /** Read `start` alone. */
  alone?: boolean;
}

function toRect(r: DOMRect, dx = 0, dy = 0): Rect {
  return { x: r.x + dx, y: r.y + dy, width: r.width, height: r.height };
}

function readStyles(cs: CSSStyleDeclaration, el: Element): ComputedStyleSubset {
  const tabindex = el.getAttribute('tabindex');
  const parsedTab = tabindex === null ? NaN : Number.parseInt(tabindex, 10);
  return {
    // Property access is faster than getPropertyValue(name), which parses the name on every call (25 per element).
    color: cs.color,
    backgroundColor: cs.backgroundColor,
    backgroundImage: cs.backgroundImage,
    borderColor: cs.borderColor,
    borderWidth: cs.borderWidth,
    borderRadius: cs.borderRadius,
    boxShadow: cs.boxShadow,
    fontFamily: cs.fontFamily,
    fontSize: cs.fontSize,
    fontWeight: cs.fontWeight,
    lineHeight: cs.lineHeight,
    textAlign: cs.textAlign,
    padding: cs.padding,
    margin: cs.margin,
    gap: cs.gap,
    display: cs.display,
    overflowX: cs.overflowX,
    overflowY: cs.overflowY,
    textOverflow: cs.textOverflow,
    opacity: cs.opacity,
    cursor: cs.cursor,
    outline: cs.outline,
    backdropFilter: cs.backdropFilter,
    webkitLineClamp: cs.webkitLineClamp || 'none',
    pointerEvents: cs.pointerEvents,
    ...(Number.isNaN(parsedTab) ? {} : { tabIndex: parsedTab }),
  };
}

/** Scroll metrics are only worth reading (they force layout data) when overflow is not visible. */
function clipsOverflow(cs: CSSStyleDeclaration): boolean {
  return cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
}

function readPseudo(win: Window, el: Element, which: '::before' | '::after'): PseudoSnapshot | undefined {
  const ps = win.getComputedStyle(el, which);
  const contentKind = classifyPseudoContent(ps.content);
  if (contentKind === 'none') return undefined; // cheap pre-filter: nothing generated
  return { contentKind, color: ps.color, backgroundColor: ps.backgroundColor };
}

function ownTextLength(el: Element): number {
  let n = 0;
  // A plain sibling walk: no NodeList iterator is allocated per element.
  for (let child = el.firstChild; child; child = child.nextSibling) if (child.nodeType === 3) n += (child.nodeValue ?? '').trim().length;
  return n;
}

/** Elements that may host a shadow root (HTML spec: attachShadow), plus any custom element. Others skip the probe. */
const SHADOW_HOSTS = new Set(['article', 'aside', 'blockquote', 'body', 'div', 'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'main', 'nav', 'p', 'section', 'span']);
function canHostShadow(tag: string): boolean {
  return SHADOW_HOSTS.has(tag) || tag.includes('-');
}

/** The slice clock is read once per this many elements; a read per element is measurable at 10k nodes. */
const CLOCK_EVERY = 16;

function frameDocument(frame: HTMLIFrameElement): Document | null {
  try {
    return frame.contentDocument; // null when cross-origin
  } catch {
    return null;
  }
}

const MAX_SKIPPED_FRAMES = 50;

/** The origin of an iframe's address when it differs from the page's own: the frame that cannot be entered from here. Only http(s). */
function crossOriginOf(frame: HTMLIFrameElement, doc: Document): string | null {
  try {
    const url = new URL(frame.src, doc.baseURI);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin === doc.location.origin ? null : url.origin;
  } catch {
    return null;
  }
}

/** Advance the walker past the current node without entering its children. */
function nextSkippingChildren(w: TreeWalker): Element | null {
  let n = w.nextSibling();
  while (!n) {
    if (!w.parentNode()) return null;
    n = w.nextSibling();
  }
  return n as Element;
}

/** `all` is one pass over everything. `viewport` reports what is on screen (plus its ancestors); `rest` reports everything it has not. */
export type ScanPhase = 'all' | 'viewport' | 'rest';

/** Shared by the two requests of one viewport-first scan: which elements the first pass already reported. */
export interface ScanSession {
  id: string;
  collected: WeakSet<Element>;
  /** The viewport pass covered every element (a small page), so the rest pass has nothing to do. */
  coversPage: boolean;
  /** One stylesheet index per document or shadow root, shared by the two passes. */
  styleIndexes: WeakMap<Document | ShadowRoot, StyleIndex>;
}

export function newScanSession(id = ''): ScanSession {
  return { id, collected: new WeakSet(), coversPage: false, styleIndexes: new WeakMap() };
}

interface Ctx {
  win: Window;
  context: ContextKind;
  hostId: string | null;
  documentId: string | null;
  index: StyleIndex | null;
}

export async function scanDocument(doc: Document, opts: ScanOptions): Promise<FrameMeta> {
  const registry = opts.registry ?? defaultRegistry;
  const slicer = new TimeSlicer(opts.budgetMs);
  const selectors = new SelectorBuilder(redactSelector);
  const scrollerCache = new WeakMap<Element, string | null>();
  const isDev = isDevHostname(doc.location?.hostname ?? '', opts.devAllowlist);
  const topWin = doc.defaultView;
  if (!topWin) throw new Error('Document has no window');

  const requested = opts.phase ?? 'all';
  const session = opts.session ?? newScanSession();
  const margin = opts.viewportMarginPx ?? 0;
  let phase: ScanPhase = requested;
  if (requested === 'viewport' && opts.viewportFirstMinElements !== undefined && doc.getElementsByTagName('*').length <= opts.viewportFirstMinElements) {
    phase = 'all'; // small page: one pass is cheaper than two and the answer is the same
    session.coversPage = true;
  }
  const viewportPass = phase === 'viewport';
  const restPass = phase === 'rest' && !session.coversPage;

  /** Where an element sits: what a walk from the top would have known when it got there. */
  const placeOf = (el: Element): Omit<PendingRoot, 'start' | 'alone'> => {
    const root = el.getRootNode() as Document | ShadowRoot;
    if (root.nodeType !== 9) {
      const shadow = root as ShadowRoot;
      const outer = placeOf(shadow.host);
      return { root: shadow, context: shadow.host.shadowRoot ? 'shadow-open' : 'shadow-closed', hostId: registry.getId(shadow.host), documentId: outer.documentId };
    }
    const own = root as Document;
    const frame = own === doc ? null : (own.defaultView?.frameElement ?? null);
    if (!frame) return { root: own, context: 'main', hostId: null, documentId: null };
    const id = registry.getId(frame);
    return { root: own, context: 'iframe-same-origin', hostId: id, documentId: id };
  };
  const queue: PendingRoot[] = opts.subtrees || opts.singles
    ? [...(opts.singles ?? []).map((el) => ({ ...placeOf(el), start: el, alone: true })), ...(opts.subtrees ?? []).map((el) => ({ ...placeOf(el), start: el }))]
    : restPass || phase !== 'rest' ? [{ root: doc, context: 'main', hostId: null, documentId: null }] : [];
  let buffer: ElementSnapshot[] = [];
  let visited = 0;
  let closedShadowRootsScanned = 0;
  let excludedSubtrees = 0;
  const skippedFrames = new Set<string>();
  const sheetStats: StylesheetMeta = { rules: 0, unreadableSheets: 0, colorVars: {} };
  let usedIndex = false;

  const flush = async () => {
    if (buffer.length === 0) return;
    const chunk = buffer;
    buffer = [];
    await opts.onChunk(chunk);
  };

  /** Nearest scrollable ancestor, memoized per element. */
  const scrollContainerOf = (el: Element, win: Window): string | undefined => {
    const parent = el.parentElement;
    if (!parent) return undefined;
    let cached = scrollerCache.get(parent);
    if (cached === undefined) {
      const pcs = win.getComputedStyle(parent);
      const scrolls = /(auto|scroll)/.test(pcs.overflowY + pcs.overflowX) && (parent.scrollHeight > parent.clientHeight || parent.scrollWidth > parent.clientWidth);
      cached = scrolls ? registry.getId(parent) : (scrollContainerOf(parent, win) ?? null);
      scrollerCache.set(parent, cached);
    }
    return cached ?? undefined;
  };

  /** Reads one element into the buffer and records it as reported. */
  const collect = (el: Element, ctx: Ctx, knownRect?: DOMRect): ElementSnapshot => {
    const { win: elWin, context, hostId, documentId } = ctx;
    const tag = el.localName;
    const cs = elWin.getComputedStyle(el);
    const rect = knownRect ?? el.getBoundingClientRect();
    const visible = rect.width > 0 && rect.height > 0 && el.checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true });
    const role = guessRole(tag, { role: el.getAttribute('role'), type: el.getAttribute('type'), hasHref: el.hasAttribute('href') });

    // A sibling walk: `for (const c of el.children)` allocates an iterator per element.
    const childTags: string[] = [];
    for (let c = el.firstElementChild; c; c = c.nextElementSibling) childTags.push(c.localName);

    const scrollContainerId = scrollContainerOf(el, elWin);
    const snap: ElementSnapshot = {
      id: registry.getId(el),
      parentId: el.parentElement ? registry.getId(el.parentElement) : hostId,
      documentId,
      frameId: UNASSIGNED_FRAME,
      context,
      selector: selectors.selectorFor(el),
      structuralSignature: structuralSignature(tag, role, childTags),
      tagName: tag,
      role,
      ...(tag === 'input' ? { inputType: (el as HTMLInputElement).type || 'text' } : {}),
      rectDoc: toRect(rect, elWin.scrollX, elWin.scrollY),
      rectViewport: toRect(rect),
      visible,
      positioning: { position: cs.position, zIndex: cs.zIndex, ...(scrollContainerId ? { scrollContainerId } : {}) },
      styles: readStyles(cs, el),
      ...(clipsOverflow(cs) ? { scroll: { scrollWidth: el.scrollWidth, clientWidth: el.clientWidth, scrollHeight: el.scrollHeight, clientHeight: el.clientHeight } } : {}),
      childCount: childTags.length,
      textLength: ownTextLength(el),
      ...(role === 'button' && tag !== 'input' ? { hasText: (el.textContent ?? '').trim().length > 0 } : {}),
    };
    if (visible && ctx.index) {
      const literalColors = ctx.index.literalColors(el, snap.styles);
      if (Object.keys(literalColors).length > 0) snap.literalColors = literalColors;
    }
    const accessibleName = accessibleNameOf(el, role);
    if (accessibleName) snap.accessibleName = accessibleName;
    if (isDev) {
      const hint = el.getAttribute('data-source');
      if (hint) snap.sourceHint = hint;
    }
    if (visible && !NO_PSEUDO.has(tag) && el.namespaceURI === 'http://www.w3.org/1999/xhtml') {
      const before = readPseudo(elWin, el, '::before');
      const after = readPseudo(elWin, el, '::after');
      if (before || after) snap.pseudo = { ...(before ? { before } : {}), ...(after ? { after } : {}) };
    }
    buffer.push(snap);
    session.collected.add(el);
    return snap;
  };

  /** Queue the shadow root (open directly, closed via chrome.dom) and same-origin frame document that `el` hosts. */
  const discoverRoots = (el: Element, id: string, ctx: Ctx): void => {
    const tag = el.localName;
    if (el.namespaceURI === 'http://www.w3.org/1999/xhtml' && canHostShadow(tag)) {
      const open = el.shadowRoot;
      const shadow = open ?? chrome.dom?.openOrClosedShadowRoot?.(el as HTMLElement) ?? null;
      if (shadow) {
        if (!open) closedShadowRootsScanned++;
        opts.onRoot?.(shadow);
        queue.push({ root: shadow, context: open ? 'shadow-open' : 'shadow-closed', hostId: id, documentId: ctx.documentId });
      }
    }
    if (tag === 'iframe') {
      const inner = frameDocument(el as HTMLIFrameElement);
      if (inner?.documentElement) {
        opts.onRoot?.(inner);
        queue.push({ root: inner, context: 'iframe-same-origin', hostId: id, documentId: id });
      }
      else if (!inner) {
        const origin = crossOriginOf(el as HTMLIFrameElement, doc);
        if (origin) skippedFrames.add(origin); // its own content script scans it when its origin is granted
      }
    }
  };

  /** The viewport pass reports an element's ancestors too, so every parentId in a partial result points at a real element. */
  const collectAncestors = (el: Element, ctx: Ctx): void => {
    const chain: Element[] = [];
    for (let p = el.parentElement; p && !session.collected.has(p); p = p.parentElement) chain.push(p);
    for (let i = chain.length - 1; i >= 0; i--) {
      const ancestor = chain[i]!;
      discoverRoots(ancestor, collect(ancestor, ctx).id, ctx);
    }
  };

  while (queue.length > 0) {
    const { root, context, hostId, documentId, start, alone } = queue.shift()!;
    const ownerDoc = root.nodeType === 9 ? (root as Document) : root.ownerDocument;
    const win = ownerDoc?.defaultView;
    if (!ownerDoc) continue;
    if (!win) continue;
    let index: StyleIndex | null = null;
    if (opts.stylesheetIndex) {
      index = session.styleIndexes.get(root) ?? null;
      if (!index) {
        index = buildStyleIndex(root, win);
        session.styleIndexes.set(root, index);
      }
      usedIndex = true;
      sheetStats.rules += index.stats.rules;
      sheetStats.unreadableSheets += index.stats.unreadableSheets;
      Object.assign(sheetStats.colorVars, index.stats.colorVars);
    }
    const ctx: Ctx = { win, context, hostId, documentId, index };
    const walker = ownerDoc.createTreeWalker(start ?? root, NodeFilter.SHOW_ELEMENT);
    const isExcluded = opts.prepareExcluded ? opts.prepareExcluded(root) : opts.isExcluded;
    const viewport = { width: win.innerWidth, height: win.innerHeight };
    if (alone && start) {
      collect(start, ctx); // its shadow root or frame is not walked again: only the element itself may have changed
      continue;
    }
    let node: Element | null = start ?? (walker.nextNode() as Element | null);

    while (node) {
      if (opts.signal?.aborted) throw new DOMException('Scan aborted', 'AbortError');
      if (++visited % CLOCK_EVERY === 0) await slicer.tick();
      const el = node;

      if (SKIP_SUBTREE.has(el.tagName)) {
        node = nextSkippingChildren(walker);
        continue;
      }
      if (isExcluded?.(el)) {
        if (!viewportPass) excludedSubtrees++; // the viewport pass skips the same subtrees; count them once
        node = nextSkippingChildren(walker);
        continue;
      }

      if (restPass && session.collected.has(el)) {
        // Already reported by the viewport pass. Its shadow root or frame still has to be walked for the rest.
        discoverRoots(el, registry.getId(el), ctx);
        node = walker.nextNode() as Element | null;
        continue;
      }

      let rect: DOMRect | undefined;
      if (viewportPass) {
        rect = el.getBoundingClientRect();
        if (!intersectsViewport(rect, viewport, margin)) {
          node = walker.nextNode() as Element | null; // off screen: left for the rest pass (its children may still be on screen)
          continue;
        }
        collectAncestors(el, ctx);
      }

      const snap = collect(el, ctx, rect);
      discoverRoots(el, snap.id, ctx);
      if (buffer.length >= opts.chunkSize) await flush();
      node = walker.nextNode() as Element | null;
    }
  }

  await flush();
  const de = doc.documentElement;
  return {
    origin: doc.location?.origin ?? '',
    url: redactUrl(doc.location?.href ?? ''),
    context: 'main',
    viewport: { width: topWin.innerWidth, height: topWin.innerHeight },
    documentScroll: { scrollWidth: de.scrollWidth, clientWidth: de.clientWidth },
    closedShadowRootsScanned,
    excludedSubtrees,
    ...(requested === 'viewport' ? { coversPage: session.coversPage } : {}),
    ...(usedIndex ? { stylesheets: sheetStats } : {}),
    ...(skippedFrames.size > 0 ? { skippedFrames: [...skippedFrames].slice(0, MAX_SKIPPED_FRAMES) } : {}),
  };
}
