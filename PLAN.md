# PLAN.md — SDE-Deslop: Design System Linter (Zero-Cost Chrome/Edge DevTools Extension)

> **Revision 3.** Revision 2 fixed the feasibility gaps in v1: how token provenance is detected, the permission model, closed Shadow DOM, cross-origin frames, the contrast engine, keyboard testing safety, scoring math, and scope. Revision 3 fixes the Chrome version floor, the axe-core coverage and performance gaps, and the mapping from CDP nodes to elements. It also limits the scope of cascade resolution, defines `DiscoveredPatterns`, adds auditing of interaction states and dark mode, and sets a realistic MVP timeline. Section 16 lists every change. Build instructions and hard rules are in `RULES.md`.

---

## 1. Product Overview

A **Manifest V3 DevTools extension** for Chrome and Edge. It audits live rendered web apps for:

- design-token drift
- component inconsistency
- accessibility failures
- responsive layout breakage
- "AI slop" UI patterns

Every scan produces a **Design System Health Report**, so even a clean site gets useful output.

### 1.1 Positioning: why this exists

| Tool | What it does well | Gap this product fills |
|---|---|---|
| axe DevTools / Lighthouse | Accessibility rules, performance | No design-system discovery, no component consistency |
| VisBug | Visual inspection and editing | No auditing, scoring, or reporting |
| Project Wallace / CSS Stats | Stylesheet statistics | Analyzes source CSS, not the rendered result; knows nothing about components |
| Polypane | Multi-viewport, accessibility | Paid standalone browser, no AI fix loop |

**Differentiation (in priority order):**
1. **Discovery.** Infers the *implied* design system (palette, spacing rhythm, type scale, radii, component variants) from the rendered page.
2. **Component consistency.** Clusters buttons, inputs, cards and badges and reports outliers with property-level diffs, worst cluster first.
3. **Closed fix loop.** Produces a redacted, reviewed prompt for the developer's own AI tool, then re-audits after hot reload to verify the fix.

Accessibility is **table stakes, not a differentiator**. It is built on **axe-core** rather than reinvented, and engineering effort goes to pillars 1–3.

---

## 2. Non-Negotiable Constraints

1. **Zero backend, zero recurring cost.** Everything runs client-side. No servers, no telemetry, no analytics.
2. **Deterministic first, AI optional.** Every audit runs offline without AI. AI only drafts fixes.
3. **Honest about uncertainty.**
   - Every finding carries a confidence level.
   - Checks that cannot be decided return `needs-review` and are not guessed. `needs-review` items never affect the score.
4. **Privacy by construction.**
   - Payloads contain structure and styles, never page copy by default.
   - Redaction is best-effort, so **every outbound payload passes through a mandatory, editable review screen**.
5. **Non-invasive.**
   - The extension never writes attributes, classes or styles to the host DOM. The only exception is the overlay host element, which is excluded from all scans.
   - It never activates page controls without explicit, per-run user consent (see §8.6).
6. **Least privilege.** Host access is granted per origin at runtime. `debugger` is optional and only used for features that need it.

---

## 3. Success Metrics (the product is "done" against these)

| Metric | Target | How it is measured |
|---|---|---|
| Precision, `definite` findings | ≥ 98% | Manual labeling on the eval corpus (§12.3) |
| Precision, `likely` findings | ≥ 85% | Same |
| Precision, `heuristic` findings | ≥ 60% | Same; muted by default if below |
| Recall on seeded-defect fixtures | ≥ 90% | Automated, CI |
| Time to first results (progressive) | < 300 ms | Playwright perf trace |
| Native results for the first screen (viewport request: collect + analyze), 10k nodes, mid-tier laptop (4× CPU throttle in CI) | P95 < 1.5 s | Stress suite (§9.1a) |
| axe-core results for the first screen (viewport request, runs separately), 10k nodes, same | P95 < 5 s, warm | Stress suite (§9.1a) |
| Whole page (every request), 10k nodes, same | informational: no gate; the user sees results long before | Stress suite metrics |
| Long task caused by the extension | none > 50 ms, **except** one axe run of a dense page (see measurements) | Long Animation Frames API in fixture |
| Main-thread blocking during the native scan | No long task > 50 ms caused by the extension | Long Animation Frames API in fixture |
| Incremental rescan per dirty batch | < 50 ms | Stress suite (mutation-heavy SPA) |
| Unreviewed payload sends | 0 (enforced by type system and test) | Unit and E2E |

---

### Measured against these budgets (steps 15 and 17, v0.1 as built)

Measured with `npm run test:stress` and `npm run eval` on a Windows laptop with little free RAM. **Timings on this machine vary by up to 2× between consecutive runs** (ten-thousand-node collection came out at 1.3 s and 2.7 s in the same five-run batch), so medians and best runs are reported next to P95, and no figure below should be read to better than about ±25%. The 4× CPU throttle is Chrome DevTools' (`Emulation.setCPUThrottlingRate`). Collection is timed inside the panel from `scan/start` to the last chunk; analysis is timed in Node and multiplied by the throttle.

| Budget | Target | Measured | Status |
|---|---|---|---|
| Time to first results (1k nodes) | < 300 ms | warm median ≈ 190–210 ms; the first (cold) scan of a session 260–389 ms | met when warm, **not** when cold |
| **Viewport-first (step 18):** native results for the first screen, 10k nodes, 4× throttle, P95 (viewport collect + analyze) | < 1.5 s | median ≈ 0.16–0.20 s, best ≈ 0.08–0.17 s, P95 ≈ 0.20–0.23 s; 188 elements reported (collect ≈ 0.15–0.2 s, analyze ≈ 8–13 ms scaled) | **met** |
| **Viewport-first:** axe results for the first screen, 10k nodes, 4× throttle, P95, warm | < 5 s | warm median ≈ 3.6–3.7 s, best ≈ 3.0–3.5 s, P95 ≈ 3.8 s; ≈ 200 elements checked. The first request after a page load also loads axe-core: 4.8–5.5 s (mean 5.1) without preloading, 4.7–4.9 s (mean 4.8) with it, on four fresh pages each (`tests/bench/axe-cold.spec.ts`) | met warm; met cold by a narrow margin (≈ 0.1–0.3 s) |
| Whole page, 10k nodes, 4× throttle (informational) | none | native collect for both requests ≈ 1.5–2.7 s (the walk costs ≈ 40 ms more than one pass); axe for the whole page still takes tens of seconds | no gate |
| Native scan, 10k nodes, 4× throttle, P95 (collect + analyze), **single pass, before viewport-first** | < 1.5 s | P95 ≈ 2.5–3.0 s, median ≈ 2.3–2.6 s, best run ≈ 1.6–2.2 s across batches (collect median ≈ 2.1–2.3 s, analyze ≈ 0.25–0.35 s scaled; was 0.45–0.58 s before step 17) | **not met** |
| Native scan, 5k nodes, same | no target | P95 ≈ 1.46 s | n/a |
| Long animation frame caused by the extension during a scan | ≤ 50 ms | 0–165 ms in some runs, with no script attributed; a trace of a throttled 10k scan found no main-thread task over 30 ms (longest: a 21 ms scavenge), so these frames are not reproducible and may be this machine | **not met / unexplained** |
| axe stage for the **whole** page, 10k nodes, 4× throttle, P95, single request, **before viewport-first** | < 5 s | did not finish within 45 s (4k dense nodes take 4–5 s **unthrottled**) | **not met**, no longer a gate (superseded by the viewport row) |
| One axe run of a dense page blocks the main thread | ≤ 50 ms | the viewport request is one `axe.run` over ≈ 200 elements: ≈ 1.0 s unthrottled, ≈ 3.7 s at 4×, nearly all of it axe's fixed per-run cost of rebuilding the whole page's tree | **not met** (axe internals) |
| Incremental rescan per dirty batch | < 50 ms | one-element change, unthrottled: ≈ 17 ms of collection on 1,400 elements and ≈ 60 ms on 5,000; accessibility (pages up to 1,500 elements) adds 150–380 ms (Revision 3.32) | **not met** on large pages or with accessibility; not measured at 4× throttle |
| Dashboard changing 100 nodes/s | scan completes, no long frame | scans ≈ 750 elements, no long frame | met |
| Virtualized list while scanned and checked | no stall | ≈ 34–55 fps at 4× throttle | met (no stall) |

Findings behind the misses:

- **Collection has a floor the budget sits under.** Without any extension code, reading the 25 computed-style properties, the two pseudo-element lookups, geometry and visibility for 10k elements costs about 360 ms unthrottled (styles ≈ 230, pseudo-elements ≈ 70, geometry ≈ 30), i.e. ≈ 1.4 s at 4× before the extension does anything else. The whole native budget at 4× is 1.5 s for collection **and** analysis, so no amount of tuning our own code reaches it while every property is read for every element. A CPU profile of the real scan (≈ 490 ms unthrottled per 10k) splits into style reads ≈ 28%, the main loop and snapshot allocation ≈ 17%, `sendMessage` ≈ 6%, geometry, pseudo-elements and the closed-shadow probe ≈ 4–5% each; nothing else is above 3%. No single style property dominates (the expensive ones are the shorthands: `borderRadius`, `outline`, `borderColor`, `padding`, about 7–10 ms per 10k each).
- **Step 17 wins that are real:**
  - `analyze()` for 10k elements fell from ≈ 0.45–0.58 s to ≈ 0.25–0.3 s scaled, by memoising the pure parsers (`parsePx`, `parsePxList`, `splitTopLevel`, colour parsing) by string: a page has a few dozen distinct style strings repeated across thousands of elements.
  - Exclusions are evaluated with one `querySelectorAll` per root instead of `el.matches(<35 selectors>)` per element (the `matches` hotspot disappears from the profile; ≈ 8 ms per 10k).
  - The scan loop no longer allocates a children iterator or looks up the window per element.
  - Collection time itself did not move measurably: the gains are under the machine's run-to-run noise.
- **Considered and not done.** (a) Skipping pseudo-element lookups by pre-scanning stylesheets for `::before`/`::after` rules would save ≈ 4%, but cross-origin stylesheets (common CDN CSS) cannot be read, which forces the full lookup on many real pages. (b) Dropping the properties no analyzer reads yet would save ≈ 3% but `discovery.ts` reads `borderColor` and v0.2 rules need `boxShadow`, `cursor` and `outline`. (c) Interning identical style sets across the wire would shrink messages and GC (a 10k page has about 11 distinct sets) but touches the snapshot contract, the messages and every consumer, for a few percent.
- **What would meet the native budget** (each a product decision, none done): read styles only for elements that can matter (text, controls, painted boxes, scrollers) and give the rest defaults the analyzers ignore; or scan only what is near the viewport first and the rest on idle; or revise the budget to what the work costs (collection plus analysis ≈ 0.6 s per 10k elements unthrottled, so ≈ 2.4 s at 4×).
- **The messaging pipeline is not the bottleneck.** All 10k elements reach the panel about 0.5 s after the scan starts.
- **axe-core: the time is inside `axe.run`, in three rules.** Timing the extension's axe stage on 4k nodes shows `axe.run` is ≈ 97% of it; converting results, messaging and yielding together are under 50 ms. Run one rule at a time on a 4k dense page, `target-size` (≈ 1.3 s), `link-in-text-block` (≈ 0.7 s) and `color-contrast` (≈ 0.5 s) are ≈ 75% of the cost of everything we enable; the median rule costs ≈ 30 ms, which is axe's fixed cost per run (building the page tree and selector data, which every `axe.run` repeats for the whole page whatever the `include`). `color-contrast-enhanced` is not enabled. This corrects the step 15 note that no rule dominates.
- **Chunk size is a trade-off with an optimum.** Total time is U-shaped in the chunk size (4k nodes, extension, one back-to-back comparison): 100 → 11–12 s, 200 → 7–8 s, 400 → 5.0–5.4 s, 600 → 4.2–4.7 s, 800 → 4.1–4.8 s, 1500 → 5.9–6.9 s, 5000 → 9–10 s. Small chunks pay the per-run fixed cost many times, large ones pay axe's superlinear cost inside one run. `axeChunkSize` is now 600 (was 400), worth about 10–15% on that comparison; the longest main-thread block per run grows slightly (≈ 0.6 → 0.7 s unthrottled). Any axe run of a dense page blocks the page's main thread for hundreds of milliseconds, so "no long task over 50 ms" cannot be met by chunking: a single run cannot be made shorter than axe's own fixed cost. In a plain page (no extension) the same rules were faster than in the extension's isolated world; that comparison is within the noise and is not relied on.
- **axe cannot meet 5 s at 10k under 4× on dense pages.** 5 s at 4× is ≈ 1.25 s unthrottled; axe needs ≈ 4–5 s for 4k dense nodes. Meeting it would need either fewer rules (dropping the three heavy ones removes ≈ 75%), a smaller scope (viewport first), or a different budget. A realistic page of 1–3k nodes takes ≈ 1–3 s.
- Measurement pitfalls found along the way: returning a 10 MB snapshot through Playwright's `evaluate` is far slower than the extension (it made the first numbers 5× too high), and a hidden tab has its timers and frames throttled, so the measured page must be in the foreground.

**What viewport-first changes, and what it does not.** The two budgets that could not be met by tuning now apply to the *first results*, not to the whole page. The whole-page time is not faster (the extra walk costs ≈ 40 ms per 10k elements) and is no longer a gate; people see the first screen's findings, marked preliminary, while the rest streams in. Still unmet: the long task of one axe run (a single run cannot be shorter than axe's fixed cost), the cold first accessibility request (≈ 4.7–4.9 s, within noise of the budget, because axe-core loads on demand), and the unexplained 70–165 ms animation frames during native scans on this machine.

### Eval corpus status (PLAN §13.3)

`tests/eval/corpus/` holds **20 synthetic pages** (marketing, dashboard, e-commerce, docs, blog, auth form, pricing, AI-generated landing, portfolio, news, mobile, settings form, web components, embeds, a clean design-system page, a card and badge gallery, a kanban board, two pages scanned with a design-token set, one with seeded token defects and one clean, and a page of custom widgets for the keyboard rules) authored with a known ground truth and labelled by **one reviewer**. That is a regression suite, **not** the §13.3 corpus: it has no real sites and no second reviewer, so its precision figures say nothing about real-world precision.

