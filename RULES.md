# RULES.md — SDE-Deslop

A Manifest V3 DevTools extension for Chrome and Edge. It audits rendered pages for design-system health, component consistency, accessibility and layout bugs. Everything runs client-side, with no backend.

**`PLAN.md` is the source of truth** for architecture, data contracts, thresholds and scoring. Read the relevant section before you implement anything. If the code needs to differ from the plan, update `PLAN.md` in the same change and say why.

---

## Commands

```bash
npm install
npm run dev          # Vite + CRXJS dev build → load dist/ as unpacked extension
npm run build        # Production build
npm run typecheck    # tsc --noEmit (strict)
npm run lint         # ESLint
npm test             # Vitest unit tests (analyzers, scoring, redactor)
npm run test:e2e     # Playwright, Chromium with --load-extension
npm run test:stress  # Perf budgets on 5k/10k-node fixtures (PLAN §3)
npm run eval         # Precision report on tests/eval corpus (PLAN §13.3)
npm run bench:collect  # Diagnostics: where scan/analyze/axe time goes (tests/bench/README.md)
```

Before you call any task done, run `npm run typecheck && npm run lint && npm test`. Run `test:e2e` whenever the work touches content scripts, the service worker, permissions or CDP.

---

## Hard rules (never break these)

1. **No backend, no telemetry, no remote code.** Never `eval`, never load scripts from a CDN, never send network requests except the AI provider calls the user enabled.
2. **Never write to the host page's DOM.** No attributes, classes or styles. Element IDs live in `content/element-registry.ts` (WeakMap). The only DOM node we add is `<ui-lint-overlay>`, and scans skip it.
3. **Analyzers are pure.** Code in `src/analyzers/**` must not import Chrome APIs or touch `document`/`window`. It takes a `PageSnapshot` in and returns data. ESLint enforces this with `no-restricted-globals` and `no-restricted-imports` on that folder.
4. **Every outbound payload goes through review.** Clipboard and AI send functions accept only the branded `ReviewedPayload` type, and only `PayloadReviewModal` can create one. Don't add another way to make it.
5. **Never activate page controls** (Enter/Space/click) unless it's the guarded, opt-in, dev-origin-only flow in PLAN §8.6.
6. **Least privilege.** Don't add entries to `permissions` in `manifest.json` beyond `storage`, `scripting`, `sidePanel` and `activeTab` (the last two exist for the side panel; docs/PERMISSIONS.md says why). Host access uses runtime `chrome.permissions.request` for each origin. `debugger` is optional.
7. **CDP sessions:** attach in `try`, detach in `finally`, and never stay attached between features (PLAN §7.3).
8. **Don't guess.** When a check can't be decided, return `outcome: 'needs-review'` or provenance `'unknown'`. `needs-review` is never scored.
9. **Store secrets in `chrome.storage.local` only.** Never `sync`, never page `localStorage`, never in logs or exports.
10. **Source hints only on dev origins** (localhost, 127.0.0.1, [::1], *.local, user allowlist).

---

## Code conventions

- TypeScript `strict`, no `any`. Use `unknown` plus type guards at message boundaries.
- Messages: add new message kinds to the union in `src/types/messages.ts` with a runtime guard. Unknown messages are dropped.
- Keep pure logic in small, testable functions. Thresholds come from `RuleConfig` defaults, never inline magic numbers.
- Every new rule needs:
  - a `ruleId`, category, severity, confidence and an `explanation` template
  - a concrete `fix` string
  - a unit test (pass and fail cases)
  - a seeded fixture in `tests/fixtures/`
- Long-running DOM work in content scripts must yield every ~8 ms via `utils/yield.ts`.
- Panel UI: React 19 function components plus Tailwind. Keep state in a small store per view. Heavy computation goes in `analysis.worker.ts`.
- Tailwind is scoped to the panel. The overlay uses its own closed-shadow CSS only.

---

