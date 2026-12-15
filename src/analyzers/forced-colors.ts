// What the forced-colors check (PLAN §8.7b) found. Pure. Not part of the score: it comes from a run the person starts.
import type { ControlEdge, ForcedColorsResult } from '../types/forced-colors';

export interface ForcedColorsFinding {
  id: string;
  severity: 'warning';
  confidence: 'heuristic';
  title: string;
  explanation: string;
  fix: string;
  path: string;
  tag: string;
  /** What marked the edge before: only a background, or only a shadow. */
  edge: 'fill' | 'shadow';
}

export interface ForcedColorsSummary {
  /** Buttons and fields looked at. */
  controls: number;
  /** Of those, how many have an edge only from a background or a shadow. */
  relyOnColor: number;
  /** How many of those have no edge left with forced colors on. */
  lost: number;
}

export interface ForcedColorsAnalysis {
  findings: ForcedColorsFinding[];
  summary: ForcedColorsSummary;
}

/** Forced colors keeps borders and outlines, and takes away backgrounds and shadows. */
const KEPT: ReadonlySet<ControlEdge> = new Set<ControlEdge>(['border', 'outline']);
const MAX_FINDINGS = 10;

export function analyzeForcedColors(result: ForcedColorsResult): ForcedColorsAnalysis {
  const after = new Map(result.forced.map((c) => [c.path, c] as const));
  const findings: ForcedColorsFinding[] = [];
  const seen = new Set<string>();
  let relyOnColor = 0;
  let lost = 0;
  for (const c of result.normal) {
    if (c.edge !== 'fill' && c.edge !== 'shadow') continue;
    const f = after.get(c.path);
    if (!f || seen.has(c.path)) continue; // not shown any more, or listed twice
    seen.add(c.path);
    relyOnColor++;
    if (KEPT.has(f.edge)) continue;
    lost++;
    if (findings.length >= MAX_FINDINGS) continue;
    findings.push({
      id: `forced-colors-edge-lost::${c.path}`,
      severity: 'warning',
      confidence: 'heuristic',
      title: `A ${c.tag} has no visible edge when forced colors are on`,
      explanation: `Its edge comes only from ${c.edge === 'fill' ? 'a background color' : 'a shadow'}, and forced colors (Windows High Contrast) replaces ${c.edge === 'fill' ? 'backgrounds' : 'shadows'} with the person's own colors, so it can look like plain text. People who use it may not see where to click or type. It may be fine where the label alone makes the purpose clear.`,
      fix: 'Give it a border, or an outline. A border of border: 1px solid transparent costs nothing in the normal view and shows up in forced colors.',
      path: c.path,
      tag: c.tag,
      edge: c.edge,
    });
  }
  return { findings, summary: { controls: result.normal.length, relyOnColor, lost } };
}