Result at 19 sites (Revision 3.10): 37 findings, 1 false positive, 28 of 30 seeded defects found (93.3%), gate PASS; the new rules' figures are in Revision 3.10. Result at step 15 (the first 15 sites): 21 findings, 0 false positives (definite 12/12, likely 8/8, heuristic 1/1), 21 of 23 seeded defects found (91.3%). The two misses are placeholder-only inputs: axe-core accepts a placeholder as an accessible name and SDE-Deslop inherits that. Bait pages (a wide banner inside its own scroller, a gradient headline, a clean design system) produced no failing findings. The §13.3 release gate on real sites is **not met** because it has not been run.

## 4. Tech Stack

| Concern | Choice | Notes |
|---|---|---|
| Extension | Manifest V3, `minimum_chrome_version: "129"` | 129 is the first version with `scheduler.yield()`. Tested on Chrome stable/beta and Edge stable. `utils/yield.ts` still falls back to `MessageChannel` defensively |
| Build | Vite + `@crxjs/vite-plugin` + TypeScript (strict) | Content script injected dynamically via CRXJS `?script` import |
| Panel UI | React 19 + Tailwind (panel only) | |
| Page overlay | Custom element `<ui-lint-overlay>` with closed shadow root | Excluded from scans by identity, not by attribute |
| Accessibility engine | **axe-core** (MPL-2.0) | Contrast (incl. large-text and background resolution), target-size, ARIA, names, roles |
| Color math | `culori` | CIEDE2000 ΔE for palette clustering and token matching |
| APCA | `apca-w3` | **Advisory only, unscored.** Review the license before v0.2 and drop it if incompatible |
| Testing | Vitest (analyzers), Playwright with unpacked extension (E2E, perf), labeled eval corpus | |

---

## 5. Architecture

### 5.1 Contexts and messaging

```
DevTools panel (React)  ──port──▶  Service worker  ──tabs.sendMessage(frameId)──▶  Content script (every frame)
        ▲                               │                                               │
        │                               ├── chrome.debugger (optional CDP features)      ├── scanner / collectors
        │                               ├── AI fetch (BYOK, local LLMs)                  └── overlay
        └── chrome-ai.ts (LanguageModel, window context)
```

- The panel gets `tabId` from `chrome.devtools.inspectedWindow.tabId`.
- Once an origin is granted, the service worker registers a **dynamic content script** with `chrome.scripting.registerContentScripts` (`allFrames: true`, `persistAcrossSessions: true`). It injects automatically on reload and navigation within that origin.
- Results from each frame carry `frameId` and are merged in the service worker. Cross-origin frames are scanned when their origin is also granted. The panel offers a one-click grant for each discovered frame origin.
- All messages use a typed discriminated union (`types/messages.ts`) and are validated at runtime with a tiny schema guard. Messages that don't validate are dropped.

### 5.2 Pipeline

```
collect (content, time-sliced)  →  snapshot (serializable)  →  analyze (pure, in panel worker)  →  score  →  render
```

- **Collectors** are the only code that touches the DOM. They run in chunks under `scheduler.yield()` / `requestIdleCallback`, with an 8 ms slice budget.
- **Analyzers** are pure functions of `PageSnapshot`. They run in a **Web Worker inside the panel**, so they never compete with the inspected page's main thread.
- **axe-core is a separate, streamed stage.** It runs after the native results are on screen, in subtree chunks (`axe.run({ include: [chunk] })`, with a yield between chunks), with exclusions applied. Its results are normalized into `AuditIssue`. The Health Report never waits for axe.

### 5.3 Repository structure

```
sde-deslop/
├── manifest.json
├── vite.config.ts
├── package.json
├── tsconfig.json
├── docs/
│   ├── PRIVACY.md                 # Store-facing privacy policy (no data collected)
│   ├── PERMISSIONS.md             # Per-permission justification for store review
│   └── LOCAL_LLM_SETUP.md         # OLLAMA_ORIGINS / LM Studio CORS instructions
├── packages/
│   └── vite-plugin/               # @ui-lint/vite-plugin (dev-only source hints)
└── src/
    ├── types/
    │   ├── snapshot.ts            # PageSnapshot, ElementSnapshot, FrameSnapshot
    │   ├── audit.ts               # AuditIssue, AuditReport, ComponentCluster, Confidence
    │   ├── tokens.ts              # TokenSet, DiscoveredPatterns, TokenProvenance
    │   ├── config.ts              # RuleConfig, ScoringConfig, Exclusions, Baseline
    │   └── messages.ts            # Typed message union + runtime guards
    ├── background/
    │   ├── service-worker.ts      # Router, permission flow, dynamic script registration, frame merge
    │   ├── cdp.ts                 # Debugger session manager (attach / detach-in-finally / conflict detection)
    │   ├── stylesheet-fetch.ts    # Fetches cross-origin CSS text for granted origins (token provenance)
    │   └── ai-providers.ts        # OpenAI, Anthropic, Gemini, OpenRouter, Ollama, LM Studio adapters
    ├── content/
    │   ├── index.ts               # Entry, port handling, MutationObserver (dirty-subtree tracking)
    │   ├── element-registry.ts    # WeakMap<Element, id> + WeakRef reverse map; never touches the DOM
    │   ├── scanner.ts             # Time-sliced walker: open + closed shadow roots, frames, pseudo-elements
    │   ├── stylesheet-index.ts    # CSSOM + adoptedStyleSheets index: declarations using var() vs literals
    │   ├── axe-runner.ts          # Scoped axe-core execution + normalization
    │   ├── exclusions.ts          # [data-uilint-ignore], user selectors, known third-party widget signatures
    │   ├── redactor.ts            # Best-effort secret/PII masking (values, text, selectors, URLs)
    │   └── overlay.ts             # Highlighter (scroll-into-view, sticky/fixed aware, resize-safe)
    ├── analyzers/                 # Pure TypeScript; no DOM or Chrome APIs
    │   ├── index.ts               # Orchestration, dedupe, scoring, caps, explanation text
    │   ├── discovery.ts           # Palette, spacing base, type scale, radii, variant inference
    │   ├── tokens.ts              # Token conformance using provenance tiers (§8.2)
    │   ├── typography.ts
    │   ├── spacing.ts
    │   ├── layout.ts              # Overflow culprits, clipped text, nested scroll, fixed/sticky obstruction
    │   ├── a11y-normalize.ts      # axe results → AuditIssue (+ needs-review bucket)
    │   ├── keyboard.ts            # Static structure + CDP-verified handler/focus data (§8.6)
    │   ├── component-cluster.ts   # Detection, grouping, mode-based outliers, ranking
    │   └── deslop-heuristics.ts   # Explainable heuristic rules, each with a written rationale
    ├── devtools/
    │   ├── devtools.html / devtools.ts
    │   └── panel/
    │       ├── App.tsx            # Health · Issues · Components · Viewports · Baselines · Settings
    │       ├── analysis.worker.ts # Runs analyzers off the main thread
    │       ├── components/        # HealthReportView, ScoreHeader, DiscoveryPanel, ComponentReport,
    │       │                      # IssueList, ViewportSwitcher, BaselineManager, PermissionGate,
    │       │                      # PayloadReviewModal, FixExporter
    │       └── utils/             # prompt-builder, chrome-ai, report-exporter
    └── tests/
        ├── analyzers/             # Unit tests (pure)
        ├── fixtures/              # Seeded-defect pages (shadow DOM, iframes, sticky, overflow, tokens)
        ├── e2e/                   # Playwright + unpacked extension
        ├── stress/                # 5k / 10k nodes, virtualized list, live dashboard
        └── eval/                  # Labeled real-site corpus + precision report script
```

---

## 6. Data Contracts

### 6.1 Snapshot (`types/snapshot.ts`)

```typescript
export type ContextKind =
  | 'main'
  | 'iframe-same-origin'
  | 'iframe-cross-origin'   // scanned only when origin granted
  | 'shadow-open'
  | 'shadow-closed';        // reached via chrome.dom.openOrClosedShadowRoot

export interface ElementSnapshot {
  id: string;                       // From element-registry (WeakMap); never written to DOM
  frameId: number;
  context: ContextKind;
  selector: string;                 // Redacted, stable-preferring selector (§9.2)
  structuralSignature: string;      // Hash of tag + role + child-shape; used for re-location and grouping
  sourceHint?: string;              // Dev origins only (§10)
  tagName: string;
  role: string | null;              // Computed role (axe utility), not just the attribute
  accessibleName?: string;          // Redacted, ≤ 40 chars, only collected for interactive elements
  rectDoc: Rect;                    // Document coordinates (scroll-independent)
  rectViewport: Rect;               // Viewport coordinates at scan time
  visible: boolean;                 // Non-zero box, not visibility:hidden, not clipped away
  positioning: {
    position: string;
    zIndex: string;
    scrollContainerId?: string;
  };
  styles: ComputedStyleSubset;      // Resolved values only (see note)
  pseudo?: { before?: PseudoSnapshot; after?: PseudoSnapshot };
  childCount: number;
  textLength: number;               // Length only; text itself is not collected
}

// NOTE: getComputedStyle returns resolved values. Whether a value came from a
// CSS variable is NOT knowable from computed style; that is answered by
// TokenProvenance (§8.2), never inferred from ElementSnapshot.

export interface PseudoSnapshot {
  contentKind: 'none' | 'empty' | 'decorative' | 'text';  // 'text' = renders readable characters
  color: string;
  backgroundColor: string;
  rect?: Rect;
}

export interface DiscoveredPatterns {
  isSuggestionOnly: true;
  palette: Array<{ value: string; roleHint: 'surface' | 'text' | 'accent' | 'border' | 'unknown';
                   usageWeight: number; mergedValues: string[] }>;
  spacing: { base: number | null; coverage: number; scale: number[] };   // px
  typeScale: { ratio: number | null; fit: number;                       // R²
               steps: Array<{ fontSize: number; fontWeight: number; lineHeight: number; count: number }> };
  fontFamilies: Array<{ family: string; count: number }>;
  radii: Array<{ value: number; count: number }>;
  variants: Record<'button' | 'input' | 'card' | 'badge', number>;
}

export interface TokenProvenance {
  elementId: string;
  property: 'color' | 'background-color' | 'border-color' | 'padding' | 'gap' | 'border-radius' | 'font-size';
  source: 'cdp-matched' | 'stylesheet-index' | 'value-match' | 'unknown';
  usesVar: boolean | null;          // null when unknowable
  varName?: string;
  literal?: string;
}
```

### 6.2 Audit output (`types/audit.ts`)

```typescript
export type Severity = 'critical' | 'warning' | 'info';
export type Confidence = 'definite' | 'likely' | 'heuristic';
export type Outcome = 'fail' | 'needs-review';   // needs-review is never scored

export type RuleCategory =
  | 'accessibility' | 'layout-responsive' | 'component-consistency'
  | 'color-token' | 'typography' | 'spacing-radius' | 'ai-slop-heuristic';

export interface AuditIssue {
  dedupeKey: string;                // `${ruleId}::${groupSignature}::${normalizedValue}`; stable across scans
  ruleId: string;
  source: 'native' | 'axe';
  category: RuleCategory;
  severity: Severity;
  criticalDomain?: 'accessibility' | 'layout';
  confidence: Confidence;
  outcome: Outcome;
  title: string;
  explanation: string;              // Why flagged + exact score impact
  evidence: Record<string, string>; // e.g. { ratio: '2.8:1', required: '4.5:1', fg: '#9ca3af', bg: '#ffffff' }
  occurrenceCount: number;
  elementIds: string[];
  selectors: string[];
  currentValue: string;
  expectedValue?: string;
  fix: string;                      // Concrete CSS/Tailwind instruction
  helpUrl?: string;                 // WCAG / axe docs link
}

export interface ComponentCluster {
  clusterId: string;
  componentType: 'button' | 'input' | 'select' | 'card' | 'badge';
  detectionConfidence: Confidence;  // Buttons/inputs definite; cards/badges likely or heuristic
  sizeBucket: 'sm' | 'md' | 'lg';
  consistencyScore: number;         // 0–100; clusters sorted ascending
  totalInstances: number;
  recommendedSpec: Record<string, { value: string; share: number }>; // Mode value + agreement share
  outliers: Array<{ elementId: string; selector: string; sourceHint?: string;
                    diffs: Record<string, { actual: string; expected: string }> }>;
}

export interface AuditReport {
  schemaVersion: 3;
  url: string;                      // Query string and fragment stripped
  viewport: { label: 'mobile' | 'tablet' | 'desktop' | 'custom'; width: number; height: number; emulated: boolean };
  timestamp: number;
  score: number;                    // The ONE headline score (0–100)
  scoreExplanation: string[];       // Ordered, human-readable derivation lines
  categoryScores: Record<RuleCategory, {
    score: number | null;           // null = not applicable on this page (weight redistributed)
    weight: number; effectiveWeight: number;
    applicableChecks: number; failedChecks: number; deductions: number;
  }>;
  criticalIssues: AuditIssue[];
  issues: AuditIssue[];
  needsReview: AuditIssue[];
  clusters: ComponentCluster[];
  discovered: DiscoveredPatterns;   // Suggestions only (§8.1)
  coverage: {
    scannedElements: number; framesScanned: number; framesSkipped: Array<{ origin: string; reason: 'not-granted' | 'error' }>;
    closedShadowRootsScanned: number; excludedSubtrees: number;
    a11yCoverage: { axeElements: number; nativeFallbackElements: number }; // Closed roots: native fallback only
    provenanceSource: TokenProvenance['source'];   // Best tier available this run
    cdpFeatures: Array<'viewport' | 'matched-styles' | 'keyboard-walk' | 'listeners'>;
  };
  timing: { collectMs: number; axeMs: number; analyzeMs: number; totalMs: number };
}
```

---

## 7. Permissions, Manifest & Browser Compatibility

### 7.1 `manifest.json`

```json
{
  "manifest_version": 3,
  "name": "SDE-Deslop",
  "version": "0.1.0",
  "minimum_chrome_version": "129",
  "description": "Audit rendered pages for design-system health, component consistency, accessibility, and UI quality.",
  "devtools_page": "src/devtools/devtools.html",
  "action": { "default_title": "Open SDE-Deslop" },
  "side_panel": { "default_path": "src/devtools/panel/panel.html" },
  "permissions": ["storage", "scripting", "sidePanel", "activeTab"],
  "optional_permissions": ["debugger"],
  "optional_host_permissions": ["<all_urls>"],
  "background": { "service_worker": "src/background/service-worker.ts", "type": "module" }
}
```

### 7.2 Why this shape