## Build order (implement in this sequence)

Work one checkbox at a time. Each step should end with green tests and a short commit.

### v0.1 — MVP (PLAN §14)
- [x] 1. Scaffold: Vite + CRXJS + TS strict + React 19 + Tailwind (panel) + Vitest + Playwright + ESLint purity rules for `analyzers/`
- [x] 2. `types/` contracts copied from PLAN §6 (`snapshot.ts`, `audit.ts`, `tokens.ts`, `config.ts`, `messages.ts` + guards)
- [x] 3. DevTools page + empty panel + typed port to the service worker
- [x] 4. PermissionGate: per-origin grant → `registerContentScripts` (allFrames, persistAcrossSessions)
- [x] 5. `element-registry.ts` + `utils/yield.ts`
- [x] 6. `scanner.ts`: time-sliced walk, open and closed shadow (`chrome.dom.openOrClosedShadowRoot`), same-origin frames, pseudo pre-filter, computed-style subset, `structuralSignature`
- [x] 7. `exclusions.ts` + `redactor.ts` (incl. selector redaction) with unit tests
- [x] 8. `analysis.worker.ts` + `discovery.ts` → **Health Report view** (render progressively)
- [x] 9. `layout.ts`: overflow culprits, clipped text
- [x] 10. `component-cluster.ts` for button and input → ComponentReport (worst-first)
- [x] 11. `analyzers/index.ts` scoring exactly per PLAN §12 (unit-test every formula)
- [x] 12. `axe-runner.ts` (separate streamed stage) + `a11y-normalize.ts` + needs-review tab + closed-root contrast fallback
- [x] 13. IssueList + `overlay.ts` highlight
- [x] 14. `prompt-builder.ts` + PayloadReviewModal + Copy Prompt
- [x] 15. Stress suite + eval corpus v1 (15 sites) + `npm run eval`  <!-- built; corpus is synthetic and two §3 perf budgets are unmet: see PLAN.md "Measured against these budgets" -->
- [x] 16. `docs/PRIVACY.md`, `docs/PERMISSIONS.md`, store assets  <!-- icons, listing copy, 4 screenshots; no promo tiles, no hosted policy URL yet: see docs/store/LISTING.md -->

Add to the commands list: `npm run store:icons` (regenerate icons) and `npm run store:assets` (retake store screenshots).

**v0.2 → v0.5:** follow the PLAN §14 bullets in order. At the start of v0.3, run the CDP node-mapping spike (PLAN §7.3) before building anything that depends on it.

---

## Definition of done (per task)

- Behavior matches the PLAN section it implements, including its thresholds and confidence levels.
- Typecheck, lint and unit tests pass. E2E passes if the browser runtime was touched.
- New rules have a fixture, and precision on the eval corpus doesn't drop below the PLAN §3 targets.
- No new permissions, no DOM writes, no unreviewed network or clipboard path.

---

## Known gotchas

- **`activeTab` doesn't work from DevTools.** Use per-origin host permissions (already designed). It does apply to the side panel, but only for the tab whose toolbar icon was clicked, so the side panel asks the person to click it on a tab it cannot see yet.
- **Computed styles hide `var()`.** Token provenance must come from the stylesheet index or CDP, never from `getComputedStyle`.
- **axe-core can't see closed shadow roots.** Use the native fallback and report the coverage.
- **Ollama** needs `OLLAMA_ORIGINS=chrome-extension://*`, and **LM Studio** needs CORS enabled. Show the fix-it card when a probe fails.
- **Anthropic BYOK** needs the `anthropic-dangerous-direct-browser-access: true` header.
- **Hot reload replaces DOM nodes.** Fix verification has to re-locate elements (source hint → selector → signature).
- **Service worker sleeps.** Keep state in the panel or in `chrome.storage.session`, not in SW globals.
- **Playwright + extensions:** use `chromium.launchPersistentContext` with `--disable-extensions-except` and `--load-extension`.
