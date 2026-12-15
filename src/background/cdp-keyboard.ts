// The keyboard walk through the debugger (PLAN §8.6). Real Tab key events (trusted, so the browser moves focus and shows
// :focus-visible as it does for a person), and after each one a fixed script that reads where focus is. It only observes and presses
// Tab: nothing is activated, nothing typed, no value of a field is read. Where focus was and how the page was scrolled are put back.
import { redactSelector, redactText } from '../content/redactor';
import { MAX_TABBABLE, MAX_WALK_STOPS, type KeyboardWalk, type KeyStop, type WalkEnd } from '../types/keyboard';
import type { Send } from './cdp-states';

/** Builds the position of an element in the page, through shadow roots too. Same text in both scripts, so the paths can be compared. */
export const PATH_FN = `const pathOf = (el) => {
    const parts = [];
    let n = el;
    while (n && n.nodeType === 1) {
      let i = 1;
      for (let s = n.previousElementSibling; s; s = s.previousElementSibling) i++;
      parts.unshift(n.localName + ':nth-child(' + i + ')');
      n = n.parentElement || (n.getRootNode() && n.getRootNode().host) || null;
    }
    return parts.join(' > ').slice(-400);
  };`;

/** Where focus is now, once the page has had a frame to react. Null when it is on the page itself (or outside it). */
export const FOCUS_EXPRESSION = `(async () => {
  ${PATH_FN}
  await new Promise((r) => requestAnimationFrame(() => r(undefined)));
  let a = document.activeElement;
  while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
  if (!a || a === document.body || a === document.documentElement) return null;
  const r = a.getBoundingClientRect();
  const cs = getComputedStyle(a);
  const vw = document.documentElement.clientWidth;
  const vh = document.documentElement.clientHeight;
  const hidden = r.width < 1 || r.height < 1 || cs.visibility !== 'visible' || parseFloat(cs.opacity) === 0;
  const offscreen = !(r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh);
  let sampled = 0;
  let covered = 0;
  const root = a.getRootNode();
  const at = root && root.elementFromPoint ? root : document;
  for (const [fx, fy] of [[0.5, 0.5], [0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]]) {
    const x = r.left + r.width * fx;
    const y = r.top + r.height * fy;
    if (x < 0 || y < 0 || x >= vw || y >= vh) continue;
    sampled++;
    const hit = at.elementFromPoint(x, y);
    if (hit && hit !== a && !a.contains(hit) && !hit.contains(a)) covered++;
  }
  const field = a.localName === 'input' || a.localName === 'textarea' || a.localName === 'select';
  const label = (a.getAttribute('aria-label') || (field ? a.getAttribute('placeholder') || a.getAttribute('name') || a.getAttribute('type') || '' : (a.textContent || '').trim().replace(/\\s+/g, ' '))).slice(0, 40);
  const t = parseInt(a.getAttribute('tabindex'), 10);
  return {
    tag: a.localName, role: a.getAttribute('role'), label, path: pathOf(a), tabindex: Number.isFinite(t) ? t : null,
    rect: { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) },
    hidden, offscreen, coveredPoints: covered, sampledPoints: sampled, inFrame: a.localName === 'iframe' || a.localName === 'frame',
  };
})()`;

/** What a person could reach with Tab, by the page's own measure, and whether a dialog is open. An approximation: it is only used to say what was not reached. */
export const TABBABLE_EXPRESSION = `(() => {
  ${PATH_FN}
  const sel = 'a[href],area[href],button,input:not([type=hidden]):not([type=radio]),select,textarea,summary,iframe,[tabindex],[contenteditable=""],[contenteditable="true"]';
  const out = [];
  for (const el of document.querySelectorAll(sel)) {
    if (el.disabled || el.inert || el.closest('[inert]')) continue;
    const t = el.getAttribute('tabindex');
    if (t !== null && parseInt(t, 10) < 0) continue;
    if (!el.getClientRects().length || getComputedStyle(el).visibility !== 'visible') continue;
    if (el.localName === 'summary' && el.parentElement && el.parentElement.firstElementChild !== el) continue;
    out.push(pathOf(el));
    if (out.length >= ${MAX_TABBABLE}) break;
  }
  return { tabbable: out, modalOpen: !!document.querySelector('dialog[open], [aria-modal="true"]') };
})()`;

