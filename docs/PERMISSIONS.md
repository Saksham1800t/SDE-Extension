# Permissions

Every permission the extension declares or requests, why it needs it, and what it does **not** do with it. The `manifest.json`
in the repository root is the source of truth; `tests/analyzers/store-docs.test.ts` fails if this file and the manifest disagree.

## Declared in `manifest.json`

| Entry | Kind | Why |
|---|---|---|
| `storage` | permission | Reads the per-site exclusion list from `chrome.storage.local` (`uilint.exclusions`), so you can tell the extension to skip areas such as cookie banners. v0.1 only **reads** this key. It also saves your own settings (`sde-deslop-settings`: rules switched off, a few thresholds) in `chrome.storage.local`. |
| `scripting` | permission | Registers and injects the content script (`chrome.scripting.registerContentScripts` / `executeScript`) on origins **you** granted, and on no others. |
| `sidePanel` | permission | Shows the report in the browser's side panel, opened by the toolbar icon, so you do not have to open DevTools. It adds no access to any page. |
| `activeTab` | permission | Chrome gives an extension the address of a tab only after you click the toolbar icon on it. The side panel uses that one grant to learn which **site** the tab shows, so it can ask you to enable scanning for it. It lasts until you leave or reload the tab and by itself lets the extension read nothing else from the page. |
| `debugger` | optional permission | Used only by the **Views** tab, to show the page at phone, tablet and desktop sizes (`Emulation.setDeviceMetricsOverride`) and with a light and then a dark color scheme preferred (`Emulation.setEmulatedMedia`), and scan each. It is requested when you press "Scan at other sizes" or "Scan light and dark"; the panel explains first that Chrome shows a "started debugging this browser" bar while it runs. The session lasts only for that run: the page is put back (size, touch and color scheme) and the debugger detached when it ends, if you cancel from the bar, if you leave the page or close the panel, and after three minutes at the latest. If another tool is already debugging the tab, the run stops and says so. Nothing is read through the debugger except a fixed script that waits for the page to settle; the scan itself is unchanged. The **Hover and keyboard focus** section of the same tab uses it the same way for one short request: it makes the browser treat the buttons, inputs and selects found by the scan as hovered, keyboard-focused and pressed, one at a time, and reads their computed styles (colors, outline, shadow, text size and similar) to see whether anything changes and whether their text stays readable. It adds one temporary style rule to the page to stop transitions while it reads, empties it afterwards, and clears every forced state as it goes. It also reads the same styles of disabled buttons, inputs and selects, to see whether they look different from the enabled ones and whether they still change under the pointer. The **Keyboard walk** section presses the Tab key through the page with real key events and reads where focus goes after each press (a short label, never a field's value, and the element's position in the page), to find focus that gets stuck, is covered by a fixed bar or cannot be seen. It presses only Tab: nothing is activated or typed. For each stop it also reads a set of computed styles (outline, shadow, borders, colors) of the element and its neighbours with focus on it and again after focus is taken off, only to see whether anything looks different; the styles are compared and not kept. Where focus was and where the page was scrolled are put back; a page that listens for key presses will see the Tab presses. The **Reduced motion** section asks the browser to behave as if "reduce motion" were chosen (`Emulation.setEmulatedMedia`) and reads the page's running animations (a fixed, read-only script) before and after, to find movement that carries on; the setting is cleared when it ends, and nothing is paused or changed. The **Forced colors** section asks the browser to behave as if forced colors (Windows High Contrast) were on (`Emulation.setEmulatedMedia`) and reads, before and after, what marks the edge of each visible button and field (computed borders, outlines, shadows and backgrounds, through a fixed, read-only script), to find controls that turn into plain text; the setting is cleared when it ends, and nothing is clicked or changed. The **Keys on custom controls** section finds the page's own-made buttons, links, checkboxes and switches with a fixed, read-only script and asks which events are listened for on them and above them (`DOMDebugger.getEventListeners`, only the event names are kept); no listener is run and nothing is pressed. Matched styles are not read. |
| `<all_urls>` | optional host permission | Only the ceiling that makes per-origin requests possible. The extension has **no** host access until you grant a specific origin. |