- **`activeTab` is used for the side panel only.** It is granted only by toolbar, context-menu or shortcut gestures, never by opening DevTools, so the DevTools panel still reads the origin with its fixed `location.origin` eval. In the side panel, clicking the toolbar icon grants `activeTab` for that tab, which is the only way to learn its address without the `tabs` permission or a host grant. Scanning still needs the per-origin host grant.
- **Host access is requested per origin.** `chrome.permissions.request({ origins: ['https://app.example.com/*'] })` runs from a **PermissionGate** button in the panel. `<all_urls>` in `optional_host_permissions` only sets the ceiling, and the user grants exact origins.
- **AI endpoints use the same mechanism.** The extension requests `https://api.anthropic.com/*`, `http://localhost/*` and `http://127.0.0.1/*` only when the user enables that provider.
- **`debugger` is requested on first use of any CDP feature** (§8.7), with a plain explanation of the "is debugging this browser" infobar.

### 7.3 CDP session rules (`background/cdp.ts`)

- One session manager per tab:
  - `attach` sits in `try`.
  - An `"Another debugger is already attached"` error is shown as a named conflict ("Close Playwright/Puppeteer/other extension and retry").
  - `detach` always runs in `finally`.
  - `chrome.debugger.onDetach` is handled for user-cancelled sessions.
- Sessions are **short-lived**: attach → run the feature → restore emulation → detach. The extension never stays attached between features.
- **Mapping elements to CDP nodes** (needed by matched styles, listeners and forced states) works without touching the DOM:
  1. `Runtime.enable` and find the execution context whose `auxData.type === 'isolated'` and whose origin is this extension. That is the content script's world.
  2. `Runtime.evaluate` `globalThis.__uilint.lookup(id)` in that context. It returns the element as a `RemoteObject`.
  3. `DOM.requestNode({ objectId })` gives the `nodeId`; listener calls use the `objectId` directly.
  4. **Fallback** if step 1 isn't exposed: `DOM.getDocument({ depth: -1, pierce: true })`, then `DOM.querySelector` by the element's selector, checked against `structuralSignature`. A mismatch counts as a skip, never a guess.
  - The `__uilint` global lives only in the isolated world, so the page can't see it. A **day-1 spike in v0.3** proves step 1 on Chrome and Edge before any feature depends on it.
- Every CDP feature has a non-CDP fallback that is shown in the UI, and the results record which mode produced them.

### 7.4 Browser matrix (verified in CI and manually before each release)

| Feature | Chrome | Edge | Fallback |
|---|---|---|---|
| Scan, axe, discovery, clusters | ✓ | ✓ | n/a |
| Closed shadow roots (`chrome.dom`) | ✓ | ✓ | Counted as skipped |
| CDP emulation / matched styles / input | ✓ | ✓ | Manual resize guidance / stylesheet index / static-only keyboard |
| Built-in AI (`LanguageModel`) | Feature-detected | Feature-detected | Copy Prompt |

---

## 8. Analyzer Specifications

Each analyzer documents its **inputs, algorithm, confidence and thresholds**. Thresholds are configurable and their defaults are listed here.

### 8.1 Discovery (`discovery.ts`): suggestions, never enforced

- **Palette:**
  - Gather the colors used by visible elements, weighted by rendered area for backgrounds and by text length for foregrounds.
  - Merge colors within **ΔE2000 < 2.3**, which is about one just-noticeable difference.
  - Assign role hints (`surface`, `text`, `accent`, `border`) from usage context.
- **Spacing base:**
  - Gather padding, gap and margin values (px).
  - Test candidate bases {2, 4, 6, 8} and choose the largest base that explains ≥ 80% of values within ±1 px.
  - The tolerance is `min(1 px, base / 8)`. A flat ±1 px lets small bases explain almost any integer (base 4 covers 75% of random values, base 2 covers all), so they would win by default. *(Revision 3.1)*
  - Output the observed scale.
- **Type scale:**
  - Gather the distinct (size, weight, line-height) tuples, counted by text-bearing elements.
  - Merge sizes within 3% of each other into one step, then fit `ln(size)` against step rank.
  - Report a modular ratio when R² ≥ 0.9 **and** every log-gap between steps is within [median/2.5, median×2.5]. Otherwise report "no consistent ratio". Rank regression alone accepts any rising set of sizes. *(Revision 3.1)*
- **Radii:** frequency table. Values within 1 px are merged.
- **Variants:** report the button/input/card variant counts from clustering.
- Output a `DiscoveredPatterns` object marked `isSuggestionOnly: true`. **"Adopt as token baseline"** opens an editable diff and saves only after confirmation. Export formats are CSS `:root`, Tailwind `theme`, and W3C Design Tokens JSON.

### 8.2 Token conformance (`tokens.ts`): provenance tiers

Computed styles cannot reveal `var()` usage, so the analyzer uses the best tier available and reports which tier it used:

| Tier | Mechanism | Confidence ceiling | Cost |
|---|---|---|---|
| 1. `cdp-matched` | `CSS.getMatchedStylesForNode` for each element | `definite` | Needs `debugger`; sampled (≤ 300 representative elements: cluster members + top-palette users) |
| 2. `stylesheet-index` | Index same-origin CSSOM + `adoptedStyleSheets` declarations (literal vs `var()`); cross-origin sheets fetched as text by the service worker for granted origins; match via `element.matches()` on sampled elements. **Approximate cascade, deliberately limited:** order by `!important`, then `@layer` order, then specificity, then source order; evaluate `@media` with `matchMedia`. For anything else that can't be resolved for certain (`@container`, `@scope`, `@supports` edge cases, inline `style` set by JS, a computed value that disagrees with the winning declaration), the property falls back to `unknown`. It never guesses. | `likely` | No extra permission; CSS-in-JS sheets included via CSSOM |
| 3. `value-match` | Compare resolved values against the user's adopted/imported token set (ΔE < 2.3, ±0.5 px) | `likely` (off-token value) | Requires a token set |
| 4. `unknown` | None of the above | No token-provenance findings emitted | n/a |

The rule "hardcoded color where a token exists" fires **only** at tier 1 or 2. At tier 3 the claim is weaker and phrased that way: "value is not in your token set."

### 8.3 Accessibility (`axe-runner.ts` → `a11y-normalize.ts`)

- axe-core runs with WCAG 2.2 A/AA tags plus `best-practice`. AAA is an optional toggle.
- Mapping:
  - axe `violations` → `outcome: 'fail'`, `confidence: 'definite'`
  - axe `incomplete` → `outcome: 'needs-review'`, shown in its own tab and **unscored**
- **Contrast:** axe's `color-contrast` rule covers large-text thresholds (18pt / 14pt bold → 3:1), background resolution through `elementsFromPoint`, and pseudo-element content. The extension adds **APCA Lc** to the evidence as advisory, unscored info.
- **Critical (accessibility)** defaults:
  - normal text contrast < 3:1, or large text < 2:1
  - a keyboard trap (§8.6)
  - a primary interactive control with no accessible name
  - a focusable control fully obscured by fixed/sticky content when focused (WCAG 2.4.11)
- **Closed shadow roots:** axe-core cannot enter closed shadow roots. Text inside them gets a **native fallback contrast check**:
  - walk up the composed tree to find the first opaque background, compositing `opacity` and alpha along the way
  - if a gradient, image, `backdrop-filter` or overlapping positioned box is involved → `needs-review`
  - otherwise WCAG ratio with the large-text rule, at confidence `likely`
  - other axe rules (ARIA, names) are reported as **not covered** in `a11yCoverage`, never as passing
- **Target size:** axe `target-size` (24×24, WCAG 2.2 AA), plus an optional 44×44 mobile profile that only reports info-level findings.

### 8.4 Layout & responsive (`layout.ts`)

- **Horizontal overflow (definite):** the page overflows when `documentElement.scrollWidth > clientWidth`.
  - **Culprits** are the outermost visible elements with `rectDoc.right > viewportWidth` and no ancestor that clips or scrolls them (`overflow: hidden|clip|auto|scroll`).
  - Only culprits are reported, not their descendants.
  - It is **critical (layout)** when a culprit holds primary content (main landmark, or > 30% of viewport height).
- **Clipped text (likely):** `scrollWidth > clientWidth + 1` with `overflow: hidden` and no `text-overflow: ellipsis` / line-clamp.
- **Nested scroll containers (heuristic):** a vertical scroller inside a vertical scroller, where both are taller than 50% of the viewport.
- **Fixed/sticky obstruction (likely):** fixed/sticky boxes that cover > 25% of a mobile viewport. Focus obscuring is handled in §8.6.

### 8.5 Component clustering (`component-cluster.ts`)

**Detection:**

| Type | Signals | Detection confidence |
|---|---|---|
| button | `<button>`, `input[type=button/submit]`, computed role `button`, or `<a>` with button styling (padding ≥ 6 px on both axes and a background or border, inline-block/flex) | definite / likely for styled links |
| input / select | Native form controls, `role=textbox/combobox/listbox` | definite |
| card | Box with (shadow or border + radius ≥ 4 px) and padding ≥ 12 px and ≥ 2 children and width ≥ 160 px; **boosted** when ≥ 3 siblings share its `structuralSignature` | likely (with siblings) / heuristic |
| badge | Height ≤ 28 px, text length ≤ 20, radius ≥ height/3, background differs from parent | heuristic |

**Grouping:** type, then size bucket by height (sm < 32 px, md 32–44 px, lg > 44 px for buttons/inputs; card buckets by width tertile), then variant. Variants are found by clustering background color (ΔE < 5), so primary, secondary and ghost buttons are not flagged against each other.

**Outliers:**
- For each property (radius, padding, font-size/weight, height, border width), find the mode.
- An instance is an outlier when its value differs from the mode, the mode's share is ≥ 60%, and the group has ≥ 4 members.
- `consistencyScore = 100 × (1 − outlierPropertyCount / (members × properties))`.

### 8.6 Keyboard (`keyboard.ts`)

**Static pass (no permissions; built, Revision 3.17):**
- Clickable non-semantic elements with `cursor: pointer` plus a role-less `div`/`span` and no tabindex → `likely`. Click listeners can't be seen without CDP.
- Positive `tabindex` → `definite`.
- `role=button` without tabindex → `definite`.

**CDP pass (opt-in "Interactive keyboard check"):**
1. **Real Tab traversal.** Send Tab through `Input.dispatchKeyEvent` (trusted events, so `:focus-visible` behaves as it does for real users). Record the `activeElement` sequence, up to N = 200 stops or until focus returns to the start.
2. **Focus-ring check.** At each stop, compare computed outline, box-shadow, border and background against the unfocused snapshot. No visible delta → `definite` fail.
3. **Trap detection.** If focus cycles inside a subtree that is not a modal (`aria-modal` / `<dialog open>`), or stops moving, report a `definite`, critical failure.
4. **Focus obscured.** Compare the focused element's rect with the fixed/sticky boxes on top of it.
5. **Keyboard handlers without activating anything.** `DOMDebugger.getEventListeners` (depth 0, plus ancestors up to document) on custom `role=button` elements:
   - a `keydown`/`keyup`/`keypress` listener on the element → pass
   - only a delegated listener on an ancestor → `needs-review`
   - only `click` → `likely` fail

**Activation testing** (pressing Enter/Space) is **off by default**. When enabled, it only runs on dev origins (§10), requires a per-run confirmation, and skips any element whose name or nearby text matches a destructive pattern (delete, remove, pay, buy, submit, logout, confirm, send), as well as anything inside a `form` with a submit button.

### 8.7 Multi-viewport (CDP, opt-in)

- `Emulation.setDeviceMetricsOverride` cycles through presets: Mobile 375×812 @3x with mobile and touch, Tablet 768×1024 @2x, Desktop 1440×900 @1x. Custom presets are allowed.
- After each override:
  - wait for `requestAnimationFrame` × 2 and fonts ready
  - wait for a quiet period with no mutations for 300 ms, or a 2 s cap
  - then rescan
- `Emulation.clearDeviceMetricsOverride` runs in `finally`.
- **Fallback:** the panel shows the current width and tells the user to use DevTools Device Mode. Scans are then labeled `emulated: false`.

### 8.7b Interaction states & color schemes (CDP, opt-in)

Without this, only the default state is audited. With it:
- **Forced states:** `CSS.forcePseudoState` applies `:hover`, `:focus-visible`, `:active` and `:disabled`-styled variants to each **cluster member** (not every element), one state at a time. Each state is re-collected and the forced state cleared in `finally`.
  - Rules that use this: contrast in each state, state-variant consistency across a cluster ("3 of 9 primary buttons have no hover change"), and a focus ring present in the forced `:focus-visible` state.
- **Color schemes:** `Emulation.setEmulatedMedia({ features: [{ name: 'prefers-color-scheme', value: 'dark' }] })` reruns discovery and contrast. The Health Report then shows light and dark side by side. Also optional: `prefers-reduced-motion` and `forced-colors: active` smoke checks.
- **Without CDP:** the extension audits only whatever state and scheme the page is in, and labels the report that way.

### 8.8 Typography & spacing (`typography.ts`, `spacing.ts`)

- Off-scale font size, line-height, padding, gap or radius compared with the discovered or adopted scale → `likely` when the scale's coverage is ≥ 80%, otherwise `heuristic`.
- More than 3 font families in use → `likely`.
- Line-height < 1.2 on body text with ≥ 2 lines → `likely`.

### 8.9 De-slop heuristics (`deslop-heuristics.ts`)

Every rule ships with an explanation, a fixture, and a measured precision. Rules below 60% precision are cut or muted by default. Initial set:

- Stacked shadows ≥ 3 layers on nested cards
- Gradient text or a background gradient using a hue outside the discovered palette
- Emoji used as an icon in buttons or headings
- Glassmorphism (`backdrop-filter` blur) over low-contrast text
- Uniform "rounded-2xl everything", where radius variance is ≈ 0 across all component types
- Center-aligned body paragraphs over 3 lines

All of these are `heuristic` and count toward the 5% category only.

---

## 9. Scanner, Performance & Stability

### 9.1 Collection strategy

- **Walk:**
  - Use `TreeWalker` over elements.
  - Descend into `element.shadowRoot`, or `chrome.dom.openOrClosedShadowRoot(element)` for closed roots.
  - Same-origin `iframe.contentDocument` is reached directly. Cross-origin frames are handled by their own content-script instance.
- **Read-only discipline:**
  - Collectors never write to the DOM, so layout is computed at most once per scan.
  - `getComputedStyle` reads go through a property subset so unused properties aren't serialized.
- **Pseudo-elements:** only read for elements with `textLength > 0` or a styled box. A cheap pre-filter skips `content: none`.
- **Time slicing:** 8 ms chunks with `scheduler.yield()`. Partial results stream to the panel, which renders the Health Report progressively.
- **Exclusions:**
  - `[data-uilint-ignore]` subtrees
  - user selectors
  - a built-in signature list: common chat widgets, cookie-consent frameworks, ad iframes
  - the overlay host

