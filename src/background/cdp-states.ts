// Interaction states through the debugger (PLAN §8.7c). For each element: read its computed style at rest, then with the browser
// made to treat it as hovered, keyboard-focused and pressed (CSS.forcePseudoState), and record which visual properties changed.
// Nothing is changed in the page that is not undone: every forced state is cleared as soon as it has been read, and the one
// temporary rule that stops transitions (so the style read is the final one, not a frame of an animation) is emptied at the end.
//
// An element is found by its selector, which must match exactly one element in the page's own document. (The planned alternative,
// asking the content script's world for the element and turning that object into a node, is for a later step; it is what would reach
// elements the selector cannot name.)
import { PROBE_STATES, type ProbeState, type StateProbe, type StateProbeResult, type StateTarget, type TextLook } from '../types/states';

export type Send = (method: string, params?: Record<string, unknown>) => Promise<unknown>;

/** The properties that make a state visible. */
export const VISUAL_PROPERTIES = [
  'color', 'background-color', 'background-image',
  'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
  'outline-style', 'outline-width', 'outline-color', 'outline-offset',
  'box-shadow', 'text-decoration-line', 'opacity', 'transform', 'filter',
] as const;

/** What the browser is told to treat as true for each state. A keyboard focus matches both :focus and :focus-visible. */
export const FORCED: Record<ProbeState, string[]> = {
  hover: ['hover'],
  'focus-visible': ['focus', 'focus-visible'],
  active: ['hover', 'active'], // a press happens with the pointer over the element
};

/** Pressed is compared with hovered, hover and focus with rest. */
const COMPARED_WITH: Record<ProbeState, 'rest' | 'hover'> = { hover: 'rest', 'focus-visible': 'rest', active: 'hover' };

export const FREEZE_RULE = '*, *::before, *::after { transition: none !important; animation: none !important; }';

/** Read as well, but not compared: they say how large the text is. */
const SIZE_PROPERTIES = ['font-size', 'font-weight'] as const;

type Look = Record<string, string>;

const asRecord = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : {});

async function lookOf(send: Send, nodeId: number): Promise<Look> {
  const reply = asRecord(await send('CSS.getComputedStyleForNode', { nodeId }));
  const look: Look = {};
  const wanted = new Set<string>([...VISUAL_PROPERTIES, ...SIZE_PROPERTIES]);
  const list = Array.isArray(reply.computedStyle) ? reply.computedStyle : [];
  for (const entry of list) {
    const e = asRecord(entry);
    if (typeof e.name === 'string' && wanted.has(e.name)) look[e.name] = String(e.value ?? '');
  }
  // An outline that is not drawn has no width, color or offset worth comparing (a :focus-visible rule that sets `outline: none` leaves an offset behind).
  if (look['outline-style'] === 'none' || look['outline-style'] === 'hidden') for (const p of ['outline-width', 'outline-color', 'outline-offset']) look[p] = '';
  return look;
}

export function differences(before: Look, after: Look): string[] {
  return VISUAL_PROPERTIES.filter((p) => (before[p] ?? '') !== (after[p] ?? ''));
}

function isDisabled(attributes: unknown): boolean {
  if (!Array.isArray(attributes)) return false;
  for (let i = 0; i + 1 < attributes.length; i += 2) {
    const name = String(attributes[i]).toLowerCase();
    if (name === 'disabled') return true;
    if (name === 'aria-disabled' && String(attributes[i + 1]).toLowerCase() === 'true') return true;
  }
  return false;
}

const textLook = (look: Look): TextLook => ({
  color: look.color ?? '',
  background: look['background-color'] ?? '',
  unclear: (look['background-image'] ?? 'none') !== 'none' || (look.filter ?? 'none') !== 'none' || Number.parseFloat(look.opacity ?? '1') < 1,
});

async function probeOne(send: Send, rootId: number, target: StateTarget): Promise<StateProbe | null> {
  let nodeId: number;
  try {
    const found = asRecord(await send('DOM.querySelectorAll', { nodeId: rootId, selector: target.selector }));
    const ids = Array.isArray(found.nodeIds) ? found.nodeIds : [];
    if (ids.length !== 1 || typeof ids[0] !== 'number' || ids[0] === 0) return null;
    nodeId = ids[0];
  } catch {
    return null; // a selector the browser cannot use, or an element that has gone
  }
  const attributes = asRecord(await send('DOM.getAttributes', { nodeId }).catch(() => ({}))).attributes;
  const looks: Partial<Record<'rest' | ProbeState, Look>> = { rest: await lookOf(send, nodeId) };
  const changes: Record<ProbeState, string[]> = { hover: [], 'focus-visible': [], active: [] };
  try {
    for (const state of PROBE_STATES) {
      await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: FORCED[state] });
      looks[state] = await lookOf(send, nodeId);
      const base = COMPARED_WITH[state] === 'hover' ? looks.hover! : looks.rest!;
      changes[state] = differences(base, looks[state]!);
    }
  } finally {
    await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => undefined); // the page must not be left "hovered"
  }
  const text = target.ownText
    ? {
        fontSizePx: Number.parseFloat(looks.rest!['font-size'] ?? '') || 16,
        fontWeight: Number.parseInt(looks.rest!['font-weight'] ?? '', 10) || 400,
        looks: { rest: textLook(looks.rest!), hover: textLook(looks.hover!), 'focus-visible': textLook(looks['focus-visible']!), active: textLook(looks.active!) },
      }
    : undefined;
  const look = VISUAL_PROPERTIES.map((p) => looks.rest![p] ?? '').join('|');
  return { ...target, disabled: isDisabled(attributes), changes, look, ...(text ? { text } : {}) };
}

/** Looks at each target in turn. Throws when the debugger cannot be used at all; a target that cannot be found is only counted. */
export async function probeStates(send: Send, targets: readonly StateTarget[]): Promise<StateProbeResult> {
  await send('DOM.enable');
  await send('CSS.enable');
  let frozen: string | null = null;
  try {
    const doc = asRecord(asRecord(await send('DOM.getDocument', { depth: 0 })).root);
    const rootId = doc.nodeId;
    if (typeof rootId !== 'number') throw new Error('The page has no document to look at.');
    {
      try {
        // (The document node does not carry its frame's id; the frame tree does.)
        const frameId = asRecord(asRecord(asRecord(await send('Page.getFrameTree')).frameTree).frame).id;
        const sheet = asRecord(await send('CSS.createStyleSheet', { frameId }));
        if (typeof sheet.styleSheetId === 'string') {
          frozen = sheet.styleSheetId;
          await send('CSS.setStyleSheetText', { styleSheetId: frozen, text: FREEZE_RULE });
        }
      } catch {
        // Without it a style read right after a state is forced may be a frame of a transition: a change can then be missed, never invented.
      }
    }
    const probes: StateProbe[] = [];
    let unresolved = 0;
    for (const target of targets) {
      const probe = await probeOne(send, rootId, target);
      if (probe) probes.push(probe);
      else unresolved++;
    }
    return { probes, unresolved };
  } finally {
    if (frozen) await send('CSS.setStyleSheetText', { styleSheetId: frozen, text: '' }).catch(() => undefined);
    await send('CSS.disable').catch(() => undefined);
    await send('DOM.disable').catch(() => undefined);
  }
}
