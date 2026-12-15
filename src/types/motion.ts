// The reduced-motion check (PLAN §8.7b): what keeps moving on the page, with and without "reduce motion" asked for. Shared by the
// panel and the service worker.

/** Most animations read from the page in each pass. */
export const MAX_MOTION_ITEMS = 60;

export interface MotionItem {
  /** Where the animated element is in the page (masked). */
  path: string;
  kind: 'css-animation' | 'css-transition' | 'script';
  /** The animation's name, or the property a transition is on. */
  name: string;
  /** It never ends by itself. */
  infinite: boolean;
  /** How long it runs in all, in milliseconds (0 when infinite). */
  durationMs: number;
}

export interface MotionProbeResult {
  /** Running with the page as it is. */
  before: MotionItem[];
  /** Running with "prefers-reduced-motion: reduce" asked for. */
  after: MotionItem[];
}