### 9.1a Viewport-first scanning (step 18)

A full scan of a very large page cannot meet the budgets of §3 (measured in §3), and people look at the first screen first. A scan is therefore split into **phases** that share a session id. Phases are optional on every request: a request without `phase` does the whole page in one pass, as before (the stress helpers and old callers use that).

- **Requests** (`scan/start`, `axe/start`, and their content-script forms) carry `phase?: 'viewport' | 'rest'` and `sessionId?`. A 'viewport' request creates a content-side session; a 'rest' request of the same `sessionId` continues it. A 'rest' request with a missing or different session simply does everything, because nothing is known to be reported.
- **What the viewport request collects.** Elements whose rect intersects the viewport plus a margin (`viewportMarginPx`, 200), and their ancestors so parent ids resolve. The walk still reads one rect per element; styles, pseudo-elements and the rest are read only for what is collected. The rest request skips collected elements (`ScanSession.collected`) and still walks into shadow roots and same-origin frames of hosts the viewport pass saw.
- **Axe.** The viewport request runs the element-level rules on the subtree units that are on screen (`planPhasedChunks`, one `axe.run` for all of them when they fit one chunk) and skips the page-level rules. **Oversized containers (`body`, `main`...) are checked by the rest request**: checking one means excluding all of its children, which cost ≈ 1.9 s against ≈ 0.7 s for the whole first screen on a 10k page. So a violation on a container element itself appears only in the rest results. The rest request runs the page-level rules, the units not yet checked and the containers. `AxeSession.reported` guarantees an element is reported once per rule and result kind.
- **Union equals a full scan.** The planner returns exactly the units and containers of `planChunks` split in two, and the native phases are disjoint by construction; both are covered by unit tests, and by e2e tests that compare the selectors and the axe findings of a phased run with a single pass on a 3000-element page.
- **Small pages do it in one request.** If the document has at most `viewportFirstMinElements` (1500) elements, the viewport request does the whole page and reports `coversPage` in the frame meta; the rest request then returns at once and the result is final after the first request. Results for such a page are never preliminary.
- **Order** (the store runs one request at a time; there is no grace window between phases, only after the last request of a kind). Large page: native viewport → axe viewport → native rest → axe rest. Small page: native viewport (= all) → axe viewport (= all) → rest requests (no-ops). The native timeout restarts per native request and is cleared while the accessibility request works. If the accessibility run fails or times out, the native rest request still runs.
- **Preliminary results.** Until the native rest request has finished, the worker reports `coverage: 'viewport'` and the panel shows "Viewport checked · N elements so far" with a banner and the score marked preliminary. Duplicates are removed by element id in the worker; counts (closed roots, excluded subtrees) only grow.
- **Preloading axe-core.** A viewport scan request starts `import('axe-core')` without waiting for it (`preloadAxe`), so the module is parsed while the native pass works. It is still on demand (nothing loads at page load) and saves ≈ 0.3 s of the cold accessibility request; the native viewport time did not change measurably.
- **Config:** `viewportMarginPx`, `viewportFirstMinElements` in `RuleConfig`.

### 9.2 Identity & selectors

- `element-registry.ts` keeps a `WeakMap<Element, string>` and a `Map<string, WeakRef<Element>>`. The host DOM is never modified.
- Selector preference:
  1. `[data-testid]`, `[data-test]` or `id`, when stable-looking: not a UUID, not a long hex string, not an email
  2. a short class path, skipping hashed CSS-module or Tailwind-arbitrary classes
  3. `nth-of-type` path
- Selectors are redacted (§11.2).

### 9.3 Incremental rescans

- `MutationObserver` marks dirty subtree roots. The debounce defaults to 400 ms and is configurable from 150 to 2000 ms, or manual-only.
- Only the dirty subtrees are re-collected. The full-page analyzers (discovery, clustering) are recomputed in the worker from the merged snapshot, which is cheap because it is pure data.
- **Back-pressure:** if mutations arrive faster than rescans finish, the scanner coalesces them and shows a "page is busy — paused live updates" badge instead of falling behind.

---

## 10. Source Mapping (Dev-Only)

- **Dev origins:** `localhost`, `127.0.0.1`, `[::1]`, `*.local`, plus a user allowlist. Source hints are **never collected** on other origins, even if the attributes exist.
- **v0.4 — `@ui-lint/vite-plugin`:**
  - Injects `data-source="relative/path.tsx:line:col"` on JSX elements only under `vite serve` (`apply: 'serve'`).
  - Paths are relative to the project root, never absolute.
  - **Evaluate adopting or wrapping `code-inspector-plugin` first.** It already supports Vite, Webpack, Rspack and Turbopack, and reusing it would make the Next.js milestone cheap.
- **Stretch — Next.js:** only if the evaluation above doesn't cover it. Webpack/Babel first, Turbopack after. It ships as a separately versioned package with a compatibility table.
- Without hints, selectors plus `structuralSignature` remain the universal fallback.

---

## 11. AI Remediation & Privacy

### 11.1 Modes (all zero-cost to operate)

| Mode | Where it runs | Setup notes shown in-panel |
|---|---|---|
| **Copy Prompt / JSON** (default) | Clipboard → Cursor, Gemini CLI, or any coding assistant | None |
| Ollama | `http://localhost:11434/v1` | Requires `OLLAMA_ORIGINS=chrome-extension://*`; the panel probes and shows a fix-it card on CORS failure |
| LM Studio | `http://localhost:1234/v1` | Requires "Enable CORS" in server settings |
| Chrome built-in AI | `LanguageModel` in the panel window | Feature-detect `availability()`; handle `downloadable` with an explicit download step |
| BYOK | Service worker → provider | Keys in `chrome.storage.local` only. Anthropic requests send `anthropic-dangerous-direct-browser-access: true`. Keys are never logged or included in exports |

### 11.2 Payload construction & redaction

- **Default payload:**
  - rule ID, evidence, the computed-style subset, the expected value, the selector, the source hint (dev only)
  - for component issues, the cluster's recommended spec
- **No page text by default.** A rule that needs text, such as a missing accessible name, includes at most 40 redacted characters.
- **Redactor targets:**
  - password, hidden and `autocomplete*="cc-"` field values
  - `[data-sensitive]`
  - bearer, JWT and API-key shapes (`sk-`, `AIza`, `ghp_`, `xox`)
  - emails, phone numbers
  - UUIDs and long hex strings **inside selectors**
  - URL query strings and fragments
- **Review gate:**
  - `PayloadReviewModal` shows the exact bytes to be sent and lets the user edit them.
  - Send/copy APIs only accept a `ReviewedPayload` branded type, and only the modal can create one. A unit test proves no other path exists.
- Prompt budget is about 350 tokens per issue, with batching for clusters ("apply this spec to these 6 outliers").

### 11.3 Fix verification

1. Store a "before" record: dedupeKey, selectors, `structuralSignature`, source hint, evidence.
2. After mutations settle (or on HMR), **re-locate** the element: try the source hint, then the selector, then a signature match in the same region. Hot reload often replaces nodes, so stored references can't be trusted.
3. Re-run only the affected rule on the re-located elements:
   - **Verified fixed:** the rule passes
   - **Still failing:** the rule fails
   - **Unverifiable:** the element can't be found (ask the user to point to it)

---

## 12. Scoring (fully specified)

### 12.1 Deductions

```
penalty(issue) = base[severity] × confidenceMult[confidence] × (1 + log2(occurrenceCount))
                 capped at ruleCap[severity] per ruleId (a rule uses the highest severity among its issues)

base           = { critical: 25, warning: 8, info: 2 }
confidenceMult = { definite: 1.0, likely: 0.6, heuristic: 0.3 }
ruleCap        = { critical: 30, warning: 15, info: 6 }
needs-review   → 0 (never scored)
```

### 12.2 Category & overall score

```
categoryScore = clamp(100 − Σ penalties in category, 0, 100)
              = null if the category had zero applicable checks on this page

weights = { accessibility: .30, layout-responsive: .20, component-consistency: .20,
            color-token: .10, typography: .10, spacing-radius: .05, ai-slop-heuristic: .05 }

effectiveWeight = weight / Σ weights of non-null categories        // renormalized
rawScore        = Σ categoryScore × effectiveWeight
```

- **Critical caps** apply after weighting. Defaults:
  - accessibility: 70 (one issue) / 60 (two or more)
  - layout: 80 / 72
  - When both apply, the lower cap wins. Caps are configurable and can be turned off.
- `score = min(rawScore, applicable cap)`, rounded.
- **There is a single headline score.** The Health Report shows it together with the category bars. There's no separate "health score."
- `scoreExplanation` lists, in order: each category's score and effective weight, the raw score, each cap and why it applied, and the final score.

### 12.3 Calibration

Weights and bases are tuned against the eval corpus (§13.3), so a site that expert reviewers consider "good" scores ≥ 85 and a "broken" one ≤ 60. Changing the calibration bumps `schemaVersion`, and baselines show a recalibration notice instead of a false regression.

---

## 13. Verification & Evaluation

### 13.1 Unit tests (Vitest)
- Every analyzer has table-driven tests, including scoring math, caps, renormalization, dedupe-key stability and spacing-base inference.

### 13.2 E2E (Playwright, Chromium with `--load-extension`)

**Seeded-defect fixtures:**
- open and closed shadow DOM
- same-origin and cross-origin iframes
- sticky header hiding focus
- overflow culprit inside a clipper vs not
- CSS-in-JS tokens
- `var()` vs literal colors
- button variants
- a modal focus trap (legitimate) vs a real trap

**Flow tests:**
- permission grant flow
- debugger conflict (a second client attached)
- detach-in-finally
- review-gate enforcement

### 13.3 Eval corpus (the precision gate)

- 30 real sites saved as static snapshots (SingleFile) across stacks (marketing, dashboard, e-commerce, docs, AI-generated landing pages), plus 20 seeded fixtures.
- Each finding is labeled TP/FP by two reviewers. `npm run eval` produces a precision table per confidence tier and per rule.
- **Release gate:** §3 precision targets met. Any rule below target is muted by default and labeled "experimental."

### 13.4 Performance
- Stress fixtures: 5k and 10k nodes, a virtualized list scrolling at 60 fps, and a dashboard mutating 100 nodes/s.
- Measured under 4× CPU throttle against the §3 budgets, using the Long Animation Frames API to attribute any long tasks to the extension.

### 13.5 Privacy
- Fixtures contain planted secrets of each redactor class. Tests assert that none survive into the default payload, exports or stored baselines.

---

## 14. Roadmap (each phase has exit criteria)

### v0.1 — MVP: "Useful on first open" (target 8–10 weeks, solo)
- Scaffold, typed messaging, PermissionGate with per-origin grant, dynamic content-script registration
- Time-sliced scanner (open and closed shadow, same-origin frames), element registry, exclusions
- axe-core integration and normalization, including the needs-review tab
- Layout overflow culprits and clipped text
- Discovery and the **Health Report**
- **Button and input clustering** with worst-first ranking
- Issue list with overlay highlight
- Copy Prompt with the mandatory review gate
- Eval corpus v1 (15 sites)

**Exit:** the §3 perf budgets are met; precision targets are met on corpus v1; installs on Chrome and Edge with no warnings beyond the expected host prompt.

### v0.2 — Tokens & consistency
- Stylesheet index (tier 2 provenance) (built, Revision 3.8); cross-origin CSS fetch **on hold** (Revision 3.10: it conflicts with RULES rule 1)
- Token import/adopt/export (CSS, Tailwind, W3C) (built, Revision 3.7; the stylesheet index, tier 2, is still to do)
- Typography and spacing analyzers
- Card and badge clustering (built, Revision 3.6)
- Settings: rule toggles and thresholds (built, Revision 3.4); score caps (built, Revision 3.27); the debounce setting and incremental rescans (§9.3) (built, Revision 3.32)
- Cross-origin frame grants (built, Revision 3.9)
- APCA advisory, if the license is cleared: **not cleared, not built** (Revision 3.10)
- Eval corpus: 30 sites (Revision 3.30; 20 before it), with a token set per page where the page has one. All synthetic: the 30 real sites of §13.3 are still to do

**Exit:** token findings are labeled with their provenance tier; corpus expanded to 30 sites, with precision targets still met.

### v0.3 — CDP power features (opt-in `debugger`)
- **Day-1 spike:** element ↔ CDP node mapping (§7.3) on Chrome and Edge (by selector, built in Revision 3.15; the isolated-world route is still to do)
- Session manager with conflict handling (built, Revision 3.13)
- Multi-viewport audit (built, Revision 3.13)
- Interaction-state and dark-mode audit (§8.7b) (dark mode built, Revision 3.14; hover and keyboard focus built, Revision 3.15; contrast per state, Revision 3.20; reduced motion, Revision 3.21; forced colors, Revision 3.22; disabled controls, Revision 3.24)
- Tier 1 matched-style provenance
- Interactive keyboard check (Tab walk, traps, obscured focus built, Revision 3.16; listener inspection, Revision 3.23; per-stop focus ring, Revision 3.25; activation testing still to do)
- Guarded activation testing on dev origins only

**Exit:** Chrome and Edge matrix passes (the whole e2e suite runs in Edge too, Revision 3.26); conflict and detach tests pass; no CDP session outlives its feature.

### v0.4 — AI providers, source hints & verification
- Ollama and LM Studio with CORS diagnostics, Chrome built-in AI, BYOK (OpenAI, Anthropic, Gemini, OpenRouter)
- Source-hint plugin (code-inspector-plugin evaluation first, then the Vite plugin)
- Fix verification with re-location

**Exit:** a round trip from issue to prompt to code change to "Verified fixed" works on the Vite + React fixture app.

### v0.5 — Baselines, regression & reporting
- Named baselines (per URL pattern and viewport) (built, Revision 3.11; rename and edit the pattern, Revision 3.19; screen size, Revision 3.28; save to a file and import, Revision 3.29)
- Regression diff keyed by `dedupeKey`: new, resolved, and changed confidence or severity; cluster drift; category deltas (built, Revision 3.11)
- Redacted exports as Markdown, JSON (`schemaVersion`), and self-contained HTML (built, Revision 3.12; the comparison with a baseline too, Revision 3.18)
- **Stretch:** a Next.js integration, if not covered in v0.4

**Exit:** exports pass the privacy fixtures; diffs remain stable across recalibration notices.

