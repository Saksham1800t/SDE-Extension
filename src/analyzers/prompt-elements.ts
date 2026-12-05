// Picks the few elements a prompt needs to describe, with only the style properties that matter.
// Pure. Page text is never included: the accessible name, where present, is already redacted and capped.
import type { PromptElement } from '../types/analysis';
import type { AuditIssue, ComponentCluster } from '../types/audit';
import type { RuleConfig } from '../types/config';
import type { ElementSnapshot } from '../types/snapshot';

/** The computed-style subset a prompt carries (PLAN §11.2). */
export const PROMPT_STYLE_KEYS = [
  'display', 'color', 'backgroundColor', 'fontSize', 'fontWeight', 'lineHeight', 'padding', 'margin', 'borderRadius', 'overflowX',
] as const;

function toPromptElement(e: ElementSnapshot): PromptElement {
  const styles: Record<string, string> = { position: e.positioning.position }; // position is not part of the style subset
  for (const k of PROMPT_STYLE_KEYS) styles[k] = e.styles[k];
  return {
    selector: e.selector,
    tagName: e.tagName,
    role: e.role,
    ...(e.sourceHint ? { sourceHint: e.sourceHint } : {}),
    ...(e.accessibleName ? { accessibleName: e.accessibleName } : {}),
    size: { width: Math.round(e.rectDoc.width), height: Math.round(e.rectDoc.height) },
    styles,
  };
}

export function collectPromptElements(
  issues: readonly AuditIssue[],
  clusters: readonly ComponentCluster[],
  elements: readonly ElementSnapshot[],
  cfg: RuleConfig,
): Record<string, PromptElement> {
  const wanted = new Set<string>();
  for (const i of issues) for (const id of i.elementIds.slice(0, cfg.promptElementsPerIssue)) wanted.add(id);
  for (const c of clusters) for (const o of c.outliers.slice(0, cfg.promptClusterOutliers)) wanted.add(o.elementId);
  const out: Record<string, PromptElement> = {};
  for (const e of elements) if (wanted.has(e.id)) out[e.id] = toPromptElement(e);
  return out;
}
