# Privacy Policy: SDE-Deslop

_Version 0.1.0. Applies to the extension as built from this repository._

## Summary

- The extension runs entirely in your browser. There is **no server, no account, no analytics and no telemetry**.
- It makes **no network requests** of its own. v0.1 has no AI provider integration and no update ping beyond the browser's own extension updates.
- Page data is processed in memory and discarded when you close DevTools or the side panel, switch tabs, or reload. It is not stored, except for a baseline you choose to save (see below).
- While a finished report is open, the extension watches that page for changes and reads the changed parts, so the report stays current. It stops when you close the panel, and you can turn it off in Settings.
- Data leaves the panel in two ways, both started by you. The **Copy Prompt** button copies text to your clipboard after you have read and optionally
  edited it. What you paste it into afterward (an AI tool, a ticket) is outside the extension. The **Export** buttons (the report as Markdown, JSON or one HTML file, and your design tokens) save a file through the browser's download; they never use the clipboard and send nothing. The comparison with a baseline can be saved the same way (Markdown, JSON or HTML); it holds the scores and the findings that are new, resolved or changed, with secrets masked, and has no selectors. A report export holds the score, the findings and the component groups, with secrets masked; it has no page text, element references or computed styles, and you can leave out the page address. A baseline can be saved as a file too (the Baseline tab's **Download** button), to import in another browser: it holds what the stored baseline holds, the page address included, with secrets masked. A baseline file you import is read in the browser and nothing about it is sent.

## What the extension reads

**Before you grant anything**, while the panel is open, it learns the site's origin. In the side panel it reads the active tab's address (Chrome allows that after you click the toolbar icon on the tab). In DevTools it asks DevTools for the origin (scheme, host and port) by evaluating the fixed
text `location.origin` in the inspected page with DevTools' own `inspectedWindow.eval`. That is how the permission prompt knows which site to
name. The result stays in the panel; nothing else is read from a page that has not been enabled.

Only on sites where you pressed **Enable scanning**, and only while the panel is open on that tab:

- the structure of the page: tag names, roles, class and id names (to build selectors), element sizes and positions;
- a fixed subset of **computed styles** (colours, spacing, typography, borders, shadows, overflow and similar);
- from the page's own **stylesheets** (read through the browser's CSS object model, never fetched again): whether an element's colour is a plain value in a rule, and the colour custom properties (`--name: #hex`) the page defines. Only these colour values are kept, not the stylesheet text;
- accessibility results from axe-core (rule ids, element references, short evidence such as a contrast ratio);
- the page's URL with the query string, fragment and any credentials removed;
- a short accessible name for some elements (at most 40 characters, after redaction), only for rules such as "button has no accessible name".

It does **not** read cookies, localStorage, form field values, network traffic, browsing history or other tabs.
Form field values are never read. For password, hidden, one-time-code and credit-card fields, and anything inside `[data-sensitive]`, even the accessible name is withheld.

## What the extension stores

| Data | Where | Lifetime |
|---|---|---|
| Per-origin permission grants and the registered content-script entry | Chrome's own permission and scripting stores | Until you revoke the grant |
| Your settings (`sde-deslop-settings`): which rules are switched off, a few thresholds, and the design tokens (colors, spacing, radii, font sizes) you imported or adopted | `chrome.storage.local` (never `sync`) | Until you remove the extension; written only when you change a setting |
| Baselines (`sde-deslop-baselines`) you save from the Baseline tab, at most 20: a name you give, the page address (query string and fragment removed), the screen-size label, the score and category scores, and for each finding its rule, severity, confidence, short title and count, plus the component groups' ids and scores. **No selectors, element references, page text or evidence.** | `chrome.storage.local` (never `sync`) | Until you delete the baseline or remove the extension; written only when you press Save baseline or import a baseline file |
| Exclusion list (`uilint.exclusions`), if present | `chrome.storage.local` (never `sync`) | Until you remove the extension; v0.1 only reads it |
| Scan results, the health report, issue lists | Panel memory | Until the panel closes or you rescan |

Apart from the baselines above, no scan results, selectors, page text or screenshots are written to disk by the extension.

## Redaction and the review step

Anything that could leave the browser goes through the same two steps:

1. **Best-effort redaction.** Selectors, titles and short names are masked for: JWTs, bearer tokens, API keys (`sk-`, `AIza`, `ghp_`, `xox…`,
   `AKIA…`), emails, phone numbers, card numbers (Luhn-checked), UUIDs and long hex strings, and URL query strings and fragments.
2. **Mandatory review.** The review dialog shows the exact text that will be copied, lets you edit it, and warns if a secret-shaped value is still present.
   Only that dialog can authorise the copy; the code enforces this with a branded type, a lint rule and a source-scan test.

Redaction is pattern-based and **is not a guarantee**: it cannot recognise every kind of personal or confidential text. Read the preview
before you copy it, especially on pages that show private data.

## Third parties

None. The extension bundles axe-core and a colour library (culori) and runs them locally. It loads no remote code, fonts or scripts, and it
contains no advertising or tracking components.

## Children

The extension is a developer tool and is not directed at children.

## Your controls

- **Revoke** a site: `chrome://extensions` → this extension → Details → Site access, or remove the permission in the panel's gate.
- **Clear** everything the extension stored: remove the extension.
- **Inspect** it: the source is in this repository, and the review dialog shows every byte before it is copied.

## Changes

If a future version adds a feature that sends data anywhere (for example an AI provider you configure), it will be off by default, will ask
for its own permission when you enable it, will send only reviewed payloads, and this policy will be updated and dated before it ships.

## Contact

Questions and reports: open an issue in the project's repository. _(Replace this line with the public repository URL or a support email before submitting to a store.)_
