# Diagnostics (not pass/fail)

`npm run bench:collect` runs everything in this folder against Chromium. These specs print `BENCH` / `PROFILE` / `AXE*` / `ANALYZE` / `TRACE`
lines to show where time goes; none of them asserts a budget (the budgets live in `tests/stress`). They were written for step 17 and kept so the
next person does not have to rebuild them.

| Spec | Shows | Needs |
|---|---|---|
| `breakdown.spec.ts` | the floor cost of each browser API per 10k elements (`getComputedStyle`, shorthands, pseudo-elements, JSON) | nothing |
| `props.spec.ts` | the cost of reading each computed-style property, and cheaper equivalents of the shorthands | nothing |
| `profile.spec.ts` | CPU profile of the content script during a 10k scan | `npx vite build --minify false` first, for readable names |
| `analyze-profile.spec.ts` | CPU profile of `analyze()` on a real 10k snapshot | `npm run build` |
| `longtask-trace.spec.ts` | the longest main-thread tasks of a throttled scan, from a trace | `npm run build` |
| `axe-rules.spec.ts` | axe cost per rule on a big page | nothing |
| `axe-split.spec.ts` | axe total time per rule family (heavy vs the rest) and chunk size | nothing |
| `axe-resulttypes.spec.ts` | whether asking axe for `passes` costs anything | nothing |
| `axe-chunks.spec.ts` | the real extension's axe stage: wall time and longest frame | `npm run build`; `AXE_BENCH_NODES=4000` |

Timings on a loaded laptop vary by up to 2×, even between consecutive runs. Compare medians over several runs, never single numbers.

## axe-cold.spec.ts

Cold first accessibility request after a viewport scan, on four fresh 10k-node pages under a 4x throttle (`COLD` lines: native viewport ms, axe request ms). Used to measure `preloadAxe` (PLAN §9.1a): the axe request took 4.8-5.5 s (mean 5.1) without it and 4.7-4.9 s (mean 4.8) with it.
