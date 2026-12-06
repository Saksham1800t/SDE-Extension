// PLAN §6.1
export type ContextKind =
  | 'main'
  | 'iframe-same-origin'
  | 'iframe-cross-origin' // scanned only when origin granted
  | 'shadow-open'
  | 'shadow-closed'; // reached via chrome.dom.openOrClosedShadowRoot

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Resolved values only. var() usage is NOT knowable here; see TokenProvenance. */
export interface ComputedStyleSubset {
  color: string;
  backgroundColor: string;
  backgroundImage: string;
  borderColor: string;
  borderWidth: string;
  borderRadius: string;
  boxShadow: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  lineHeight: string;
  textAlign: string;
  padding: string;
  margin: string;
  gap: string;
  display: string;
  overflowX: string;
  overflowY: string;
  textOverflow: string;
  opacity: string;
  cursor: string;
  outline: string;
  backdropFilter: string;
  webkitLineClamp: string; // 'none' or a number
  pointerEvents: string;
  tabIndex?: number;
}

export interface PseudoSnapshot {
  contentKind: 'none' | 'empty' | 'decorative' | 'text'; // 'text' = renders readable characters
  color: string;
  backgroundColor: string;
  rect?: Rect;
}

/** Only captured for elements whose overflow is not `visible`. */
export interface ScrollMetrics {
  scrollWidth: number;
  clientWidth: number;
  scrollHeight: number;
  clientHeight: number;
}

export interface ElementSnapshot {
  id: string; // From element-registry (WeakMap); never written to DOM
  /** Parent in the composed tree: the host for a shadow-root child, the <iframe> for a frame document root. */
  parentId: string | null;
  /** The <iframe> element whose document contains this element; null = the frame's own document. */
  documentId: string | null;
  frameId: number;
  context: ContextKind;
  selector: string; // Redacted, stable-preferring selector (§9.2)
  structuralSignature: string; // Hash of tag + role + child-shape
  sourceHint?: string; // Dev origins only (§10)
  tagName: string;
  role: string | null;
  /** Normalised `type` of an <input> (invalid values resolve to 'text'). */
  inputType?: string;
  accessibleName?: string; // Redacted, ≤ 40 chars, interactive elements only
  rectDoc: Rect;
  rectViewport: Rect;
  visible: boolean;
  positioning: {
    position: string;
    zIndex: string;
    scrollContainerId?: string;
  };
  styles: ComputedStyleSubset;
  pseudo?: { before?: PseudoSnapshot; after?: PseudoSnapshot };
  scroll?: ScrollMetrics;
  childCount: number;
  textLength: number; // Length only; text itself is not collected
  /** Buttons only: whether the element or anything inside it holds text (visually hidden text counts). Lets icon-only buttons be told apart from labelled ones. */
  hasText?: boolean;
}

/** Per-frame facts that are known once a scan of the frame finishes. */
export interface FrameMeta {
  origin: string;
  /** Query string and fragment already removed (redactUrl). */
  url: string;
  context: ContextKind;
  viewport: { width: number; height: number };
  documentScroll: { scrollWidth: number; clientWidth: number };
  closedShadowRootsScanned: number;
  excludedSubtrees: number;
  /** Set by a viewport pass: true when the page was small enough that the pass covered every element (no "rest" pass is needed). */
  coversPage?: boolean;
}

export interface FrameSnapshot extends FrameMeta {
  frameId: number;
  elements: ElementSnapshot[];
}

export interface PageSnapshot {
  url: string; // Query string and fragment stripped
  timestamp: number;
  frames: FrameSnapshot[];
  framesSkipped: Array<{ origin: string; reason: 'not-granted' | 'error' }>;
}
