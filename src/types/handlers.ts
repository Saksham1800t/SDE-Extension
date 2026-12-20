// The key-handler check (PLAN §8.6): which event listeners sit on custom controls and above them. Shared by the panel and the
// service worker.

/** Most controls looked at in one run. */
export const MAX_HANDLER_TARGETS = 60;

export const HANDLER_ROLES = ['button', 'link', 'checkbox', 'switch'] as const;
export type HandlerRole = (typeof HANDLER_ROLES)[number];

export interface HandlerTarget {
  /** Where the control is in the page (masked). */
  path: string;
  tag: string;
  role: HandlerRole;
  /** Listeners on the control itself. */
  ownClick: boolean;
  ownKey: boolean;
  /** Listeners on something above it, up to the window. */
  aboveClick: boolean;
  aboveKey: boolean;
}

export interface HandlerProbeResult {
  targets: HandlerTarget[];
}