/** Remembers where focus and the scroll position were, as objects in the page, so they can be put back. */
const REMEMBER_EXPRESSION = 'document.activeElement';
const SCROLL_EXPRESSION = '({ x: window.scrollX, y: window.scrollY })';

type Raw = Omit<KeyStop, 'index'>;

const asRecord = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

async function evaluate(send: Send, expression: string, byValue = true): Promise<Record<string, unknown>> {
  const reply = asRecord(await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: byValue }));
  if (reply.exceptionDetails) throw new Error('The page could not be read.');
  return asRecord(reply.result);
}

async function pressTab(send: Send): Promise<void> {
  const key = { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 };
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...key });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
}

async function focusNow(send: Send): Promise<Raw | null> {
  const r = await evaluate(send, FOCUS_EXPRESSION);
  return r.value === null || r.value === undefined ? null : (r.value as Raw);
}

/** Presses Tab until focus has been all the way round, stops moving, leaves the page for good or the cap is reached. */
export async function walkKeyboard(send: Send): Promise<KeyboardWalk> {
  await send('Emulation.setFocusEmulationEnabled', { enabled: true }); // the page counts as focused even when the window is not
  const before = await evaluate(send, REMEMBER_EXPRESSION, false);
  const scroll = asRecord((await evaluate(send, SCROLL_EXPRESSION)).value);
  try {
    const reach = asRecord((await evaluate(send, TABBABLE_EXPRESSION)).value);
    const tabbable = Array.isArray(reach.tabbable) ? (reach.tabbable as string[]) : [];

    const raws: Raw[] = [];
    let ended: WalkEnd = 'limit';
    let unmoved = 0;
    let leftOnce = false;
    for (let presses = 0; presses < MAX_WALK_STOPS * 3 && raws.length < MAX_WALK_STOPS; presses++) {
      await pressTab(send);
      const now = await focusNow(send);
      if (!now) {
        // Focus is on the page itself or outside it (the browser's own controls). The next Tab comes back in at the first element, so a walk that
        // started part-way down the page still sees the top of it. Leaving a second time ends the walk.
        if (!leftOnce) {
          leftOnce = true;
          continue;
        }
        ended = 'left-page';
        break;
      }
      const last = raws.at(-1);
      if (last && last.path === now.path) {
        if (now.inFrame) continue; // moving inside a frame: not visible from here, not stuck
        // One tab stop in the whole page is not a trap: Tab has nowhere else to go.
        if (tabbable.length <= 1 && raws.length === 1) {
          ended = 'cycle';
          break;
        }
        if (++unmoved >= 2) {
          ended = 'stuck';
          break;
        }
        continue;
      }
      unmoved = 0;
      if (raws.length > 0 && now.path === raws[0]!.path) {
        ended = 'cycle';
        break;
      }
      raws.push(now);
    }
    const stops: KeyStop[] = raws.map((r, index) => ({ ...r, index, label: redactText(r.label), path: redactSelector(r.path) }));
    return { stops, ended, tabbable: tabbable.map(redactSelector), modalOpen: reach.modalOpen === true };
  } finally {
    // Put focus and scroll back, whatever happened.
    const id = typeof before.objectId === 'string' ? before.objectId : null;
    const x = typeof scroll.x === 'number' ? scroll.x : 0;
    const y = typeof scroll.y === 'number' ? scroll.y : 0;
    await send('Runtime.evaluate', { expression: 'document.activeElement && document.activeElement.blur && document.activeElement.blur()' }).catch(() => undefined);
    if (id && before.subtype === 'node') {
      await send('Runtime.callFunctionOn', { objectId: id, functionDeclaration: 'function () { if (this !== document.body && this !== document.documentElement) this.focus({ preventScroll: true }); }' }).catch(() => undefined);
    }
    await send('Runtime.evaluate', { expression: `window.scrollTo(${x}, ${y})` }).catch(() => undefined);
    if (id) await send('Runtime.releaseObject', { objectId: id }).catch(() => undefined);
    await send('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(() => undefined);
  }
}