### Release & distribution (parallel to v0.1)
- Chrome Web Store and Edge Add-ons listings, `PRIVACY.md` (no data collected or transmitted by the developer), `PERMISSIONS.md` justifications, screenshots, and a short demo video.
- Open-source license (MIT for this code; axe-core stays MPL-2.0 and is distributed unmodified).

---

## 15. Risk Register

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| False positives erode trust | High | High | Confidence tiers, precision gate, needs-review bucket, mute-by-default for weak rules |
| Perf hit on heavy SPAs | Medium | High | Time slicing, worker analysis, back-pressure pause, dirty-subtree rescans |
| CDP conflicts or infobar annoyance | Medium | Medium | Opt-in, short sessions, clear conflict messages, non-CDP fallbacks |
| Store review friction (`<all_urls>` optional, `debugger`) | Medium | Medium | Per-origin runtime grants, written justifications, no remote code |
| Local LLM CORS confusion | High | Low | In-panel probe and fix-it instructions |
| Card/badge detection noise | Medium | Medium | Lower detection confidence, sibling-signature boost, user "not a card" feedback stored locally |
| APCA license incompatibility | Low | Low | Advisory-only; removable without affecting scoring |
| Framework plugin churn (Next.js/Turbopack) | High | Low | Stretch goal; reuse existing plugin; selector fallback always works |

---

## 16. Changes

### Revision 3.32 (from Revision 3.31)
1. **Incremental rescans (§9.3).** After a scan the report follows the page. The content script watches the document, its open and closed shadow roots and its same-origin frames with a `MutationObserver`, and after the page has been quiet for `mutationDebounceMs` (400 ms; 150 to 2000 ms or manual only, in Settings) reads again only the outermost changed subtrees and their ancestors. Other elements are only checked for having moved or left the page. One message carries the result to the analysis worker, which merges it into the scan and analyses again. A change to a style sheet element, or more than 300 changed elements, reads the whole document.
   - **When it watches.** Only while a finished report is on screen in an open panel, and never while another check is driving the page (screen sizes, colour schemes, states, keyboard walk, motion, forced colours, key listeners). The panel sends a ping every 20 seconds so the service worker stays alive to pass updates on, and closing the panel tells the page to stop. Nothing is written to the page, and the extension's own highlight overlay is not counted as a change.
   - **Back-pressure.** Five batches in a row that could not wait for quiet, or that had more changes by the time they were done, stop the watching. The panel says the page is busy and that live updates are paused; a rescan starts them again. A batch is never held longer than three times the debounce (at least 2 s).
   - **Accessibility is rechecked only up to 1,500 elements** (`liveAxeMaxElements`), a deviation from "only the dirty subtrees". Each `axe.run` walks the whole page: measured at about 0.55 s per run on 5,000 elements, with two runs per batch, which would freeze the page after every change. Above the limit the last full scan's accessibility results are kept (findings on removed elements are dropped) and the report says so. Below it, the whole-document rules run again and the element rules run over the changed subtrees.
   - **Not noticed:** rules changed only through the style sheet's script interface (`insertRule`, adopted style sheets), a same-origin frame navigating, resizing the window or scrolling, and states such as hover. Cross-origin frames are watched only if they were part of the scan.
   - **Budget.** The 50 ms per batch of §3 is met only on small pages; see the table. The time is mostly position checks and ancestor reads, and they are time sliced, so they cost wall time rather than long frames. The axe runs are not sliced.
   - Tests: the batching, the merge of elements and of accessibility results, the message guards and the settings; in the browser, findings appearing and going without a rescan, a style sheet and a shadow-root change, a page that never stops changing, manual only with a remembered debounce, the overlay not counting, and a large page keeping its accessibility results.

### Revision 3.31 (from Revision 3.30)
1. **The spacing rule accepts the half step of an 8px grid.** The false positive recorded in Revision 3.30 is fixed: on a page whose grid is 8px, `spacing/off-grid-value` no longer reports 4px (within 0.5px), the usual gap between a label and its input. Only that one value is accepted. 12px and 20px on an 8px grid are still reported (the corpus has a 20px case judged a true positive), as are 3px and 5px, and a 6px grid gets no half step. How the grid itself is detected is unchanged.
   - Tests: the half step accepted, the other values and near misses still reported, and the 6px grid. The `admin-console` label for the old false positive is removed.

### Revision 3.30 (from Revision 3.29)
1. **Eval corpus at 30 sites (v0.2 exit).** Ten synthetic pages were added, each with its expected defects written down before the first run: `restaurant-menu` (font families, tight line height), `admin-console` (a rare corner radius, a button differing in several properties, a thicker input border), `dark-monitor` (low contrast, a nameless button), `rtl-store` (right-to-left, a missing `alt`), `chat-workspace` (a clickable `div`), `checkout-mobile` (sideways scroll, a shorter input), `media-carousel` (a bolder button, a nameless link, a skipped heading level), and three pages with nothing wrong that try to draw a false positive: `report-table` (a table scrolling on its own, truncated and clamped text, a hidden caption), `button-variants` (primary, secondary, ghost, destructive, disabled and icon buttons) and `hidden-layers` (an off-screen drawer, a closed dialog, a toast, a skip link).
   - The new pages exercise rules the corpus did not: too many font families, tight line height, rare radius, and the multi-property, border-width, height and font-weight outliers. `typography/off-scale-font-size` stays muted by default and is still not measured.
   - **Result:** every new seeded defect was found and the three clean pages gave no failing finding. The gate passes. One new false positive: on `admin-console`, `spacing/off-grid-value` reports the 4px gap between a label and its input as off the 8px grid. 4px is the usual half step of an 8px system, so the rule should probably accept it; the page was left as written and the finding labelled FP. The rule is unchanged here.
   - **What this does not meet.** §13.3 asks for 30 **real** sites judged by two reviewers, plus 20 seeded fixtures. These 30 are all synthetic, written and judged by the same person who wrote the rules. The count in the v0.2 exit is reached; the real-site precision gate is still not run, and these figures say nothing about precision on real pages.

### Revision 3.29 (from Revision 3.28)
1. **Baselines as files (v0.5, the JSON import).** Revisions 3.12 and later list "a JSON import" as not built. It is built as moving a baseline between browsers: the Baseline tab has a "Download" button beside the picker and an "Import a baseline file" control. A JSON **report** export is not accepted as a baseline, because it carries no `dedupeKey` and so could not be matched against a later scan; the refusal says so and points to Download.
   - **The file** (`devtools/panel/utils/baseline-file.ts`, pure): `{ format: 'sde-deslop-baseline', formatVersion: 1, exportedAt, baseline }`, where `baseline` is exactly the stored shape (no selectors, element ids or page text). Every string, the keys included, passes through the redactor again on the way out; ordinary keys (rule, group id, style value) are unchanged by it, so matching still works. It holds the page address, which the button's tooltip says, since that is what decides where it applies.
   - **Reading is strict.** At most 2 MB; a byte-order mark is allowed; a newer `formatVersion` is refused with a request to update. The baseline goes through the storage sanitizer, and the file is refused **whole** if anything in it was dropped (a finding silently lost would later read as a new one), if the score is outside 0 to 100, or if the pattern is not an `http`, `https` or `file` address with something besides wildcards.
   - **Adding** (`BaselineStore.add`): a baseline with an id that is already saved is left as it is (its name and pages here win); when 20 are saved the import is refused rather than dropping the oldest, which only saving a scan does. The date and `schemaVersion` from the file are kept, so the recalibration notice still applies.
   - **A baseline made elsewhere** (another page, origin or screen size) would be saved but listed nowhere the person is looking. The import says which pages and size it applies to and offers "Use it for this page" (sets the pattern to this page and the size to this one, leaving "any size" as it is) or "Remove it". So a baseline taken on staging can be compared on a local dev server.
   - The picker now takes its own line, with Download, Edit and Delete under it; at side-panel width three buttons left the label unreadable.
   - Tests: the round trip, redaction, refusals (not JSON, not a baseline, a report export, a newer version, too large, damaged in eleven ways), extra fields dropped, the store's add (saved, already saved, full), and an e2e that downloads, deletes, imports, imports again, offers a report, and imports on another page and moves it there.
   - Still not built for v0.5: the Next.js stretch.

### Revision 3.28 (from Revision 3.27)
1. **Change the screen size a baseline applies to (v0.5).** The baseline's edit form has a "Screen size" choice: only the size of the page being looked at, or any size. A baseline was tied to the screen size class it was saved at (mobile, tablet, desktop or custom); widening it to "any" lets one saved summary be compared at every size, and the picker marks such a baseline "any size".
   - **Model.** `Baseline.viewportLabel` gains the value `any`. `baselinesFor` matches a baseline when its size is `any` or equals the report's. `editBaseline` takes the size of the page being viewed as a fifth argument and, as with the pattern, refuses a change that would hide the baseline from where it is being edited: it may become `any` or the size being viewed, never another size. An unknown value is refused. Name-only and pattern-only edits leave the size alone. Older saved baselines read as before (their sizes are all valid), so no storage migration.
   - **What stays the same.** Only the name, the pattern and the size can change; the saved summary (score, category scores, findings, component groups, date, schema version) does not. A baseline compared at a different size than it was saved at is a comparison of different layouts, so the form says layout and component findings can differ without anything having got worse; nothing is hidden or adjusted automatically.
   - Tests: widening and narrowing, refusal of a size that would hide it or is not a size, the summary untouched, reading back from storage, the store, and an e2e run that saves at 1280 wide, finds nothing at 390, widens to any size and then finds the baseline and its comparison at 390.
   - Still not built for v0.5: a JSON import and the Next.js stretch.

### Revision 3.27 (from Revision 3.26)
1. **Score caps in settings (v0.2, §12).** The settings view has a "Score caps" section: a checkbox to cap the score when a critical issue is found, and four numbers for what the score cannot go above with one or with two or more critical accessibility issues, and with one or with two or more critical layout issues (defaults 70, 60, 80, 72; whole numbers from 0 to 100). §12 says the caps are "configurable and can be turned off"; until now only the scoring code could do so.
   - **Where it is kept.** `Settings` gains two optional fields, `caps` (only values that differ from the defaults) and `capsOff`, so settings saved earlier read as before and the schema version stays 1. `sanitizeSettings` rounds and limits what storage hands back and drops unknown keys; `withCap` and `withCapsEnabled` forget a value that is back at its default; "Reset to defaults" clears them with the rest. `resolveScoring(settings)` builds the `ScoringConfig`, and never lets the cap for several issues rise above the cap for one (the lower of the two is used).
   - **How it reaches the score.** The panel sends the scoring config to the analysis worker with the rule config (`config` message, `scoring` optional), and the worker passes it to `analyze`. Changing a cap or the switch re-scores the scan on screen without a rescan, like a rule toggle. The score explanation already names the cap in use ("Cap 50: 1 critical layout issue") or says "Critical caps: turned off".
   - **Effect on baselines.** Scores are not comparable across different caps, as they are not across different thresholds; a comparison still goes by findings (`dedupeKey`), which caps do not change.
   - **The mutation debounce is not added.** `mutationDebounceMs` (§9.3, 150 to 2000 ms or manual only) belongs to incremental rescans, which are not built: nothing in the panel or the content script watches the page for changes, and a rescan is always started by the person. A setting with nothing behind it would only mislead, so the config field stays unused and the setting waits for that feature. §9.3 is now listed as its own roadmap gap.
   - Tests: the model (defaults unchanged, rounding and limits, back-to-default forgetting, several-never-above-one, on and off, storage repair), the score changing as the settings say, and an e2e on a page with a critical layout issue (cap 80 in the explanation, a lower cap re-scores it to 50 without a rescan, switching off lifts it and disables the numbers, a fresh panel remembers, reset restores).

