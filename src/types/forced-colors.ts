// The forced-colors check (PLAN §8.7b): how the controls on the page look with the browser's own colors forced on, as in Windows
// High Contrast. Shared by the panel and the service worker.

/** Most controls read from the page in each pass. */
export const MAX_FORCED_CONTROLS = 80;

/** What marks a control's edge: a border, an outline, only a shadow, only a background, or nothing at all. */
export type ControlEdge = 'border' | 'outline' | 'shadow' | 'fill' | 'none';

export const CONTROL_EDGES: readonly ControlEdge[] = ['border', 'outline', 'shadow', 'fill', 'none'];

export interface ForcedControl {
  /** Where the control is in the page (masked). */
  path: string;
  /** The element, and the input type when it has one, such as "button" or "input[text]". */
  tag: string;
  edge: ControlEdge;
}

export interface ForcedColorsResult {
  /** The controls with the page as it is. */
  normal: ForcedControl[];
  /** The same controls with "forced-colors: active" asked for. */
  forced: ForcedControl[];
}
