import type { AxeMeta, AxeRuleSlice } from '../../types/a11y';
import type { HealthResult } from '../../types/analysis';
import type { RuleConfig, ScoringConfig } from '../../types/config';
import type { LiveDelta } from '../../types/live';
import type { ElementSnapshot, FrameMeta } from '../../types/snapshot';

export type ToWorker =
  | { kind: 'reset' }
  /** The user's settings changed: re-analyse what was scanned with this config. Survives a reset. */
  | { kind: 'config'; config: RuleConfig; scoring?: ScoringConfig }
  | { kind: 'chunk'; frameId: number; elements: ElementSnapshot[]; done: boolean; meta?: FrameMeta }
  /** The top frame finished its viewport pass. `coversPage`: the page was small enough that this already is everything. */
  | { kind: 'viewport-done'; coversPage: boolean }
  | { kind: 'finish'; collectMs: number }
  | { kind: 'axe/begin' }
  /** `phase` tells the two runs of a viewport-first stage apart, so their timings add up instead of overwriting each other. */
  | { kind: 'axe/chunk'; frameId: number; rules: AxeRuleSlice[]; meta?: AxeMeta; phase?: 'viewport' | 'rest' }
  | { kind: 'axe/finish'; unavailable: boolean }
  /** Part of a scanned page changed (PLAN §9.3): merge it into the scan and analyse again. */
  | { kind: 'delta'; frameId: number; delta: LiveDelta };

export type FromWorker = { kind: 'result'; result: HealthResult };
