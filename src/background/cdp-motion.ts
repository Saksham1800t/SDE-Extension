// The reduced-motion check through the debugger (PLAN §8.7b). Lists what is animating, asks the browser to behave as if the person
// had chosen "reduce motion", lists it again, and puts the setting back. Only reads: a fixed script that looks at the page's running
// animations (document.getAnimations()), nothing is paused, played or changed.
import { redactSelector } from '../content/redactor';
import { MAX_MOTION_ITEMS, type MotionItem, type MotionProbeResult } from '../types/motion';
import { PATH_FN } from './cdp-keyboard';
import { SETTLE_EXPRESSION } from './cdp';
import type { Send } from './cdp-states';

/** The animations that are running now on elements that can be seen. */
export const MOTION_EXPRESSION = `(() => {
  ${PATH_FN}
  const out = [];
  for (const a of document.getAnimations()) {
    if (a.playState !== 'running') continue;
    const target = a.effect && a.effect.target;
    if (!target || !target.getClientRects || !target.getClientRects().length) continue;
    const timing = a.effect.getComputedTiming();
    const infinite = !Number.isFinite(timing.activeDuration);
    const kind = a.constructor.name === 'CSSAnimation' ? 'css-animation' : a.constructor.name === 'CSSTransition' ? 'css-transition' : 'script';
    const name = kind === 'css-animation' ? a.animationName : kind === 'css-transition' ? a.transitionProperty : (a.id || 'animation');
    out.push({ path: pathOf(target), kind, name: String(name).slice(0, 60), infinite, durationMs: infinite ? 0 : Math.round(timing.activeDuration) });
    if (out.length >= ${MAX_MOTION_ITEMS}) break;
  }
  return out;
})()`;

type Reply = { result?: { value?: unknown }; exceptionDetails?: unknown };

async function read(send: Send): Promise<MotionItem[]> {
  const reply = (await send('Runtime.evaluate', { expression: MOTION_EXPRESSION, returnByValue: true })) as Reply;
  if (reply.exceptionDetails || !Array.isArray(reply.result?.value)) throw new Error('The page could not be read.');
  return (reply.result.value as MotionItem[]).map((m) => ({ ...m, path: redactSelector(m.path) }));
}

const settle = (send: Send) => send('Runtime.evaluate', { expression: SETTLE_EXPRESSION, awaitPromise: true, returnByValue: true });

export async function probeMotion(send: Send): Promise<MotionProbeResult> {
  await settle(send);
  const before = await read(send);
  try {
    await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    await settle(send);
    const after = await read(send);
    return { before, after };
  } finally {
    await send('Emulation.setEmulatedMedia', { features: [] }).catch(() => undefined); // the page goes back to what the person has chosen
  }
}
