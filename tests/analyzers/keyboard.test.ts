import { describe, expect, it } from 'vitest';
import { analyzeKeyboard, KEYBOARD_RULES as R } from '../../src/analyzers/keyboard';
import { DEFAULT_RULE_CONFIG as cfg } from '../../src/types/config';
import type { ElementSnapshot, FrameSnapshot } from '../../src/types/snapshot';
import { el, type ElOpts } from './factory';

const frame = (elements: ElementSnapshot[], frameId = 0): FrameSnapshot => ({
  frameId, origin: 'http://x', url: 'http://x/', context: 'main', viewport: { width: 1000, height: 800 }, documentScroll: { scrollWidth: 1000, clientWidth: 1000 }, closedShadowRootsScanned: 0, excludedSubtrees: 0, elements,
});
const run = (...els: ElementSnapshot[]) => analyzeKeyboard([frame(els)], cfg);
const ids = (r: ReturnType<typeof run>) => r.issues.map((i) => i.ruleId);
const tab = (n: number): ElOpts['styles'] => ({ tabIndex: n });
const pointer: ElOpts['styles'] = { cursor: 'pointer' };

describe('positive tabindex', () => {
  it('is left to axe-core, which has its own rule for it', () => {
    expect(run(el({ tag: 'div', styles: tab(3) })).issues).toEqual([]);
  });
});

describe('a custom control that Tab skips', () => {
  it.each(['button', 'link', 'checkbox', 'switch'])('flags a div with role %s and no tabindex, as definite', (role) => {
    const r = run(el({ tag: 'div', role }));
    expect(ids(r)).toEqual([R.roleNotFocusable]);
    expect(r.issues[0]!.confidence).toBe('definite');
  });
  it('does not flag one that has a tabindex, even -1 (a roving tabindex is a decision)', () => {
    expect(run(el({ tag: 'div', role: 'button', styles: tab(0) }), el({ tag: 'span', role: 'switch', styles: tab(-1) })).issues).toEqual([]);
  });
  it('does not flag native controls, which the browser puts in the tab order', () => {
    expect(run(el({ tag: 'button', role: 'button' }), el({ tag: 'input', role: 'checkbox' }), el({ tag: 'a', role: 'link' }), el({ tag: 'summary', role: 'button' })).issues).toEqual([]);
  });
  it('does not judge items of menus, tabs and listboxes', () => {
    expect(run(el({ tag: 'div', role: 'tab' }), el({ tag: 'li', role: 'option' }), el({ tag: 'div', role: 'menuitem' })).issues).toEqual([]);
  });
  it('lists every element and groups them as one finding', () => {
    const r = run(el({ tag: 'div', role: 'button' }), el({ tag: 'span', role: 'link' }));
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]!.occurrenceCount).toBe(2);
  });
});

describe('something that looks clickable', () => {
  it('flags a plain div with the pointer cursor, no role and no tabindex, as likely', () => {
    const r = run(el({ tag: 'div', width: 120, height: 40, styles: pointer }));
    expect(ids(r)).toEqual([R.clickableNotFocusable]);
    expect(r.issues[0]!.confidence).toBe('likely');
  });
  it('does not flag it when the cursor is only inherited from the parent', () => {
    const parent = el({ id: 'p', tag: 'div', width: 200, height: 60, styles: pointer, role: 'button' });
    const child = el({ tag: 'span', parentId: 'p', width: 80, height: 20, styles: pointer });
    // the parent is the control (a button role, which is its own finding); the child only inherited the cursor
    expect(ids(run(parent, child))).toEqual([R.roleNotFocusable]);
  });
  it('does not flag a pointer that sits inside a link or button', () => {
    const link = el({ id: 'l', tag: 'a', role: 'link', width: 200, height: 40 });
    expect(run(link, el({ tag: 'span', parentId: 'l', width: 80, height: 20, styles: pointer })).issues).toEqual([]);
  });
  it('does not flag a card with a real link or button inside it', () => {
    const card = el({ id: 'c', tag: 'div', width: 300, height: 200, styles: pointer });
    const inner = el({ id: 'i', tag: 'div', parentId: 'c', width: 200, height: 50 });
    const link = el({ tag: 'a', role: 'link', parentId: 'i', width: 100, height: 20 });
    expect(run(card, inner, link).issues).toEqual([]);
  });
  it('does not flag a focusable one, a labelled control, or something tiny', () => {
    expect(run(el({ tag: 'div', styles: { ...pointer, tabIndex: 0 } }), el({ tag: 'label', styles: pointer }), el({ tag: 'span', width: 4, height: 4, styles: pointer }), el({ tag: 'div', visible: false, styles: pointer })).issues).toEqual([]);
  });
  it('counts as checked when something shows the pointer, flagged or not', () => {
    const link = el({ id: 'l', tag: 'a', role: 'link' });
    expect(run(link, el({ tag: 'span', parentId: 'l', width: 80, height: 20, styles: pointer })).applicableChecks).toBe(1);
  });
});

describe('across frames', () => {
  it('judges each frame on its own (the same ids in two frames do not mix)', () => {
    const parent = (id: string) => el({ id, tag: 'a', role: 'link', width: 100, height: 30 });
    const inner = (parentId: string) => el({ id: 'x', tag: 'span', parentId, width: 40, height: 20, styles: pointer });
    const frames = [frame([parent('p'), inner('p')], 0), frame([el({ id: 'p', tag: 'div', width: 100, height: 30 }), inner('p')], 1)];
    const r = analyzeKeyboard(frames, cfg);
    // Frame 0: the span sits inside a link. Frame 1: its parent is a plain div, so the span asked for the pointer itself and is the one finding.
    expect(r.issues).toHaveLength(1);
    expect(r.issues[0]).toMatchObject({ ruleId: R.clickableNotFocusable, occurrenceCount: 1 });
  });
});
