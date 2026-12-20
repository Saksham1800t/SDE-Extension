// The keyboard walk (PLAN §8.6): Tab pressed through the debugger, one stop at a time. Shared by the panel and the service worker.

/** Most stops one walk records. A page with more tab stops than this ends as 'limit'. */
export const MAX_WALK_STOPS = 150;
export const MAX_TABBABLE = 500;

export interface KeyStop {
  index: number;
  tag: string;
  role: string | null;
  /** A short name for the element, already masked. Never the value of a field. */
  label: string;
  /** Where the element is in the page, already masked. Also what tells two stops apart. */
  path: string;
  tabindex: number | null;
  rect: { x: number; y: number; width: number; height: number };
  /** Nothing to see: no size, hidden, or fully transparent. */
  hidden: boolean;
  /** Entirely outside the window even after the browser scrolled it into view. */
  offscreen: boolean;
  /** Of the points sampled across the element that are inside the window, how many show something else on top. */
  coveredPoints: number;
  sampledPoints: number;
  /** A frame: focus went into it, and what happens inside cannot be seen from here. */
  inFrame: boolean;
  /**
   * Whether anything about the element, its parts, its parent, its first children or its next neighbour looks different with focus than
   * without. Absent when it could not be compared (hidden, off screen, in a frame, or the page would not say).
   */
  focusRing?: 'shown' | 'none';
}

/** cycle: focus came back to the first stop. left-page: focus went out of the page and did not come back in. stuck: Tab no longer moved it. limit: stopped at the cap. */
export type WalkEnd = 'cycle' | 'left-page' | 'stuck' | 'limit';

export interface KeyboardWalk {
  stops: KeyStop[];
  ended: WalkEnd;
  /** Where the elements a person could reach with Tab are (as the page's own query finds them), already masked. */
  tabbable: string[];
  /** A dialog or an aria-modal region is open, so focus staying inside it is expected. */
  modalOpen: boolean;
}
