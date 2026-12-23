// The page overlay: draws boxes around the elements an issue is about (PLAN §5.1).
// It is the ONLY node this extension ever adds to a page (RULES.md rule 2). It lives in a closed
// shadow root with its own CSS, is removed completely on clear, and is excluded from scans by identity.
import type { OverlayItem } from '../types/messages';
import type { Rect } from '../types/snapshot';
import type { ElementRegistry } from './element-registry';
import { registerOverlayHost } from './exclusions';
import { clipBox, isInView, labelPlacement, OVERLAY_CSS, SEVERITY_COLORS, truncateLabel } from './overlay-geometry';

export const OVERLAY_TAG = 'ui-lint-overlay';
const HOST_TAG = OVERLAY_TAG;
const REFRESH_MS = 500; // catches layout shifts that fire no scroll or resize event

export interface OverlayBoxState {
  elementId: string;
  label: string;
  severity: OverlayItem['severity'];
  /** Viewport coordinates of the target, before clipping. */
  rect: Rect;
  /** Where the outline is actually drawn (clipped to the viewport); null while hidden. */
  drawn: Rect | null;
  /** Computed border width of the outline: proves the shadow stylesheet applied, even under a strict page CSP. */
  borderWidth: string;
}

interface Target {
  item: OverlayItem;
  el: Element;
  box: HTMLElement | null;
}

/** Viewport rect of an element, including the offset of every same-origin iframe around it. */
export function viewportRect(el: Element): Rect {
  const r = el.getBoundingClientRect();
  let x = r.left;
  let y = r.top;
  let frame: Element | null = el.ownerDocument.defaultView?.frameElement ?? null;
  while (frame) {
    const fr = frame.getBoundingClientRect();
    x += fr.left + frame.clientLeft;
    y += fr.top + frame.clientTop;
    frame = frame.ownerDocument.defaultView?.frameElement ?? null;
  }
  return { x, y, width: r.width, height: r.height };
}

/** Is `el` laid out against the viewport (fixed) rather than the page? Scrolling would not bring it into view. */
function isInFixedContext(el: Element): boolean {
  for (let n: Element | null = el; n; ) {
    if (n.ownerDocument.defaultView?.getComputedStyle(n).position === 'fixed') return true;
    const parent: Element | null = n.parentElement;
    n = parent ?? ((n.getRootNode() as ShadowRoot).host ?? null);
  }
  return false;
}

export function createOverlay(doc: Document, registry: ElementRegistry<Element>) {
  const win = doc.defaultView;
  let host: HTMLElement | null = null;
  let root: ShadowRoot | null = null;
  let targets: Target[] = [];
  let raf = 0;
  let timer: ReturnType<typeof setInterval> | null = null;

  const ensureHost = (): ShadowRoot => {
    if (host && root) {
      if (!host.isConnected) doc.documentElement.appendChild(host); // the page tore it out; put it back
      return root;
    }
    host = doc.createElement(HOST_TAG);
    registerOverlayHost(host); // by identity, so a page cannot spoof or hide from it by naming an element alike
    host.style.cssText = 'all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;';
    root = host.attachShadow({ mode: 'closed' });
    // A constructable sheet is not subject to the page's style-src CSP, unlike an inline <style>.
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(OVERLAY_CSS);
    root.adoptedStyleSheets = [sheet];
    doc.documentElement.appendChild(host);
    return root;
  };

  const render = (): void => {
    raf = 0;
    if (!win || !root) return;
    for (const t of targets) {
      if (!t.box) continue;
      const clipped = t.el.isConnected ? clipBox(viewportRect(t.el), win.innerWidth, win.innerHeight) : null;
      if (!clipped) {
        t.box.style.display = 'none';
        continue;
      }
      const s = t.box.style;
      s.display = 'block';
      s.left = `${clipped.x}px`;
      s.top = `${clipped.y}px`;
      s.width = `${clipped.width}px`;
      s.height = `${clipped.height}px`;
      t.box.firstElementChild?.setAttribute('class', `label ${labelPlacement(clipped)}`);
    }
  };

  const schedule = (): void => {
    if (!raf && win) raf = win.requestAnimationFrame(render);
  };

  const onTick = (): void => {
    if (host && !host.isConnected) doc.documentElement.appendChild(host);
    schedule();
  };

  const stopListening = (): void => {
    win?.removeEventListener('scroll', schedule, true);
    win?.removeEventListener('resize', schedule);
    if (timer) clearInterval(timer);
    if (raf) win?.cancelAnimationFrame(raf);
    timer = null;
    raf = 0;
  };

  const clear = (): void => {
    stopListening();
    host?.remove(); // leaves the page exactly as it was
    host = null;
    root = null;
    targets = [];
  };

  const show = (items: readonly OverlayItem[], scroll: boolean): void => {
    clear();
    if (!win) return;
    const resolved: Target[] = [];
    for (const item of items) {
      const el = registry.lookup(item.elementId);
      if (el?.isConnected) resolved.push({ item, el, box: null }); // a registry only holds this frame's own elements
    }
    // Every frame gets every message; only the frame that owns these elements draws anything.
    if (resolved.length === 0) return;

    const shadow = ensureHost();
    for (const t of resolved) {
      const box = doc.createElement('div');
      box.className = 'box';
      box.style.setProperty('--c', SEVERITY_COLORS[t.item.severity]);
      const label = doc.createElement('div');
      label.textContent = truncateLabel(t.item.label); // textContent: labels are data, never markup
      box.appendChild(label);
      shadow.appendChild(box);
      t.box = box;
    }
    targets = resolved;

    const first = resolved[0]!.el;
    if (scroll && !isInFixedContext(first) && !isInView(viewportRect(first), win.innerWidth, win.innerHeight)) {
      // Centre vertically, but never jump sideways: centring a 2000px-wide culprit would scroll the page horizontally.
      first.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }
    win.addEventListener('scroll', schedule, { capture: true, passive: true });
    win.addEventListener('resize', schedule, { passive: true });
    timer = setInterval(onTick, REFRESH_MS);
    render();
  };

  /** For diagnostics and tests: what is drawn right now. */
  const state = (): OverlayBoxState[] =>
    targets.map((t) => {
      const s = t.box?.style;
      const visible = !!s && s.display !== 'none';
      return {
        elementId: t.item.elementId,
        label: truncateLabel(t.item.label),
        severity: t.item.severity,
        rect: viewportRect(t.el),
        drawn: visible ? { x: parseFloat(s.left), y: parseFloat(s.top), width: parseFloat(s.width), height: parseFloat(s.height) } : null,
        borderWidth: t.box && win ? win.getComputedStyle(t.box).borderTopWidth : '',
      };
    });

  return { show, clear, state };
}

export type Overlay = ReturnType<typeof createOverlay>;
