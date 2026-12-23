# Eval corpus

`npm run eval` scans every page in `corpus/` through the real extension, judges each finding against its labels, and fails the run if
precision, recall or labelling falls short of PLAN §3. The report is written to `report/latest.md` (git-ignored).

## What this corpus is

**Synthetic.** The 30 pages were written for this repository with a known ground truth, and the labels were written by one reviewer. It
exercises the rules that are on by default, catches regressions, and includes bait pages (a wide banner inside its own scroller, a gradient
headline, a clean design system, deliberate button variants, a scrolling data table, a hidden drawer and dialog) to catch false positives. It does **not** satisfy PLAN §13.3, which asks for 30 real sites judged by two reviewers.

## Files

- `corpus/<id>.html`: the page. Served at `/corpus/<id>.html`.
- `corpus/<id>.labels.json`:
  - `kind`: `synthetic` or `real`. A report made only of synthetic sites says so at the top.
  - `viewport`: the window the page is scanned in.
  - `tokens` (optional): the team's design tokens as CSS variables, a Tailwind theme or W3C JSON. They are imported through the settings screen after the scan, so the token rules have something to compare with. Without it a page is scanned with no tokens.
  - `seeded`: defects put on the page deliberately. Each must be found (recall), and a finding that matches one is a true positive.
  - `verdicts`: `{ ruleId, contains?, verdict: "TP" | "FP", note }` for every other finding the tool reports.
  - `ruleId` may end in `*`; `contains` is matched against the finding's selectors.

## The gate

Every failing finding must be judged. A finding with no label is "unlabeled" and fails the run, so the corpus cannot drift silently
(`EVAL_ALLOW_UNLABELED=1` relaxes that while you label). Precision is TP / (TP + FP) per confidence tier, with the PLAN §3 targets
(definite 98%, likely 85%, heuristic 60%); a rule below its tier's target is listed as experimental. Recall must reach 90%.
needs-review findings are never scored, so they are counted but not part of precision.

## Adding real sites

1. Save the page as a static snapshot (for example with SingleFile) into `corpus/<id>.html`, with its assets inlined.
2. Create `<id>.labels.json` with `"kind": "real"`, run `npm run eval`, and judge every finding. Two reviewers should judge independently and resolve disagreements before the labels are committed.
3. Only snapshot pages you are allowed to store and redistribute.
