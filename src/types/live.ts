// Incremental rescans (PLAN §9.3): what a page sends after it changes.
import type { AxeRuleSlice } from './a11y';
import type { ElementSnapshot, FrameMeta } from './snapshot';

/** The range of the wait after the last change before looking again (`RuleConfig.mutationDebounceMs` holds the default). */
export const DEBOUNCE_MIN_MS = 150;
export const DEBOUNCE_MAX_MS = 2000;

/** An element that did not change itself but is somewhere else now, or has become hidden or shown. */
export interface MovedElement {
  id: string;
  /** Viewport coordinates, as in a snapshot, and the scroll offset of its document. */
  x: number;
  y: number;
  width: number;
  height: number;
  scrollX: number;
  scrollY: number;
  visible: boolean;
}

export interface LiveDelta {
  /** Ids of the elements whose whole subtree was read again. Everything previously known under them is replaced. */
  replaced: string[];
  /** Ids that are no longer on the page. */
  gone: string[];
  /** The new snapshots: the replaced subtrees, and the ancestors of each, read on their own. */
  elements: ElementSnapshot[];
  moved: MovedElement[];
  documentScroll: FrameMeta['documentScroll'];
  viewport: FrameMeta['viewport'];
  /** Accessibility results for the replaced subtrees and, afresh, for the whole-document rules. Absent when axe did not run. */
  axe?: AxeRuleSlice[];
}
