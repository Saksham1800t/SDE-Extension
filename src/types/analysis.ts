// Output of the analysis worker.
import type { AxeStage } from './a11y';
import type { AuditReport } from './audit';

/** What an AI prompt may say about an element: structure and styles, never page text. */
export interface PromptElement {
  selector: string; // already redacted
  tagName: string;
  role: string | null;
  sourceHint?: string; // present only on dev origins
  accessibleName?: string; // already redacted and capped at 40 characters
  size: { width: number; height: number };
  styles: Record<string, string>;
}

export interface ScanStats {
  scannedElements: number;
  visibleElements: number;
  framesScanned: number;
  closedShadowRootsScanned: number;
  excludedSubtrees: number;
}

/**
 * How much of the page the native results describe. 'viewport': what is on screen (plus its ancestors); the rest is still being scanned,
 * so page-wide findings (component groups, the palette, overflow) are preliminary. 'full': every element. Absent before the first chunk.
 */
export type Coverage = 'pending' | 'viewport' | 'full';

export interface HealthResult {
  partial: boolean; // true while the scan is still streaming in
  coverage?: Coverage;
  report: AuditReport;
  /** Elements referenced by issues and component outliers, for building prompts. Keyed by element id. */
  promptElements: Record<string, PromptElement>;
  /** pending/running: accessibility results are still arriving and the score is provisional. */
  a11yStatus: AxeStage['status'];
  stats: ScanStats;
}
