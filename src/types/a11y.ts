// What the content script sends back from an axe-core run. Deliberately small and free of page text:
// no HTML snippets, no failure messages. Elements are referred to by registry id only.

export type AxeImpact = 'minor' | 'moderate' | 'serious' | 'critical' | null;

export interface AxeContrastData {
  ratio: number; // measured
  expected: number; // required (4.5 normal, 3 large)
  fg: string;
  bg: string;
  fontSize: string;
  fontWeight: string;
}

export interface AxeNodeSlice {
  elementId: string;
  contrast?: AxeContrastData;
  /** axe's messageKey for an incomplete result (e.g. bgImage, bgGradient, bgOverlap). */
  reason?: string;
}

export interface AxeRuleSlice {
  ruleId: string;
  kind: 'violation' | 'incomplete' | 'pass'; // 'pass' carries no nodes: it only proves the rule was applicable
  impact: AxeImpact;
  help: string;
  description: string;
  helpUrl: string;
  tags: string[];
  nodes: AxeNodeSlice[];
}

export interface AxeMeta {
  axeMs: number;
  elementsChecked: number;
  /** Containers too big for one chunk; they were checked on their own, without their children. */
  containerPasses: number;
}

/** Everything the analyzers need to know about the axe stage so far. */
export interface AxeStage {
  status: 'pending' | 'running' | 'done' | 'unavailable';
  frames: Array<{ frameId: number; rules: AxeRuleSlice[] }>;
  elementsChecked: number;
  axeMs: number;
}

export const EMPTY_AXE_STAGE: AxeStage = { status: 'pending', frames: [], elementsChecked: 0, axeMs: 0 };

/** Rules that need the whole document (landmarks, title, lang...). They run once, not per chunk. */
export const PAGE_LEVEL_RULES = [
  'document-title', 'html-has-lang', 'html-lang-valid', 'html-xml-lang-mismatch', 'bypass', 'meta-viewport', 'meta-viewport-large', 'meta-refresh',
  'landmark-one-main', 'landmark-unique', 'landmark-no-duplicate-banner', 'landmark-no-duplicate-contentinfo', 'landmark-no-duplicate-main',
  'landmark-banner-is-top-level', 'landmark-contentinfo-is-top-level', 'landmark-main-is-top-level', 'landmark-complementary-is-top-level',
  'page-has-heading-one', 'region', 'heading-order', 'duplicate-id', 'duplicate-id-active', 'duplicate-id-aria', 'skip-link',
];