### Revision 3.26 (from Revision 3.25)
1. **Chrome and Edge matrix (v0.3 exit).** The whole end-to-end suite now also runs in Microsoft Edge: a second Playwright project, `e2e-edge`, runs the same `tests/e2e` files with `channel: 'msedge'`, and `npm run test:e2e:edge` builds and runs it. The browser fixture reads the project's channel and passes it on; the `e2e` project is unchanged. A small guard test (`tests/e2e/browser.spec.ts`) checks that each project is the browser it is named for (the user agent has `Edg/` in Edge and not in the other), so a setup mistake cannot make the matrix run one browser twice.
   - **Result.** All 76 tests pass in Edge 159 with no retries needed and no change to the extension, including the debugger-based checks (screen sizes, color schemes, states, keyboard walk, key handlers, reduced motion, forced colors) and the side panel.
   - **The Chrome half is the Chromium build, not branded Chrome.** Chrome has ignored `--load-extension` since version 137, so automation cannot load an unpacked extension into the branded browser (tried here: the extension's service worker never starts). The `e2e` project runs the Chromium build Chrome is made from, which is how every earlier revision was tested. Branded Chrome is checked by hand before each release, as §7.4 says.
   - **Not covered:** Edge's side panel behaviour on other versions (§ Revision about the side panel notes the difference), headed windows, other operating systems, and Chrome beta.

### Revision 3.25 (from Revision 3.24)
1. **Focus ring at every stop of the keyboard walk (v0.3, §8.6 CDP pass, step 2).** The walk already pressed Tab and read where focus went; it now also says, for each stop it could see, whether the element looks any different with focus on it. While the stop has focus, the same script that reads its position also reads a "look": twenty computed properties (outline, shadow, border colors and widths, background, color, text decoration, opacity, transform, filter) of the element, its `::before` and `::after`, its parent, its first three children and the element after it, joined into one string that is only ever compared. The element is kept as an object in the page (`Runtime.evaluate` into an object group, released in the `finally`). When the walk is over, focus is taken off (one frame is waited) and each kept element is read again by a function that also returns its position; a stop is compared only when the position matches. Same look: `none`. Different: `shown`.
   - **Why the neighbours.** A ring is often drawn on the parent (`:focus-within`), a child, a pseudo-element or the next sibling (`input:focus + label`); looking at the element alone would call those missing. A ring drawn farther away is still missed, so the text says that if focus is shown elsewhere the finding can be ignored.
   - **What is reported** (`analyzers/keyboard-walk.ts`): a **likely** warning (`no-focus-ring`, WCAG 2.4.7) for each stop that shows nothing, ten at most; stops that are hidden, outside the window or frames are not judged. The summary says how many were compared and how many show nothing. It overlaps with "no focus indicator" in the Hover and keyboard focus section, which only covers grouped buttons, inputs and selects and forces the state instead of really tabbing; the two can name the same element.
   - **Not read or changed beyond the walk:** nothing is activated; the extra reads are computed styles. Focus is blurred once at the end, and the existing `finally` puts focus back as before. A comparison that cannot be made (the element went, the page throws) leaves that stop uncompared; it never fails the walk. `focusRing` is optional in the message, so older results and frames are valid.
   - Tests: the reads (shown, none, hidden, in a frame, an element that changed under it, a throw, no look), focus taken off before anything is read without it, the scripts only look, the rules (a ring missing, the cap, hidden stops), the guard, and an e2e on a page with a default ring, a styled ring, a ring on the parent, a ring on the next element and two controls with none (the last two are named).
   - Still not built from §8.6: activation testing, which stays off by default and needs the dev-origin guard.

### Revision 3.24 (from Revision 3.23)
1. **Disabled controls (v0.3, §8.7b, the `:disabled`-styled variant).** The "Hover and keyboard focus" check now also looks at disabled elements. §8.7b said to force a `:disabled` state with `CSS.forcePseudoState`, but that call only supports `:active`, `:focus`, `:focus-visible`, `:focus-within`, `:hover`, `:target` and `:visited`, so the disabled variant is judged from the disabled controls the page already has: the scan already puts them in their component groups, and the probe already read them (and always marked them disabled).
   - **What the probe adds:** each element's look at rest, the sixteen visual properties it already compares, joined into one string (`look`, optional in the message and bounded). Nothing more is read from the page.
   - **What is reported** (`analyzers/interaction-states.ts`): a disabled element whose look at rest is exactly that of an enabled one in its group is a **heuristic** warning ("looks the same as the enabled ones"); the text notes that a cursor or the text itself may tell it apart, which touch and magnifier users may miss. A disabled element that changes when hovered, as an enabled one does, is a **heuristic** info finding (a `:hover` rule without `:not(:disabled)`). A disabled element with no enabled one in its group to compare with is not judged. Disabled elements are still left out of the focus, hover-majority and contrast checks and out of the "elements tried" count; the summary says how many disabled ones were compared.
   - Not part of the score or the saved report, like the rest of this section.
   - Tests: the rules (same look, different look, no enabled group member, another group, no look read, hover reaction), the probe keeping the look, the message guard, and an e2e on a page with an enabled trio, a disabled button with no styling of its own, a faded one and a faded one that still reacts to hover (the first and the last are named).
   - §8.7b is now fully built: forced states, contrast in each state, color schemes, reduced motion, forced colors and the disabled variant.

### Revision 3.23 (from Revision 3.22)
1. **Listener inspection (v0.3, §8.6 CDP pass, step 5).** The **Views** tab has a sixth section, "Keys on custom controls". One press finds the own-made controls with a button, link, checkbox or switch role that have a tabindex, and asks the browser which events are listened for on each and on everything above it, up to the window (`DOMDebugger.getEventListeners`). Nothing is clicked, pressed or run. Native controls, controls with no tabindex (the static rule `keyboard/role-not-focusable` already reports them), disabled or unseen ones and ones inside shadow trees are left out; 60 controls at most. Each node is asked once however many controls sit under it, and the page objects the check held are released, also after a failure.
   - **What is reported** (`analyzers/listeners.ts`, pure). A key listener (keydown, keyup, keypress) on the control passes it. With none on the control but one higher up, it is listed under "To check by hand", because a delegated listener (React attaches every event at its root) may or may not answer this control. With no key listener anywhere, a control with its **own** click or pointer listener is a **likely** warning (WCAG 2.1.1), naming the keys its role needs; one whose only click listener is higher up is listed to check by hand; one that listens for neither is only counted.
   - **Differences from §8.6 step 5:** it covers link, checkbox and switch as well as button (the same roles as the static rule), and "only click" means a click listener on the element itself: a delegated click alone is not called a fail, since it cannot be told which controls it is for. Doubts stay in this section; they are not fed into the Needs review tab, which comes from the scan.
   - A listener for keys does not prove the right keys are handled; the section says so. Not part of the score or the saved report. Runs one at a time with the other Views checks.
   - New messages `cdp/probe-listeners` and `cdp/listeners` with guards (the list is bounded).
   - Tests: the rules (own, delegated and no listeners, the text per role, the cap), the debugger reads (each node asked once, paths masked, objects released after a failure, the script only looks), message guards, and an e2e on a page with each case (two named, one to check by hand, nothing clicked, the page left unattached).
   - Still not built from §8.6's CDP pass: the per-stop focus-ring comparison and activation testing.

### Revision 3.22 (from Revision 3.21)
1. **Forced-colors check (v0.3, §8.7b).** The **Views** tab has a fifth section, "Forced colors". One press reads what marks the edge of each button and field, asks the browser to show the page with forced colors on (`Emulation.setEmulatedMedia`, `forced-colors: active`, the setting behind Windows High Contrast), reads them again, and puts the setting back (also when a read fails). The script only looks (computed styles); nothing is clicked, focused or changed. It reads buttons, `[role="button"]`, text-like inputs, selects and textareas that can be seen and are not disabled, 80 at most per pass, in page order; links, checkboxes, radios and what is inside shadow trees are not read. Each is kept with where it is (masked like other paths), its tag (with the input type) and what marks its edge: `border`, `outline`, `shadow` (box-shadow only), `fill` (a background color different from what is behind it, or a background image only) or `none`.
   - **What is reported** (`analyzers/forced-colors.ts`, pure): a control whose edge was only a fill or a shadow and that has neither a border nor an outline with forced colors on, because forced colors keeps borders and outlines and replaces backgrounds and shadows. It is a **heuristic** warning: a labelled button can still be understandable without an edge, and the text says so; the fix is a border (`1px solid transparent` is shown in forced colors and invisible otherwise). A control that looked like plain text to begin with is not blamed. Up to ten are listed; the summary says how many controls were looked at, how many get their edge only from a color or shadow and how many of those lose it.
   - A run where the browser did not actually switch to forced colors (checked with `matchMedia('(forced-colors: active)')`) fails with a message and reports nothing, so an unsupported browser cannot look like a clean page.
   - Not part of the score or the saved report, like the other Views sections; runs one at a time with them. The busy flags of the Views sections are now computed from one list instead of being spelled out for each.
   - New messages `cdp/probe-forced-colors` and `cdp/forced-colors` with guards (the lists are bounded, edges limited to the five values).
   - Tests: the rules (fill and shadow lost, border or outline kept, plain text not blamed, a missing control skipped, the cap), the debugger reads (the setting is set then cleared, cleared after a failure and after a refusal to switch, paths masked, the script is read-only), message guards, and an e2e on a page with a flat button, a shadow-only field, a bordered button, a transparent-border button, a plain-text button and a disabled one (only the first two are named, the page is left unattached, the setting is back).
   - Still not built from §8.7b: the `:disabled`-styled variant. Forced colors is judged on borders and outlines only; it does not look at text or icon colors, `forced-color-adjust`, or focus rings in forced colors.

### Revision 3.21 (from Revision 3.20)
1. **Reduced-motion check (v0.3, §8.7b).** The **Views** tab has a fourth section, "Reduced motion". One press lists what is animating on the page, asks the browser to behave as if the person had chosen "reduce motion" (`Emulation.setEmulatedMedia`, `prefers-reduced-motion: reduce`), lists it again, and puts the setting back (also when a read fails). It reads `document.getAnimations()` through a fixed script that only looks: nothing is paused, played or changed. Each animation is kept with where its element is (masked like other paths), its kind (CSS animation, CSS transition or script), its name and how long it runs; only running animations on elements that can be seen are read, 60 at most per pass.
   - **What is reported** (`analyzers/motion.ts`, pure): an animation that never ends, or runs for more than five seconds (WCAG 2.2.2 Pause, Stop, Hide), that is running both before and with reduced motion asked for. It is a **heuristic** warning, because a small loading spinner is a legitimate exception; the text says so. Up to ten are listed, and the summary says how many long animations there were, how many stopped and how many carried on. An animation that only began once reduced motion was on is not blamed.
   - Not part of the score or the saved report: it comes from a run the person starts, like the other Views sections. Runs one at a time with the other Views checks.
   - New messages `cdp/probe-motion` and `cdp/motion` with guards (the lists are bounded); `PATH_FN` in `cdp-keyboard.ts` is now shared with the motion script.
   - Tests: the rules (what counts as long, stopped versus persistent, kinds told apart, the cap), the debugger reads (the setting is set then cleared, cleared after a failure, paths masked, the script is read-only), message guards, and an e2e on a page with an animation that ignores the setting, one that respects it and a short one (only the first is named, the page is left unattached and still moving, the setting is back).
   - Still not built from §8.7b: the `:disabled`-styled variant and the `forced-colors` smoke check (built in Revision 3.22).

### Revision 3.20 (from Revision 3.19)
1. **Text contrast in each interaction state (v0.3, §8.7b).** The "Hover and keyboard focus" check now also says when a state makes an element's text too faint: it reads the text color, the element's own background color and the text size under rest, hover, keyboard focus and press, and reports (**likely**, warning; WCAG 1.4.3) an element whose text drops below 4.5:1 (3:1 for large text) in a state. One finding per element, naming the states and the worst ratio.
   - **Only what a state brings about.** Text that is already too faint at rest is left to the scan's accessibility checks, so nothing is reported twice. A state counts only if its text color or background differs from rest.
   - **Only what the two colors settle.** It is judged when the element draws its own text (a field, or an element with text and no child elements, since a child may set its own color) and its own background is opaque with no background image, filter or transparency. Anything else is not judged, never guessed; the panel says for how many elements contrast was worked out. A button with no background at rest and a solid one on hover is judged for the hover. Transparency applied by an ancestor is not accounted for.
   - Component groups' member lists now carry `ownText`; the probe returns the colors only for those. The ratio math is the same as the scan's (`analyzers/contrast.ts`). Like the rest of this check it is not part of the score.
   - Tests: the ratio and when it is withheld, large text, already-faint-at-rest, a ghost button, disabled and unclear looks, what the probe reads, which members draw their own text, message guards, and the e2e fixture gained a button whose hover turns pale (found; the others are not).
   - Still not built from §8.7b: the `:disabled`-styled variant and the `prefers-reduced-motion` and `forced-colors` smoke checks.

### Revision 3.19 (from Revision 3.18)
1. **Rename a baseline and choose the pages it applies to (v0.5).** The Baseline tab has an "Edit" button next to the baseline picker, opening a small form with the name and an "Applies to" pattern (`*` stands for any part that changes, for example `https://shop.test/products/*`). A baseline was saved for the exact page it was taken on; this lets one cover a family of pages (the matcher already understood `*`, so only the editing was missing).
   - **Checks** (`editBaseline`, `patternProblem` in `analyzers/baseline.ts`, pure): the name cannot be empty (trimmed, 60 characters); the pattern must start with `http://` or `https://`, have something besides wildcards after it, stay under 300 characters, and **still match the page being viewed**, so a baseline cannot be edited out of sight. A refused edit changes nothing and says why next to the form.
   - Only the name and the pattern change. The saved summary (score, category scores, findings, component groups, date, schema version and screen size) stays exactly as it was, so a widened baseline compares the same way it did.
   - Not built for v0.5: a JSON import and the Next.js stretch (changing the screen size came in Revision 3.28).
   - Tests: the edit rules (rename, widen so another page matches, summary untouched, empty name, a pattern that would hide it, malformed and wildcard-only patterns, the length limit, a vanished baseline), the store (kept in storage, listeners told once, nothing told on a refusal), and an e2e run that refuses a hiding pattern, widens to the whole site and finds the baseline again on another page.

### Revision 3.18 (from Revision 3.17)
1. **Export of a baseline comparison (v0.5).** The Baseline tab has an "Export this comparison" section with the same three formats, the same "include the page address" choice and the same download path as the report export (no clipboard, nothing sent). It holds the verdict (regression, no regression or no change), both scores and the change, the category changes, the new, resolved and changed findings (rule, severity, confidence, title, how many places) and the component groups that moved, with the baseline's name and the date it was saved. A baseline keeps no selectors, element ids or evidence, so the export has none either. Every string, the baseline's name included, goes through the redactor again.
   - When scoring was recalibrated since the baseline was saved the export says so and gives no score or category changes, as the panel does. The JSON has its own `format` (`sde-deslop-comparison`) so a reader can tell it from a report.
   - Shared pieces: the export controls (format, address, download) are one component used by both exports; the HTML page shell, the escaping helpers and the redactor wrapper are exported from `report-export.ts`; `diffIsEmpty` moved into `analyzers/baseline.ts` so the panel and the export agree on "no changes".
   - Tests: the document (verdict, scores, categories, new, resolved, changed, component groups), no selectors or ids in any format, the page address left out, recalibration, secrets in names and titles, valid JSON, escaping in Markdown and HTML, file names, and an e2e run that saves a baseline, breaks the page and downloads all three formats.
   - Still not built for v0.5: a JSON import, renaming or editing a baseline's page pattern, and the Next.js stretch.

### Revision 3.17 (from Revision 3.16)
1. **Static keyboard rules (§8.6, static pass; no permission).** Two rules read the scan alone and count in the accessibility category; the keyboard walk in the Views tab stays the opt-in way to see what only key presses show.
   - `keyboard/role-not-focusable` (**definite**, warning): an element that is not a native control (a, button, input, select, textarea, summary and similar) has the role of a button, link, checkbox or switch and no tabindex at all, so Tab skips it (WCAG 2.1.1). A tabindex of -1 counts as a decision (a roving tabindex) and is not reported; items of menus, tabs and listboxes are not judged for the same reason.
   - `keyboard/clickable-not-focusable` (**likely**, warning): a plain container (div, span, li, img, svg, i, p) at least 8px each way shows the pointer cursor with no role and no tabindex. It is **not** reported when the parent shows the pointer too (the cursor is inherited, so the parent asked for it), when it sits inside something that is a tab stop or has a role of an action, or when something focusable is inside it (a card whose link carries the click). A click handler cannot be seen from the scan, so the text says that if it does nothing this can be ignored.
   - **Positive tabindex is left to axe-core.** §8.6 listed it as a static rule, but axe-core's `tabindex` rule already reports it, so a second rule would count it twice. The eval run showed this before the duplicate shipped.
   - Applicable checks: each rule counts as checked when the page had something for it to look at (a custom control with a role, or an element showing the pointer cursor), so a page with neither is not scored on them. The rules are in the settings list under "Keyboard" and can be switched off.
   - **Baselines:** reports taken before this change have no keyboard findings, so the first comparison after it shows any that now appear as new. The schema is unchanged, so this is not treated as a recalibration.
   - **Corpus:** a 20th synthetic page, `custom-widgets`, has a focusable custom button, a native button and a card with a link in it (none may be reported) and three seeded defects (a role=button div without tabindex, a pointer-cursor tile, a tabindex of 3 that axe reports). Result at 20 sites: 40 findings, still 1 false positive, gate PASS. The other 19 pages produced no keyboard findings. Same caveat as before: single reviewer, synthetic, written by the same person as the rules.
   - Tests: the rules on constructed elements (each case above, native controls, inherited cursor, invisible and tiny elements, frames with the same element ids) and the eval page.

### Revision 3.16 (from Revision 3.15)
1. **Keyboard walk (v0.3, §8.6 CDP pass, steps 1, 3 and 4).** A fourth section in the **Views** tab, "Keyboard walk", presses Tab through the page with real key events (`Input.dispatchKeyEvent`, `rawKeyDown` then `keyUp`, with `Emulation.setFocusEmulationEnabled` so the page counts as focused) and after each press reads where focus is with a fixed script. It records up to 150 stops and ends when focus has gone all the way round (`cycle`), left the page twice (`left-page`), stopped moving (`stuck`) or hit the cap (`limit`). The first time focus leaves the page the walk presses once more, which comes back in at the top, so a page where something already had focus is still walked from its first element.
   - **Findings** (`src/analyzers/keyboard-walk.ts`, pure, not part of the score): focus stuck on one element after two more Tab presses is a **critical, likely** keyboard trap (WCAG 2.1.2; a page with a single tab stop is not one); an element whose five sample points inside the window are all covered by something else is **likely** "focus obscured" (WCAG 2.4.11; partly covered is not reported); focus on an element with no size, hidden, transparent or outside the window after the browser scrolled to it is a **heuristic** (a visually hidden checkbox with a styled stand-in is the known false case, and the text says so); and, when the walk went all the way round with no dialog open, tabbable elements by the page's own measure that focus never reached are one **heuristic, informational** finding with the first one and a count. What is inside a frame is not judged.
   - **What it reads and keeps.** A short label (the aria-label, the text of a non-field element, or for a field its placeholder, name or type, never its value) and a position path, both masked with the same redactors as the scan, kept in the panel only. Positions come from one script text shared by the walk and the tabbable list, so they can be compared.
   - **What it does not touch.** Only Tab is pressed; nothing is activated or typed. Focus is put back on the element that had it (or blurred), the scroll position is restored and focus emulation is switched off, in a `finally`. A page that acts on key presses sees the Tab presses; the panel says so.
   - **Not built from §8.6's CDP pass:** the per-stop focus-ring comparison (the forced `:focus-visible` check in Revision 3.15 covers it for the grouped controls), listener inspection of custom `role=button` elements (`DOMDebugger.getEventListeners`), and activation testing.
   - **Refactor.** The one-request panel store became generic (`stores/probe-store.ts`): a request builder, which message is the answer, an analysis function and the failure texts. The state check and the walk are two instances; a reset now also ends a run that was waiting. New messages `cdp/walk-keyboard` and `cdp/keyboard` (stops, tabbable list and strings bounded). One run at a time across all four sections.
   - Tests: the walk against a fake page (order, wrap, leaving and re-entering, stuck, a single stop, a frame, the cap, masking, restoring focus and scroll, also after a failure, read-only scripts), the analysis, message guards, the generic store, and two e2e runs: a page with a sticky bar over the last link, a skip link off screen and a control that moves focus on (obscured, unseen, not reached, focus and scroll restored), and a textarea that keeps Tab (trap).

### Revision 3.15 (from Revision 3.14)
1. **Hover and keyboard-focus check, and element-to-node mapping by selector (v0.3, §7.3, §8.7b).** The **Views** tab has a third section, "Hover and keyboard focus". It takes the buttons, inputs and selects the scan grouped (up to 12 per group, 40 in all), and for each reads its computed style at rest, then with the browser made to treat it as hovered, as keyboard-focused (`:focus` and `:focus-visible` together) and as pressed (`:hover` and `:active`, compared with the hovered look), through `CSS.forcePseudoState` and `CSS.getComputedStyleForNode`. The properties compared are colors, background, border colors, outline, shadow, text decoration, opacity, transform and filter.
   - **Findings** (`src/analyzers/interaction-states.ts`, pure): an element with no visible change under keyboard focus is "likely" (WCAG 2.4.7); an element that does not change on hover while at least 60% of three or more of its group do is "heuristic" and informational. Disabled elements are skipped. These are shown in the section and are **not part of the score**, because they come from a run the person starts and not from the scan, so the scoring and the analysis worker are unchanged.
   - **Deviation from §7.3: nodes are found by selector, not through the isolated world.** The planned route (execution-context events, `__uilint.lookup`, `DOM.requestNode`) needs event handling in the session manager and is only worth building for what selectors cannot reach. The probe uses `DOM.querySelectorAll` on the member's selector and accepts it only when it matches **exactly one** element in the page's own document; anything else (several matches, none, another frame, a shadow tree, a selector masked by redaction) is counted as "could not be found to try", never guessed. The isolated-world route stays on the list for matched styles (tier 1), which need it.
   - **Cleanup.** Each forced state is cleared as soon as it has been read, and again in a `finally`. So that a style read right after a state is forced is not a frame of a transition, the probe adds one inspector style sheet (`transition: none !important; animation: none !important`) to the page's frame and empties it at the end; if that cannot be added the probe goes on and can only miss a change, never invent one. An outline that is not drawn (`outline-style: none`) is compared as nothing, because a `:focus-visible { outline: none }` rule leaves a non-zero `outline-offset` behind that would otherwise look like a focus ring. (Both found by the e2e run: the document node carries no frame id, so the frame comes from `Page.getFrameTree`.)
   - **Sessions.** The manager gained `withSession(tabId, fn)`: it uses the session a sizes or schemes run already has and leaves it open, or opens one for the request and ends it afterwards, also when the request fails. A new pair of messages carries the request (`cdp/probe-states`, at most 40 targets with bounded strings) and the answer (`cdp/states`); failures come back as `cdp/state` (failed) with the same conflict, permission and error kinds. One run at a time across all three sections.
   - `ComponentCluster` gained an optional `members` list (element id and selector, page frame only, at most 40) so the probe knows what to try; it is not stored in baselines or put in exports.
   - Tests: the probe against a fake page (what counts as a change, pressed against hovered, disabled, no match or several matches, a refused selector, the transition rule and its removal, cleanup after a failed read, the outline leftovers), the analysis, target choice and caps, message guards, `withSession` (own session, borrowed session, failure, conflict), cluster members, and an e2e run on `interaction-states.html` (three styled buttons, one with hover and focus stripped, one disabled): the right findings, nothing left forced or attached, the page's own transition untouched.
   - **Not built:** contrast in each state, the `:disabled`-styled variant, the `prefers-reduced-motion` and `forced-colors` smoke checks, and elements in other frames or shadow trees.

### Revision 3.14 (from Revision 3.13)
1. **Light and dark audit (v0.3, §8.7b).** The **Sizes** tab became **Views** and has two sections: screen sizes (unchanged) and "Light and dark". The second shows the page with `prefers-color-scheme` light and then dark (`Emulation.setEmulatedMedia`), scans each fully, and compares them with the same table and the same "only in some" list, so text that is readable in one scheme and not the other is listed with where it fails.
   - The session manager tracks which overrides it set (size, touch, media) and undoes each on its own when released, so one failing does not leave another in place; a conflict, a failed step, a cancel from the browser bar and the panel closing end it exactly as for sizes. One run at a time across both sections.
   - The panel's run store is now generic over steps (`stores/emulation-store.ts`): a step is an id, a label and the message to send. Sizes and schemes are two lists of steps and two stores; `cdp/scheme` is the one new message.
   - What it does not do: `prefers-reduced-motion` and `forced-colors` smoke checks (named as optional in §8.7b), and the forced `:hover` / `:focus-visible` / `:active` states, which need the element-to-node mapping spike first. Both remain to do in v0.3. A scheme run does not change the page's own setting: the preference is cleared when the run ends, so a page the person had forced into dark through DevTools rendering emulation would be reset (same limit as device mode).
   - Tests: session manager (apply, settle, partial undo, conflicts), message guards, the generic run store with the scheme steps, and an e2e run on a fixture whose text is hard to read only in dark (`dark-mode.html`), checking the finding is "in Dark, not in Light", the preference is restored and nothing stays attached.

### Revision 3.13 (from Revision 3.12)
1. **Debugger sessions and the multi-viewport audit (v0.3, first part; §7.3, §8.7).** A new **Sizes** tab runs the page at Mobile 375×812 @3x (mobile, touch), Tablet 768×1024 @2x and Desktop 1440×900 @1x, scans each fully (accessibility included) and compares them: a score table and the findings that appear at some sizes and not others, with where they do and do not. After the run the page is scanned again at its own size, so the main report is the real page.
   - **Session manager (`src/background/cdp.ts`)**, written against a small `DebuggerApi` interface so it is unit-tested without a browser. `attach` is in a try; a failed attach names the conflict ("Another debugger is already attached… close Playwright, Puppeteer or other developer-tool extensions") or says the page cannot be debugged; every failed step releases; `release` clears the override and touch emulation and always detaches in a `finally`; `onDetach` (the person pressing Cancel on the browser's bar, a closed tab) is forgotten and reported to the panel; a timer ends a session nobody finished after 180 s; when the panel's port goes away its sessions are released. A release for a tab the worker does not remember (it may have restarted) still tries to detach, which also ends an emulation left in place.
   - **One session per run, not per size.** The plan said attach, run, detach per feature; a run is one feature, so the session stays open across the three sizes instead of flashing the browser's debugging bar three times.
   - **Settling.** After each override the worker evaluates a fixed expression in the page: two animation frames, fonts ready, then 300 ms without a DOM change, never longer than 2 s. It observes only; nothing from the page or the person is put into it.
   - **Permission.** `debugger` stays optional; the panel requests it from the click that starts a run, after saying what the browser will show. The test build has it granted in advance (the prompt cannot be clicked by automation); the prompt stays on the manual checklist.
   - **Run control (`stores/viewport-store.ts`).** One run at a time (a second click during the permission prompt does nothing); it stops on a conflict, a cancel from the bar, a scan that fails or a worker that does not answer within 30 s, keeps the sizes already done, and always sends the release. Moving the side panel to another page cancels it and shows nothing of it.
   - **Known limit: DevTools device mode.** Ending a run clears the emulation override, which would also clear one the person set in DevTools' device mode (CDP has no way to read the existing override). The tab says to turn it off first. The e2e test runner's own window sizing is the same kind of override, so its test asserts the override is gone, not that a particular width came back.
   - Reports from a run carry `viewport.emulated: true`. Baselines are still keyed by the label of the real scan.
   - **Not built from v0.3:** the day-1 element-to-CDP-node spike, matched-style provenance (tier 1), forced states and dark mode (§8.7b), the interactive keyboard check, custom presets, and the Chrome and Edge matrix run (only Chrome, headless, was exercised).

### Revision 3.12 (from Revision 3.11)
1. **Report exports (v0.5).** The Health tab has an "Export this report" section: Markdown, JSON or one self-contained HTML file, saved through the browser's download (no clipboard, nothing sent; RULES rule 4). Available once the scan and the accessibility stage are done.
   - Content: score and its explanation, the seven category scores, every failing finding (rule, severity, confidence, title, explanation, evidence, up to 25 selectors, the fix, an https documentation link), the needs-review findings in their own section, the component groups with their most common values and up to 20 outliers, and coverage counts. No element ids, computed styles, accessible names or page text. The page address (already without query string or fragment) is on by default and can be left out; the file name carries only the date.
   - Redaction: every string is passed through the redactor again, whatever earlier stages did. The JSON is built from the same document object as the other two, so the three cannot disagree.
   - HTML: all text is escaped; no script, image, link tag, font or external stylesheet; a `<meta>` policy of `default-src 'none'; style-src 'unsafe-inline'`; links only to `https://` documentation addresses without quotes or spaces.
   - Tests: unit tests plant an API key and an email in every field and assert they are masked in all three formats, that hostile markup stays text, and that JSON stays valid; an e2e test scans the privacy fixture and checks the three downloaded files against its planted secrets.
   - Not built: exporting a baseline comparison, a JSON import, and the privacy fixtures for a real recalibration. The shared download helper (`utils/download.ts`) is also used by the token export.

### Revision 3.11 (from Revision 3.10)
1. **Baselines and the regression diff (v0.5, first part).** A new **Baseline** tab in the report. "Save baseline" keeps a summary of a finished scan; later scans of the same page at the same screen size are compared with it.
   - A baseline holds a name, the page address (query and fragment removed; `*` in a stored pattern matches any run of characters), the viewport label, `schemaVersion`, the score and the seven category scores, each failing finding as `{ dedupeKey, ruleId, severity, confidence, title, occurrences }`, and each component group as `{ clusterId, componentType, consistencyScore, totalInstances }`. It holds no selectors, element ids or evidence; a test asserts that. At most 20 are kept (oldest dropped), at most 500 findings each, and storage is read through a sanitizer that drops anything malformed. Stored in `chrome.storage.local` under `sde-deslop-baselines`.
   - Saving needs a finished scan: the whole page scanned and the accessibility stage done. A partial result would make every later comparison look like a regression or an improvement.
   - The diff (`src/analyzers/baseline.ts`, pure) matches findings by `dedupeKey` over the failing lists (critical and the rest; needs-review is not compared). It reports new findings, resolved findings, findings whose severity or confidence changed (flagged "worse" when severity rose), category score changes where both sides were scored, and component groups that appeared, disappeared or moved by at least 5 points of consistency. "Regression" means a new finding, a finding that got more severe, or a lower score.
   - **Recalibration:** when the baseline's `schemaVersion` differs from the report's, scores and category scores are not compared (a notice says so), findings still are, and a lower number alone is never called a regression.
   - Not built yet: editing a baseline's page pattern (it is saved as the exact page; the matcher already understands `*`), renaming, per-viewport multi-capture, and the exports (Markdown, JSON, HTML) that complete v0.5. The exit criterion "diffs remain stable across recalibration notices" is covered by a unit test of the diff, not by a real recalibration.
   - `docs/PRIVACY.md` now lists baselines as stored data.

### Revision 3.10 (from Revision 3.9)
1. **The eval corpus now covers the card, badge and token rules.** A page's labels file can carry `tokens` (CSS variables, a Tailwind theme or W3C JSON); the eval imports them through the settings screen, as a person would, before reading the findings. Four synthetic pages were added (19 sites): `cards-gallery`, `kanban-board`, `tokens-brand` (five seeded token defects on a compiled stylesheet) and `tokens-clean` (the same tokens used through `var()`, which must give no token finding).
   - Result: the gate passes. `token/hardcoded-color` 5 TP, 0 FP; each `token/off-token-*` rule 1 TP; `component/outlier-border-radius` on a card and on a badge 1 TP each. `component/outlier-box-shadow` has 1 FP: a kanban card that is lifted while it is dragged. The difference is real, but it is a state and not an inconsistency, so the card/badge rules will report such cases. Heuristic tier overall is 3 TP and 1 FP (75%, target 60%).
   - These are single-reviewer, synthetic figures, built by the same person who wrote the rules. They show the rules do what they say on pages written to exercise them; they are not an estimate of real-world precision, and the §13.3 gate on real sites is still not run. The corpus is at 19 of the 30 sites the v0.2 exit asks for.
2. **APCA advisory: not built.** The `apca-w3` license ("Limited W3 License") limits use to web content under WCAG, requires that any implementation follow its reference algorithm and constants unmodified, restricts use of the names APCA and SAPC to compliant code, and gives its owners a right to audit commercial integrations. This extension would be shipped to a store, so whether those terms are acceptable is a decision for the project owner. Until that is decided nothing from the package is installed or copied, and the contrast checks remain WCAG 2.x only.
3. **Cross-origin CSS fetch: on hold.** Reading a stylesheet that the page loads from another origin means the service worker requests that file itself, from a host the person has granted. RULES rule 1 says the extension sends no network requests except AI provider calls the user enabled, and `docs/PRIVACY.md` says the same. The request would be for a file the page already loads, with credentials omitted, but it is still a request the extension makes, so it needs an explicit decision and a change to those two documents before any code. The tier-2 index is unaffected: sheets it cannot read are counted and never guessed at.

### Revision 3.9 (from Revision 3.8)
1. **Cross-origin frame grants (§5.1, §7.2).** A frame from another site was silently left out. Now each frame's content script reports the sites of the cross-origin `<iframe>`s it could not enter (origin only, from the frame's address; http and https only), and the report's `coverage.framesSkipped` lists those sites that no scanned frame covers. The Health tab shows them with an **Allow and scan** button per site. The button calls `chrome.permissions.request` for that one site (the browser shows its own prompt), the service worker registers and injects the content script, waits until every injected frame answers a `content/ping`, and the panel scans again. Nothing is requested on its own, and declining changes nothing.
   - Why the ping: the content script's real module loads asynchronously, so a scan sent right after injection would miss the new frame.
   - Test limits: the browser prompt cannot be clicked by automation, so the e2e build has the second site granted in advance and the frame is added after the page's own site is enabled. That covers listing, registration, injection and the rescan; the prompt itself stays on the manual checklist.
   - `reason` is always `not-granted` for now; a frame that is granted but fails to answer is not distinguished.

### Revision 3.8 (from Revision 3.7)
1. **Stylesheet index, tier 2 (§8.2), for colors.** The content script reads the page's own CSSOM (stylesheets and `adoptedStyleSheets`, per document and per shadow root, open or closed) and records which colors an element gets from a plain literal in a rule. Scope is deliberately narrow: `color`, `background-color` and `border-color` only; lengths are not indexed yet. Specifics:
   - Cascade, as §8.2 specifies: `!important`, then `@layer` order (unlayered wins for normal declarations, loses for important), then specificity, then source order. `@media` and `@supports` are evaluated. A rule inside `@container` or `@scope`, an inline `style` attribute, or a nested style rule that declares the property makes that property undecided (nested rules make it undecided for the whole page, since their selectors cannot be placed).
   - A winner counts only when its literal equals the element's computed color; otherwise it is dropped. Colors from `var()`, inherited colors, `currentColor`, gradients, translucent colors and anything unreadable are never reported.
   - Cross-origin stylesheets that the page does not expose through CORS cannot be read; they are counted (`stylesheets.unreadableSheets`) and their rules are unknown. The computed-value check is what keeps a literal from being claimed when such a sheet overrides it. Fetching them in the service worker for granted origins (the "cross-origin CSS fetch" item) is not built.
   - Pages with more than 40,000 style rules are not indexed.
   - The page's own color custom properties (`:root`, `html`, `body`, `:host`) are collected as the page's tokens, so the check works without an imported token set.
   - New rule `token/hardcoded-color` (warning, likely, provenance `stylesheet-index`): a color set as a literal where a token (the person's, first, or the page's own custom property) has exactly that value. This is the only rule that makes the "hardcoded where a token exists" claim; the value-match rules still say "not in your token set". The `color-token` category is therefore scored when the index ran and the page defines color variables or tokens were imported. `coverage.provenanceSource` is `stylesheet-index` when it ran.
   - Cost: collecting 10,000 nodes single-pass at 4× CPU throttle went from about 1.7–2.0 s to about 2.0–2.4 s (noise on this machine is up to 2×). The viewport-first budgets are unchanged and still pass. The stress suite's pages have few rules, so a page with a very large stylesheet is not measured.
   - The eval corpus produced no `token/hardcoded-color` finding, so the rule has no corpus precision figure; it has seeded fixtures instead (`tokens-hardcoded.html`, `tokens-nested.html`).

### Revision 3.7 (from Revision 3.6)
1. **Design tokens, tier 3 only (§8.1, §8.2).** Settings has a Design tokens section: paste or load CSS variables (including Tailwind v4 `@theme`), a Tailwind theme, or W3C design tokens JSON, or press "Start from this page" to turn the discovered palette, spacing scale, radii and font sizes into an editable CSS draft. Nothing is saved until the person presses Save. Tokens are kept in `chrome.storage.local` with the other settings, never leave the browser, and survive "Reset to defaults" (they are the person's own data, not a setting). Specifics:
   - Reading never runs code. A Tailwind config in JavaScript is read only as a plain object literal; `require`, functions, imports and template strings inside it are refused with a message.
   - Names decide what a length is (a radius, a font size or spacing). A length whose name says none of these is skipped and listed as a warning rather than guessed. Colors with transparency are not tokens.
   - Export is a text box and a file download (CSS, Tailwind theme, W3C JSON). It is deliberately not a clipboard copy, so no new outbound path exists (RULES.md rule 4).
   - New rules `token/off-token-color`, `token/off-token-spacing`, `token/off-token-radius`, `token/off-token-font-size`: **info**, **likely**, each labelled `value-match` in its evidence. A color matches a token within ΔE 2.3, a length within 0.5 px. A value must be used by at least 2 elements, and at most 6 values are listed per rule. The wording is "not in your token set"; the check never claims a hardcoded value where a token exists, which needs tier 1 or 2.
   - The `color-token` category is scored once a token set has colors; without one it shows "needs tokens". Spacing, radius and font-size token checks add to the existing `spacing-radius` and `typography` categories. `coverage.provenanceSource` is `value-match` when tokens are set.
   - Not yet built: the stylesheet index (tier 2), which is what would allow the "hardcoded color where a token exists" claim. The eval corpus has no token set, so these rules have no corpus precision figure.

### Revision 3.6 (from Revision 3.5)
1. **Card and badge clustering (§8.5).** Cards and badges are detected from their styles and grouped like buttons. Differences from the group's most common value are reported as `component/outlier-*` findings of severity **info** (not warning), because the detection is a guess from styles alone. Specifics:
   - Cards compare corner radius, padding, border width and shadow; their height follows their content, so it is not compared. Cards are grouped by width tertile.
   - A card is "likely" with at least 3 same-parent look-alike siblings (same `structuralSignature`), otherwise "heuristic"; a group is as weak as its weakest member. Badges are always "heuristic".
   - Anything already detected as a button or form control is never a card or badge. A badge wrapped in a badge counts once.
   - Variant counts for cards and badges now come from clustering instead of being fixed at 0.
   - No finding appeared on the 15-site corpus, so the gate is unchanged. The rules have a seeded fixture (`tests/fixtures/cards-badges.html`), not corpus coverage. Their precision on real sites is unmeasured.

### Revision 3.5 (from Revision 3.4)
1. **Rule caps by severity (§12.1).** `ruleCap` was one 30-point cap for every rule, so a rule that only warns (27 links whose accessible name differs from their visible text) cost as much as a critical failure, and an informational rule (22 duplicate ids) took 11 points. The cap is now 30 / 15 / 6 for critical / warning / info, by the highest severity among the rule's issues. Critical caps on the final score (§12.2) are unchanged. Calibration changed, so `schemaVersion` bumps and baselines will show a recalibration notice.

### Revision 3.4 (from Revision 3.3)
1. **Typography and spacing checks (§8.8).** Font families, body line-height, off-scale font sizes, off-grid spacing and rarely used radii. The font-size scale rule measured 0% precision on corpus v1 (it flagged the clean design-system page), so it ships muted (§8.9 rule: below the tier target means cut or muted).
2. **Settings (v0.2).** A settings view in the panel: rule on/off toggles and four thresholds (font families, body line-height, group agreement, smallest group). Saved in `chrome.storage.local` under `sde-deslop-settings`; changing one re-scores the scan on screen without a rescan. Caps and the mutation debounce are not user settings yet.
3. Findings that differ in several properties on the same elements are one issue (`component/outlier-multiple`); icon-only buttons are compared apart from labelled ones; visually hidden (1px) text is not clipped text.

### Revision 3.3 (from Revision 3.2)
1. **Side panel.** The report can be shown in the browser's side panel, opened from the toolbar icon, as well as in DevTools. The same panel page serves both and follows the active tab. This adds the `sidePanel` and `activeTab` permissions (§7.1, §7.2), which reverses the Revision 2 removal of `activeTab` for this one purpose. Switching tabs or sites clears the previous results and highlight. Edge: `chrome.sidePanel` support differs from Chrome's, so Edge users may need DevTools.

### Revision 3.2 (from Revision 3.1)
1. Viewport-first scanning (§9.1a) and the budgets of §3 redefined: the 10k-node native (1.5 s) and axe (5 s) budgets apply to the first results of the viewport request; whole-page time is informational. Reason: measured in §3, the single-pass budgets cannot be met by tuning (collection has a 1.4 s floor at 4×, one axe run has a fixed cost per page).
2. Oversized containers are left to the rest request of the accessibility stage (§9.1a), because their exclusion lists made them cost more than the whole first screen.

### Revision 3.1 (from Revision 3)
1. Discovery spacing tolerance is `min(1 px, base / 8)` and the type-scale fit also needs regular gaps (§8.1). Both found while unit-testing `discovery.ts`.
2. Styled-link buttons (§8.5) also accept `display: block` when the box is ≤ 64 px tall, because items of a flex or grid container are blockified. Found by the e2e fixture.
3. Cluster outlier issues are `likely` (native/ARIA) or `heuristic` (styled links), not `definite`: detecting a component is certain, calling a deviation a bug is a judgement (§8.5).
4. The axe stage (§5.2, §8.3) is specified further: rules that need the whole document (landmarks, title, lang, heading order, duplicate ids) run once; element-level rules run per subtree chunk (600 elements, tuned in step 17) with a yield between chunks; containers too big for one chunk are checked on their own, without their children. `preload: false` keeps axe from fetching the page's stylesheets (no network, rule 1). Results leave the page as ids and numbers only: no HTML snippets and no failure messages.
5. **Known gap:** same-origin iframe documents are scanned by their parent through `contentDocument`, and axe-core cannot run across that boundary, so they are not covered by axe. Coverage reports only the elements axe could inspect (`axeElements`). Cross-origin frames that were granted run axe themselves.
6. The accessibility category's applicable checks are the distinct axe rules that passed or failed, plus the native contrast check when closed shadow roots contain text. Until the stage returns results the category is "not applicable" and the score is shown as provisional.
7. Critical accessibility rules (§8.3): "primary interactive control with no accessible name" means a control with no name inside the `main` landmark or a form. Contrast is critical below 3:1 for normal text and below 2:1 for large text, as written.
8. The build disables Vite's module preloading (`build.modulePreload: false`). Its dynamic-import helper otherwise injects `<link rel="modulepreload">` into the host page's head when the axe chunk loads, which breaks rule 2.

### Revision 3 (from Revision 2)
1. Raised `minimum_chrome_version` to 129 so `scheduler.yield()` is available, and kept a fallback.
2. Closed shadow roots get a native fallback contrast check, and coverage reports what axe couldn't see instead of counting it as passing.
3. axe-core is a separate, streamed, chunked stage with its own performance budget. The native scan budget excludes axe.
4. Specified element ↔ CDP node mapping (isolated-world `RemoteObject` → `DOM.requestNode`, with a selector-based fallback), plus a day-1 spike.
5. Limited cascade resolution in the stylesheet index on purpose: anything that can't be resolved becomes `unknown`.
6. Defined `DiscoveredPatterns`.
7. Added auditing of interaction states (`:hover`, `:focus-visible`, `:active`) and dark mode / forced colors via CDP.
8. Changed the MVP estimate to 8–10 weeks for one person.

### Revision 2 (from Revision 1)

1. **`rawCssVarsUsed` removed.** Computed styles cannot reveal `var()` usage. It is replaced by `TokenProvenance` with four explicit tiers.
2. **`activeTab` removed.** Replaced with per-origin optional host permissions and dynamic content-script registration.
3. **Closed shadow DOM is now scanned** via `chrome.dom.openOrClosedShadowRoot`.
4. **Cross-origin iframes are scannable** per granted origin through per-frame content scripts.
5. **Accessibility is built on axe-core**, with large-text thresholds, robust background resolution and a needs-review outcome. APCA is advisory only.
6. **Keyboard testing is safe.** Real Tab events through CDP, listener inspection instead of activation, and guarded, opt-in activation on dev origins only.
7. **The host DOM is never mutated.** IDs live in a WeakMap registry.
8. **Scoring math is fully specified,** including the confidence multiplier, renormalization for non-applicable categories, a single headline score, and calibration.
9. **Card and badge detection is defined,** with detection confidence. Outliers are found by mode, and variants are separated by color clustering.
10. **Performance budgets are realistic and measurable,** with progressive results and worker-based analysis.
11. **The AI setup gotchas are documented:** Ollama origins, LM Studio CORS, the Anthropic browser-access header, and `127.0.0.1`.
12. **An eval corpus and precision gates** are added as release criteria.
13. **The scope is re-sequenced:** a tight MVP and an opt-in CDP phase, with Next.js as a stretch goal and reuse of existing source-locator plugins evaluated first.
14. **Added:** positioning, distribution and store readiness, a risk register, and per-phase exit criteria.
