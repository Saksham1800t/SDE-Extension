// Interaction states (PLAN §8.7c): what an element looks like at rest, hovered, keyboard-focused and pressed, read through the debugger.
// Shared by the panel and the service worker.

export const PROBE_STATES = ['hover', 'focus-visible', 'active'] as const;
export type ProbeState = (typeof PROBE_STATES)[number];

/** Most elements one probe covers: each costs a handful of debugger commands. */
export const MAX_PROBE_TARGETS = 40;

/** One element to look at: where it is, and which group of similar elements it belongs to. */
export interface StateTarget {
  elementId: string;
  selector: string;
  /** The component group (cluster id), so a missing change can be judged against the others of its kind. */
  group: string;
  /** What kind of component it is, for wording ("button", "input"). */
  kind: string;
  /** The element draws its own text, so its own color and background say how readable that text is. */
  ownText?: boolean;
}

/** What decides whether the element's text can be read in one state. */
export interface TextLook {
  color: string;
  background: string;
  /** A background image, filter or transparency is involved, so the two colors alone do not say what is seen. */
  unclear: boolean;
}

export interface StateProbe extends StateTarget {
  /** Disabled elements are not expected to react. */
  disabled: boolean;
  /** Which visual properties differ from the resting look (hover, focus) or from the hovered look (pressed). Empty: no visible change. */
  changes: Record<ProbeState, string[]>;
  /** The look at rest, the visual properties joined into one string, so a disabled element can be compared with the enabled ones of its group. */
  look?: string;
  /** Only for elements that draw their own text. */
  text?: { fontSizePx: number; fontWeight: number; looks: Record<'rest' | ProbeState, TextLook> };
}

export interface StateProbeResult {
  probes: StateProbe[];
  /** Targets that could not be matched to exactly one element in the page's own document (other frames, shadow trees, masked selectors). */
  unresolved: number;
}
