// The key-handler check through the debugger (PLAN §8.6, CDP pass, step 5). Finds the custom controls that can take focus and asks the
// browser which events are listened for on each of them and above it (DOMDebugger.getEventListeners). Only reads: nothing is clicked,
// pressed or changed, and no listener is run.
import { redactSelector } from '../content/redactor';
import { MAX_HANDLER_TARGETS, type HandlerProbeResult, type HandlerRole, type HandlerTarget } from '../types/handlers';
import { PATH_FN } from './cdp-keyboard';
import { SETTLE_EXPRESSION } from './cdp';
import type { Send } from './cdp-states';

/**
 * The custom controls that can take focus, and every node above them, each once. A control with no tabindex is left out: Tab skips it,
 * which the scan already reports.
 */
export const COLLECT_EXPRESSION = `(() => {
  ${PATH_FN}
  const NATIVE = 'button, input, select, textarea, summary, a[href], area[href]';
  const found = document.querySelectorAll('[role="button"], [role="link"], [role="checkbox"], [role="switch"]');
  const targets = Array.from(found).filter((el) =>
    !el.matches(NATIVE) && el.hasAttribute('tabindex') && el.getAttribute('aria-disabled') !== 'true' &&
    el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible').slice(0, ${MAX_HANDLER_TARGETS});
  const nodes = [];
  const index = new Map();
  const add = (n) => {
    let i = index.get(n);
    if (i === undefined) { i = nodes.length; index.set(n, i); nodes.push(n); }
    return i;
  };
  const info = targets.map((el) => {
    const self = add(el);
    const above = [];
    for (let n = el.parentNode; n; n = n.parentNode || n.host) above.push(add(n));
    above.push(add(window));
    return { path: pathOf(el), tag: el.localName, role: el.getAttribute('role'), self, above };
  });
  return { nodes, info };
})()`;

const GROUP = 'sde-listeners';
const CLICK_EVENTS = new Set(['click', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']);
const KEY_EVENTS = new Set(['keydown', 'keyup', 'keypress']);

interface Info {
  path: string;
  tag: string;
  role: HandlerRole;
  self: number;
  above: number[];
}

type Remote = { result?: { objectId?: string; value?: unknown }; exceptionDetails?: unknown };
type Props = { result?: { name: string; value?: { objectId?: string } }[] };
type Listeners = { listeners?: { type: string }[] };

const unreadable = () => new Error('The page could not be read.');

async function call(send: Send, objectId: string, body: string, byValue: boolean): Promise<Remote> {
  const reply = (await send('Runtime.callFunctionOn', { objectId, functionDeclaration: `function () { return ${body}; }`, returnByValue: byValue, objectGroup: GROUP })) as Remote;
  if (reply.exceptionDetails) throw unreadable();
  return reply;
}

export async function probeListeners(send: Send): Promise<HandlerProbeResult> {
  await send('Runtime.evaluate', { expression: SETTLE_EXPRESSION, awaitPromise: true, returnByValue: true });
  try {
    const collected = (await send('Runtime.evaluate', { expression: COLLECT_EXPRESSION, returnByValue: false, objectGroup: GROUP })) as Remote;
    const root = collected.result?.objectId;
    if (collected.exceptionDetails || !root) throw unreadable();
    const info = (await call(send, root, 'this.info', true)).result?.value as Info[] | undefined;
    const nodes = (await call(send, root, 'this.nodes', false)).result?.objectId;
    if (!Array.isArray(info) || !nodes) throw unreadable();
    const props = (await send('Runtime.getProperties', { objectId: nodes, ownProperties: true })) as Props;
    const ids = new Map((props.result ?? []).map((p) => [p.name, p.value?.objectId] as const));

    // Each node is asked once, however many controls sit under it.
    const cache = new Map<number, { click: boolean; key: boolean }>();
    const heard = async (i: number) => {
      const known = cache.get(i);
      if (known) return known;
      const objectId = ids.get(String(i));
      if (!objectId) throw unreadable();
      const types = ((await send('DOMDebugger.getEventListeners', { objectId })) as Listeners).listeners ?? [];
      const out = { click: types.some((l) => CLICK_EVENTS.has(l.type)), key: types.some((l) => KEY_EVENTS.has(l.type)) };
      cache.set(i, out);
      return out;
    };

    const targets: HandlerTarget[] = [];
    for (const t of info) {
      const own = await heard(t.self);
      let aboveClick = false;
      let aboveKey = false;
      for (const i of t.above) {
        const a = await heard(i);
        aboveClick ||= a.click;
        aboveKey ||= a.key;
      }
      targets.push({ path: redactSelector(t.path), tag: t.tag, role: t.role, ownClick: own.click, ownKey: own.key, aboveClick, aboveKey });
    }
    return { targets };
  } finally {
    await send('Runtime.releaseObjectGroup', { objectGroup: GROUP }).catch(() => undefined);
  }
}
