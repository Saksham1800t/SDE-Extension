// The forced-colors check through the debugger (PLAN §8.7b). Looks at what marks the edge of each button and field, asks the browser to
// behave as if forced colors (Windows High Contrast) were on, looks again, and puts the setting back. Only reads: a fixed script over
// computed styles, nothing on the page is changed or clicked.
import { redactSelector } from '../content/redactor';
import { MAX_FORCED_CONTROLS, type ForcedColorsResult, type ForcedControl } from '../types/forced-colors';
import { PATH_FN } from './cdp-keyboard';
import { SETTLE_EXPRESSION } from './cdp';
import type { Send } from './cdp-states';

/** The buttons and fields that can be seen and used, and what marks the edge of each. */
export const CONTROLS_EXPRESSION = `(() => {
  ${PATH_FN}
  const NO_EDGE_TYPES = ['hidden', 'checkbox', 'radio', 'range', 'color', 'file', 'image'];
  const CLEAR = 'rgba(0, 0, 0, 0)';
  const SIDES = ['Top', 'Right', 'Bottom', 'Left'];
  const backdrop = (el) => {
    for (let p = el.parentElement; p; p = p.parentElement) {
      const bg = getComputedStyle(p).backgroundColor;
      if (bg !== CLEAR) return bg;
    }
    return 'rgb(255, 255, 255)';
  };
  const out = [];
  for (const el of document.querySelectorAll('button, [role="button"], input, select, textarea')) {
    if (el.localName === 'input' && NO_EDGE_TYPES.includes(el.type)) continue;
    if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    if (r.width < 1 || r.height < 1 || cs.visibility !== 'visible') continue;
    let edge = 'none';
    if (SIDES.some((s) => parseFloat(cs['border' + s + 'Width']) > 0 && cs['border' + s + 'Style'] !== 'none' && cs['border' + s + 'Style'] !== 'hidden')) edge = 'border';
    else if (cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0) edge = 'outline';
    else if (cs.boxShadow !== 'none') edge = 'shadow';
    else if ((cs.backgroundColor !== CLEAR && cs.backgroundColor !== backdrop(el)) || cs.backgroundImage !== 'none') edge = 'fill';
    const tag = el.localName === 'input' ? 'input[' + (el.getAttribute('type') || 'text').toLowerCase().slice(0, 20) + ']' : el.localName;
    out.push({ path: pathOf(el), tag, edge });
    if (out.length >= ${MAX_FORCED_CONTROLS}) break;
  }
  return out;
})()`;

/** Whether the browser is really showing the page with forced colors on. */
export const FORCED_ACTIVE_EXPRESSION = `matchMedia('(forced-colors: active)').matches`;

type Reply = { result?: { value?: unknown }; exceptionDetails?: unknown };

async function read(send: Send): Promise<ForcedControl[]> {
  const reply = (await send('Runtime.evaluate', { expression: CONTROLS_EXPRESSION, returnByValue: true })) as Reply;
  if (reply.exceptionDetails || !Array.isArray(reply.result?.value)) throw new Error('The page could not be read.');
  return (reply.result.value as ForcedControl[]).map((c) => ({ ...c, path: redactSelector(c.path) }));
}

const settle = (send: Send) => send('Runtime.evaluate', { expression: SETTLE_EXPRESSION, awaitPromise: true, returnByValue: true });

export async function probeForcedColors(send: Send): Promise<ForcedColorsResult> {
  await settle(send);
  const normal = await read(send);
  try {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: 'active' }] });
    await settle(send);
    const active = (await send('Runtime.evaluate', { expression: FORCED_ACTIVE_EXPRESSION, returnByValue: true })) as Reply;
    if (active.result?.value !== true) throw new Error('This browser did not switch to forced colors for the tab.'); // a result without it would look like a clean page
    const forced = await read(send);
    return { normal, forced };
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined); // the page goes back to what the person has chosen
  }
}
