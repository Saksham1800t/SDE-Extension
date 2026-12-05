# Store listing (Chrome Web Store and Microsoft Edge Add-ons)

Copy for the submission forms. Regenerate the images with `npm run store:icons` and `npm run store:assets`.

## Name

SDE-Deslop

## Short description (manifest `description`, ≤ 132 characters)

Audit rendered pages for design-system health, component consistency, accessibility, and UI quality.

## Category

Developer Tools

## Detailed description

Click the toolbar icon to open the side panel (or open DevTools and choose the **SDE-Deslop** panel), and grant access to the site you are inspecting. SDE-Deslop scans the rendered page and tells you where
the interface drifts from itself.

**What it finds**
- **Design-system health:** the colours, spacing steps and type sizes the page actually uses, and the values that sit just off the scale.
- **Component consistency:** buttons, inputs and selects that should match but do not, ranked worst first, with the spec to apply.
- **Accessibility:** axe-core results (contrast, names, labels, landmarks), with items it cannot decide kept apart as "needs review" and never counted against the score.
- **Layout bugs:** which element makes the page scroll sideways, clipped text, nested scrollers, fixed headers that cover content.
- **A health score** that explains itself: every point lost links to the finding that cost it.

**Fix it faster**
- Click an issue to outline the affected elements on the page.
- **Copy prompt** builds a compact brief for your AI coding tool. You see, and can edit, the exact text before anything is copied.

**Private by design**
- Runs entirely in your browser. No account, no server, no analytics, no telemetry, no network requests.
- Reads a site only after you grant that site, one site at a time.
- Never changes the page: it adds one removable highlight layer and nothing else.
- Redacts tokens, keys, emails, phone and card numbers from anything you copy. Redaction is best-effort, which is why the review step exists.

## Single-purpose statement

Audits the visual design, accessibility and layout of the web page you are viewing and reports the findings in the browser's side panel or a DevTools panel.

## Permission justifications (paste into the "Privacy practices" tab)

| Permission | Justification |
|---|---|
| `storage` | Reads the user's per-site exclusion list from local extension storage. |
| `scripting` | Registers and injects the scanner on sites the user explicitly enabled. |
| `sidePanel` | Shows the report in the browser's side panel, opened from the toolbar icon. |
| `activeTab` | Lets the side panel learn which site the current tab shows after the user clicks the toolbar icon, so it can ask the user to enable scanning for that site. |
| `debugger` (optional) | Not used in this version. Reserved for opt-in features that need Chrome DevTools Protocol access; will be requested only on first use. |
| Host access (optional, `<all_urls>`) | Requested one site at a time when the user presses "Enable scanning". Needed to read the page's DOM and computed styles. |
| Remote code | None. All code is bundled. |

Data usage disclosures: the extension does not collect or transmit user data. See [PRIVACY.md](../PRIVACY.md) and [PERMISSIONS.md](../PERMISSIONS.md).
Host the privacy policy at a public URL and enter that URL in the form (stores require a URL, not a repository path).

## Assets

| Asset | Size | File |
|---|---|---|
| Extension icon | 128×128 PNG | `public/icons/icon-128.png` (also 16, 32, 48) |
| Screenshots (up to 5) | 1280×800 PNG | `docs/store/screenshots/*.png` |
| Small promo tile | 440×280 | _not produced yet_ |
| Marquee promo tile | 1400×560 | _not produced yet (optional)_ |

## Before you submit

- [ ] Replace the contact line in `docs/PRIVACY.md` and host the policy at a public URL.
- [ ] Review the screenshots: they show the synthetic test pages, not real sites. Retake them on a site you own if you prefer.
- [ ] Re-run `npm run build && npm run test:e2e` on the exact build you upload, and zip the contents of `dist/`.
- [ ] Check the Edge Add-ons form: it asks for the same declarations in a slightly different layout.
- [ ] Be aware of the open v0.1 gaps in `PLAN.md` ("Measured against these budgets"): large pages (about 10k elements) scan slower than the target, and axe-core is slow on them.