There are no `tabs`, `webRequest`, `cookies`, `history`, `downloads`, `clipboardRead` or `clipboardWrite` permissions, and no
broad `host_permissions`. Nothing in the manifest triggers an install-time warning about reading your sites.

### Why `activeTab` is declared

`activeTab` is granted only by a toolbar, context-menu or keyboard-shortcut gesture. Opening DevTools is none of those, so it never applies to the
DevTools panel (which reads the origin another way, below). It is declared for the **side panel**: clicking the toolbar icon is such a gesture.
The extension uses it only to read the tab's address; scanning still needs the per-site grant described below.

## Requested at runtime

### Before any grant: the origin read

In the **side panel**, the origin comes from the active tab's address, which Chrome shows after you click the toolbar icon on that tab (`activeTab`). If the panel
is open on a tab you have not clicked the icon on, it says so and asks you to click it. The panel follows the active tab: switching tabs or sites clears the
previous results and any highlight.

In **DevTools**, panels cannot use the `tabs` API without a host grant, so the panel learns which site is inspected by running one fixed, read-only
expression through DevTools' own `chrome.devtools.inspectedWindow.eval('location.origin')`. It needs no manifest permission, reads only
the origin, and is the only dynamic evaluation in the extension (a test pins it).

### Per-origin host access

The panel shows a **PermissionGate** for the inspected site. Pressing **Enable scanning** calls
`chrome.permissions.request({ origins: ['<scheme>://<hostname>/*'] })` for that one scheme and hostname (no wildcard host, not
`<all_urls>`). Chrome match patterns ignore the port, so granting `http://localhost/*` covers every local dev port. Chrome shows its own confirmation. On approval the service worker registers a content script for that pattern
(`allFrames`, `persistAcrossSessions`, `runAt: document_idle`).

- You can revoke access at any time from `chrome://extensions` (or `edge://extensions`) → Details → Site access. The registered script
  then stops running on that origin.
- Only `http` and `https` pages can be enabled. Any other scheme (`chrome://`, `file://`, `about:`) is refused with an "Unsupported origin" message
  and no request is made.
- Without a grant the extension reads nothing from the page.

### Frames from other sites

A frame embedded from another site is not scanned, and the extension does not ask for that site on its own. After a scan the report lists the sites of such frames it could see (the origin from the frame's address, nothing else) with an **Allow and scan** button for each. Pressing it calls `chrome.permissions.request` for that one site, exactly as above; if you approve, the content script is registered for it, injected into the open page's frames, and the page is scanned again. Declining leaves everything as it was.

### Clipboard

The extension has no clipboard permission. **Copy Prompt** writes through `navigator.clipboard.writeText` (falling back to
`document.execCommand('copy')`) in direct response to your click in the review dialog. Nothing is ever read from the clipboard.

## What the content script does on a granted origin

- Reads the DOM and **computed styles** (a fixed subset) and element geometry. It runs in the extension's isolated world.
- Runs axe-core on request.
- **Never writes to the page's DOM** except one `<ui-lint-overlay>` element (closed shadow root) while you highlight an issue. It is removed when
  you clear the highlight. It sets no attributes, classes or styles on your elements.
- Never activates page controls (no clicks, Enter or Space).
- Opens closed shadow roots with `chrome.dom.openOrClosedShadowRoot`, a read-only extension API.

## What leaves the browser

Nothing leaves automatically. The only outbound path in v0.1 is the clipboard, and only after you read and confirm the exact text in the
review dialog. See [PRIVACY.md](PRIVACY.md).

## Changing permissions

Adding an entry to `permissions` or `host_permissions` requires a change to this file in the same pull request (the test above enforces
that it at least lists every declared entry) and a note in the release description, because Chrome may disable the extension for
existing users until they re-approve it.
