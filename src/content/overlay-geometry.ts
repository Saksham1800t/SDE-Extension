// Pure geometry and styling helpers for the page overlay, so they are unit-testable without a DOM.
import type { OverlaySeverity } from '../types/messages';
import type { Rect } from '../types/snapshot';

export const SEVERITY_COLORS: Record<OverlaySeverity, string> = {
  critical: '#dc2626',
  warning: '#d97706',
  info: '#2563eb',
};

export const LABEL_MAX_CHARS = 40;
const MIN_BOX_PX = 1;
const LABEL_HEIGHT_PX = 18;

/** The part of `r` inside a viewport of the given size, or null when nothing is visible. */
export function clipBox(r: Rect, viewportWidth: number, viewportHeight: number): Rect | null {
  const x0 = Math.max(0, r.x);
  const y0 = Math.max(0, r.y);
  const x1 = Math.min(viewportWidth, r.x + r.width);
  const y1 = Math.min(viewportHeight, r.y + r.height);
  if (x1 - x0 < MIN_BOX_PX || y1 - y0 < MIN_BOX_PX) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function truncateLabel(label: string, max = LABEL_MAX_CHARS): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1)}…` : clean;
}

/** Put the label above the box unless that would push it off the top of the viewport. */
export function labelPlacement(box: Rect): 'above' | 'inside' {
  return box.y >= LABEL_HEIGHT_PX ? 'above' : 'inside';
}

/** Is `r` (viewport coordinates) fully inside the viewport, with `margin` px to spare? */
export function isInView(r: Rect, viewportWidth: number, viewportHeight: number, margin = 0): boolean {
  return r.x >= margin && r.y >= margin && r.x + r.width <= viewportWidth - margin && r.y + r.height <= viewportHeight - margin;
}

/** Stylesheet for the closed shadow root. It is adopted as a constructable sheet, which page CSP cannot block. */
export const OVERLAY_CSS = `
:host { all: initial; }
.box { position: fixed; box-sizing: border-box; border: 2px solid var(--c); background: color-mix(in srgb, var(--c) 14%, transparent); pointer-events: none; }
.label { position: absolute; left: -2px; padding: 1px 6px; font: 600 11px/16px system-ui, sans-serif; color: #fff; background: var(--c); white-space: nowrap; max-width: 320px; overflow: hidden; text-overflow: ellipsis; }
.label.above { bottom: 100%; }
.label.inside { top: 0; }
`;
