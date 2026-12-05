// Small statistics helpers for the stress suite.

/** Nearest-rank percentile: the smallest value with at least p% of the samples at or below it. */
export function percentile(samples: readonly number[], p: number): number {
  if (samples.length === 0) throw new Error('no samples');
  const sorted = [...samples].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]!;
}

export const p95 = (samples: readonly number[]): number => percentile(samples, 95);
export const round = (n: number, digits = 0): number => Math.round(n * 10 ** digits) / 10 ** digits;

/** Budgets from PLAN §3. One place, so the report and the assertions cannot drift apart. */
export const BUDGETS = {
  nativeScan10kMs: 1500, // P95, collect + analyze, 4x CPU throttle
  axe10kMs: 5000, // P95, whole stage
  // Viewport-first (PLAN §9.1a): the same numbers, but for time to the first results (the viewport request), not for the whole page.
  viewportNative10kMs: 1500, // P95, viewport collect + analyze, 4x CPU throttle
  viewportAxe10kMs: 5000, // P95, the viewport accessibility request
  longTaskMs: 50, // no long task / animation frame above this, caused by the extension
  firstResultsMs: 300,
  cpuThrottle: 4,
} as const;
