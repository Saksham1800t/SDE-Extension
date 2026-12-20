import { describe, expect, it } from 'vitest';
import { probeStates, FREEZE_RULE, FORCED, type Send } from '../../src/background/cdp-states';
import { analyzeStates, pickStateTargets, textContrast, MAX_PER_GROUP } from '../../src/analyzers/interaction-states';
import { MAX_PROBE_TARGETS, type StateProbe, type StateTarget, type TextLook } from '../../src/types/states';
import type { ComponentCluster } from '../../src/types/audit';

// ---- a page, as the debugger would describe it ------------------------------------------------------------------------------

interface FakeNode {
  selector: string;
  attributes?: string[];
  /** Computed style at rest, and what changes when each pseudo-class is forced. */
  rest: Record<string, string>;
  on?: Partial<Record<'hover' | 'focus' | 'focus-visible' | 'active', Record<string, string>>>;
}

function fakePage(nodes: FakeNode[], opts: { failOn?: string } = {}) {
  const log: string[] = [];
  const forced = new Map<number, string[]>();
  let sheetText: string | null = null;
  const send: Send = async (method, params = {}) => {
    log.push(method);
    if (method === opts.failOn) throw new Error('boom');
    switch (method) {
      case 'DOM.getDocument':
        return { root: { nodeId: 1 } };
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'F' } } };
      case 'CSS.createStyleSheet':
        if (params.frameId !== 'F') throw new Error('frameId missing');
        return { styleSheetId: 'S' };
      case 'CSS.setStyleSheetText':
        sheetText = String(params.text);
        return {};
      case 'DOM.querySelectorAll': {
        const ids = nodes.flatMap((n, i) => (n.selector === params.selector ? [i + 10] : []));
        return { nodeIds: ids };
      }
      case 'DOM.getAttributes':
        return { attributes: nodes[(params.nodeId as number) - 10]!.attributes ?? [] };
      case 'CSS.forcePseudoState':
        forced.set(params.nodeId as number, params.forcedPseudoClasses as string[]);
        return {};
      case 'CSS.getComputedStyleForNode': {
        const n = nodes[(params.nodeId as number) - 10]!;
        const style = { ...n.rest };
        for (const cls of forced.get(params.nodeId as number) ?? []) Object.assign(style, n.on?.[cls as 'hover'] ?? {});
        return { computedStyle: [...Object.entries(style).map(([name, value]) => ({ name, value })), { name: 'width', value: '10px' }] };
      }
      default:
        return {};
    }
  };
  return { send, log, forced, sheet: () => sheetText };
}

const target = (selector: string, group = 'button:md', kind = 'button'): StateTarget => ({ elementId: `id-${selector}`, selector, group, kind });
const REST = { color: 'rgb(0, 0, 0)', 'background-color': 'rgb(240, 240, 240)', 'outline-style': 'none', 'box-shadow': 'none' };

describe('probing states through the debugger', () => {
  const page = () =>
    fakePage([
      { selector: '#good', rest: REST, on: { hover: { 'background-color': 'rgb(200, 200, 200)' }, 'focus-visible': { 'outline-style': 'solid' }, active: { 'box-shadow': 'inset 0 1px 2px #000' } } },
      { selector: '#bare', rest: REST },
      { selector: '#off', attributes: ['id', 'off', 'disabled', ''], rest: REST },
      { selector: '.twice', rest: REST },
      { selector: '.twice', rest: REST },
    ]);

  it('lists what changed in each state, comparing pressed with hovered and the others with rest', async () => {
    const p = page();
    const r = await probeStates(p.send, [target('#good'), target('#bare')]);
    const good = r.probes.find((x) => x.selector === '#good')!;
    expect(good.changes).toEqual({ hover: ['background-color'], 'focus-visible': ['outline-style'], active: ['box-shadow'] });
    expect(r.probes.find((x) => x.selector === '#bare')!.changes).toEqual({ hover: [], 'focus-visible': [], active: [] });
  });

  it('forces keyboard focus as both :focus and :focus-visible, and a press as hovered', async () => {
    expect(FORCED['focus-visible']).toEqual(['focus', 'focus-visible']);
    expect(FORCED.active).toEqual(['hover', 'active']);
  });

  it('keeps the look at rest as one string, the same for elements that look the same', async () => {
    const r = await probeStates(page().send, [target('#good'), target('#bare'), target('#off')]);
    const looks = r.probes.map((p) => p.look);
    expect(looks[0]).toBe(looks[1]);
    expect(looks[1]).toBe(looks[2]);
    expect(looks[0]).toContain('rgb(240, 240, 240)');
  });

  it('notices a disabled element', async () => {
    const r = await probeStates(page().send, [target('#off')]);
    expect(r.probes[0]!.disabled).toBe(true);
  });

  it('counts an element it cannot pin down (no match, or several) instead of guessing', async () => {
    const r = await probeStates(page().send, [target('#missing'), target('.twice'), target('#bare')]);
    expect(r.probes.map((x) => x.selector)).toEqual(['#bare']);
    expect(r.unresolved).toBe(2);
  });

  it('counts an element whose selector the browser refuses', async () => {
    const p = page();
    const send: Send = (m, params) => (m === 'DOM.querySelectorAll' && params?.selector === '###' ? Promise.reject(new Error('SyntaxError')) : p.send(m, params));
    const r = await probeStates(send, [target('###'), target('#bare')]);
    expect(r.unresolved).toBe(1);
    expect(r.probes).toHaveLength(1);
  });

  it('stops transitions while it reads, and leaves nothing behind', async () => {
    const p = page();
    let during: string | null = null;
    const send: Send = (m, params) => {
      if (m === 'CSS.getComputedStyleForNode') during = p.sheet();
      return p.send(m, params);
    };
    await probeStates(send, [target('#good')]);
    expect(during).toBe(FREEZE_RULE);
    expect(p.sheet()).toBe(''); // the rule is emptied again
    expect([...p.forced.values()].every((v) => v.length === 0)).toBe(true); // nothing is left hovered
    expect(p.log.slice(-2)).toEqual(['CSS.disable', 'DOM.disable']);
  });

  it('still clears the forced state and the rule when a read fails midway', async () => {
    const p = page();
    let reads = 0;
    const send: Send = (m, params) => {
      if (m === 'CSS.getComputedStyleForNode' && ++reads === 3) return Promise.reject(new Error('node gone'));
      return p.send(m, params);
    };
    await expect(probeStates(send, [target('#good')])).rejects.toThrow('node gone');
    expect([...p.forced.values()].every((v) => v.length === 0)).toBe(true);
    expect(p.sheet()).toBe('');
  });

  it('adds the transition rule to the frame the page is in', async () => {
    const p = page();
    await probeStates(p.send, [target('#good')]);
    expect(p.log).toContain('Page.getFrameTree');
    expect(p.log).toContain('CSS.createStyleSheet');
  });

  it('carries on without the transition rule when it cannot be added', async () => {
    const p = page();
    const send: Send = (m, params) => (m === 'CSS.createStyleSheet' ? Promise.reject(new Error('no')) : p.send(m, params));
    const r = await probeStates(send, [target('#good')]);
    expect(r.probes).toHaveLength(1);
  });

  it('does not count the leftovers of an outline that is not drawn', async () => {
    const hidden = { ...REST, 'outline-width': '3px', 'outline-offset': '0px', 'outline-color': 'rgb(255, 255, 255)' };
    const p = fakePage([{ selector: '#a', rest: hidden, on: { 'focus-visible': { 'outline-offset': '2px' } } }]);
    const r = await probeStates(p.send, [target('#a')]);
    expect(r.probes[0]!.changes['focus-visible']).toEqual([]);
  });

  it('reads text colors in each state only for elements that draw their own text', async () => {
    const p = fakePage([{ selector: '#a', rest: { ...REST, 'font-size': '14px', 'font-weight': '500', 'background-image': 'none', filter: 'none', opacity: '1' }, on: { hover: { 'background-color': 'rgb(1, 2, 3)' } } }]);
    const without = await probeStates(p.send, [target('#a')]);
    expect(without.probes[0]!.text).toBeUndefined();
    const own = await probeStates(p.send, [{ ...target('#a'), ownText: true }]);
    expect(own.probes[0]!.text).toMatchObject({ fontSizePx: 14, fontWeight: 500 });
    expect(own.probes[0]!.text!.looks.rest).toEqual({ color: 'rgb(0, 0, 0)', background: 'rgb(240, 240, 240)', unclear: false });
    expect(own.probes[0]!.text!.looks.hover.background).toBe('rgb(1, 2, 3)');
  });

  it('marks a look unclear when an image, filter or transparency is involved', async () => {
    const p = fakePage([{ selector: '#a', rest: { ...REST, 'background-image': 'none', filter: 'none', opacity: '1' }, on: { hover: { 'background-image': 'linear-gradient(red, blue)' }, 'focus-visible': { filter: 'brightness(1.2)' }, active: { opacity: '0.5' } } }]);
    const looks = (await probeStates(p.send, [{ ...target('#a'), ownText: true }])).probes[0]!.text!.looks;
    expect([looks.rest.unclear, looks.hover.unclear, looks['focus-visible'].unclear, looks.active.unclear]).toEqual([false, true, true, true]);
  });

  it('only looks at the properties that make a state visible', async () => {
    const p = fakePage([{ selector: '#a', rest: { ...REST, width: '10px' }, on: { hover: { width: '20px' } } }]);
    const r = await probeStates(p.send, [target('#a')]);
    expect(r.probes[0]!.changes.hover).toEqual([]);
  });
});

// ---- from probes to findings --------------------------------------------------------------------------------------------------

const probe = (id: string, o: { focus?: boolean; hover?: boolean; disabled?: boolean; group?: string } = {}): StateProbe => ({
  elementId: id, selector: `#${id}`, group: o.group ?? 'button:md', kind: 'button', disabled: o.disabled ?? false,
  changes: { hover: o.hover === false ? [] : ['background-color'], 'focus-visible': o.focus === false ? [] : ['outline-style'], active: [] },
});

describe('findings', () => {
  it('flags an element with no visible keyboard focus, as likely', () => {
    const { findings, summary } = analyzeStates({ probes: [probe('a'), probe('b', { focus: false })], unresolved: 3 });
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ kind: 'no-focus-indicator', severity: 'warning', confidence: 'likely', elementId: 'b' });
    expect(summary).toEqual({ checked: 2, withFocusIndicator: 1, withHoverChange: 2, withPressedChange: 0, contrastJudged: 0, unresolved: 3, disabled: 0 });
  });

  describe('disabled elements', () => {
    const withLook = (id: string, look: string, o: { disabled?: boolean; hover?: boolean; group?: string } = {}): StateProbe => ({ ...probe(id, { disabled: o.disabled, hover: o.hover, group: o.group }), look });
    const kinds = (probes: StateProbe[]) => analyzeStates({ probes, unresolved: 0 }).findings.filter((f) => f.kind.startsWith('disabled')).map((f) => [f.kind, f.elementId]);

    it('flags a disabled element that looks exactly like an enabled one of its group', () => {
      const probes = [withLook('a', 'blue'), withLook('off', 'blue', { disabled: true, hover: false })];
      expect(kinds(probes)).toEqual([['disabled-looks-enabled', 'off']]);
      const f = analyzeStates({ probes, unresolved: 0 }).findings.find((x) => x.kind === 'disabled-looks-enabled')!;
      expect(f).toMatchObject({ severity: 'warning', confidence: 'heuristic' });
      expect(analyzeStates({ probes, unresolved: 0 }).summary.disabled).toBe(1);
    });

    it('says nothing when it looks different, or has no enabled one to be compared with, or another group has the look', () => {
      expect(kinds([withLook('a', 'blue'), withLook('off', 'grey', { disabled: true, hover: false })])).toEqual([]);
      expect(kinds([withLook('off', 'blue', { disabled: true, hover: false })])).toEqual([]);
      expect(kinds([withLook('a', 'blue', { group: 'link' }), withLook('off', 'blue', { disabled: true, hover: false })])).toEqual([]);
      expect(kinds([{ ...probe('a') }, { ...probe('off', { disabled: true, hover: false }) }])).toEqual([]); // no look was read
    });

    it('flags a disabled element that still changes under the pointer, as a heuristic', () => {
      const probes = [withLook('a', 'blue'), withLook('off', 'grey', { disabled: true })];
      expect(kinds(probes)).toEqual([['disabled-reacts-to-hover', 'off']]);
      const f = analyzeStates({ probes, unresolved: 0 }).findings.find((x) => x.kind === 'disabled-reacts-to-hover')!;
      expect(f).toMatchObject({ severity: 'info', confidence: 'heuristic' });
      expect(f.explanation).toContain('background-color');
    });
  });

  it('does not expect a disabled element to react', () => {
    const { findings, summary } = analyzeStates({ probes: [probe('a', { disabled: true, focus: false, hover: false })], unresolved: 0 });
    expect(findings).toEqual([]);
    expect(summary.checked).toBe(0);
  });

  it('flags the one that does not react to hover when most of its kind do, as a heuristic', () => {
    const probes = [probe('a'), probe('b'), probe('c'), probe('d', { hover: false })];
    const hover = analyzeStates({ probes, unresolved: 0 }).findings.filter((f) => f.kind === 'no-hover-change');
    expect(hover).toHaveLength(1);
    expect(hover[0]).toMatchObject({ elementId: 'd', severity: 'info', confidence: 'heuristic' });
    expect(hover[0]!.explanation).toContain('3 of the 4');
  });

  it('says nothing when none or too few of a group react, or the group is small', () => {
    const none = [probe('a', { hover: false }), probe('b', { hover: false }), probe('c', { hover: false })];
    expect(analyzeStates({ probes: none, unresolved: 0 }).findings).toEqual([]);
    const minority = [probe('a'), probe('b', { hover: false }), probe('c', { hover: false }), probe('d', { hover: false })];
    expect(analyzeStates({ probes: minority, unresolved: 0 }).findings).toEqual([]);
    expect(analyzeStates({ probes: [probe('a'), probe('b', { hover: false })], unresolved: 0 }).findings).toEqual([]); // two is not a pattern
  });

  it('judges each group against its own kind', () => {
    const probes = [probe('a', { group: 'x' }), probe('b', { group: 'x' }), probe('c', { group: 'x' }), probe('d', { group: 'y', hover: false }), probe('e', { group: 'y', hover: false }), probe('f', { group: 'y', hover: false })];
    expect(analyzeStates({ probes, unresolved: 0 }).findings).toEqual([]);
  });

  it('gives every finding a different id', () => {
    const probes = [probe('a', { focus: false }), probe('b', { focus: false })];
    const ids = analyzeStates({ probes, unresolved: 0 }).findings.map((f) => f.id);
    expect(new Set(ids).size).toBe(2);
  });
});

// ---- text contrast in a state -------------------------------------------------------------------------------------------------

const look = (color: string, background: string, unclear = false): TextLook => ({ color, background, unclear });
const WHITE_ON_BLUE = look('rgb(255, 255, 255)', 'rgb(37, 99, 235)'); // 5.17:1
const WHITE_ON_PALE = look('rgb(255, 255, 255)', 'rgb(191, 219, 254)'); // about 1.4:1
const WHITE_ON_MID = look('rgb(255, 255, 255)', 'rgb(59, 130, 246)'); // 3.68:1

const withLooks = (looks: Partial<Record<'rest' | 'hover' | 'focus-visible' | 'active', TextLook>>, o: { size?: number; weight?: number; disabled?: boolean } = {}): StateProbe => ({
  ...probe('t', { disabled: o.disabled ?? false }),
  ownText: true,
  text: { fontSizePx: o.size ?? 14, fontWeight: o.weight ?? 500, looks: { rest: WHITE_ON_BLUE, hover: WHITE_ON_BLUE, 'focus-visible': WHITE_ON_BLUE, active: WHITE_ON_BLUE, ...looks } },
});
const contrastFindings = (p: StateProbe) => analyzeStates({ probes: [p], unresolved: 0 }).findings.filter((f) => f.kind === 'low-contrast-in-state');

describe('text contrast in a state', () => {
  it('works out the ratio from the two colors, and not when they do not settle it', () => {
    expect(textContrast(WHITE_ON_BLUE)).toBeCloseTo(5.17, 1);
    expect(textContrast(look('rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)'))).toBeNull(); // transparent: something shows through
    expect(textContrast(look('rgb(255, 255, 255)', 'rgb(0, 0, 0)', true))).toBeNull();
    expect(textContrast(look('nonsense', 'rgb(0, 0, 0)'))).toBeNull();
    expect(textContrast(look('rgba(255, 255, 255, 0.5)', 'rgb(0, 0, 0)'))).toBeLessThan(textContrast(look('rgb(255, 255, 255)', 'rgb(0, 0, 0)'))!);
  });

  it('reports a state that makes readable text too faint, once, naming the states and the worst ratio', () => {
    const found = contrastFindings(withLooks({ hover: WHITE_ON_PALE, active: WHITE_ON_MID }));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'warning', confidence: 'likely', elementId: 't' });
    expect(found[0]!.title).toMatch(/drops to 1\.\d+:1 when it is hovered, pressed \(4\.5:1 needed\)/);
    expect(found[0]!.explanation).toContain('rgb(191, 219, 254)');
  });

  it('asks less of large text', () => {
    expect(contrastFindings(withLooks({ hover: WHITE_ON_MID }, { size: 24 }))).toEqual([]);
    expect(contrastFindings(withLooks({ hover: WHITE_ON_MID }, { size: 19, weight: 700 }))).toEqual([]);
    expect(contrastFindings(withLooks({ hover: WHITE_ON_MID }, { size: 19 }))).toHaveLength(1);
  });

  it('leaves text that is already too faint at rest to the accessibility checks', () => {
    expect(contrastFindings(withLooks({ rest: WHITE_ON_PALE, hover: WHITE_ON_PALE, 'focus-visible': WHITE_ON_PALE, active: WHITE_ON_PALE }))).toEqual([]);
  });

  it('judges a state of a button with no background at rest', () => {
    const ghost = look('rgb(255, 255, 255)', 'rgba(0, 0, 0, 0)');
    expect(contrastFindings(withLooks({ rest: ghost, hover: WHITE_ON_PALE, 'focus-visible': ghost, active: ghost }))).toHaveLength(1);
  });

  it('counts what could be judged, and says nothing about disabled or unclear ones', () => {
    expect(contrastFindings(withLooks({ hover: WHITE_ON_PALE }, { disabled: true }))).toEqual([]);
    const unclear = look('rgb(255, 255, 255)', 'rgb(255, 255, 255)', true);
    const a = analyzeStates({ probes: [withLooks({ rest: unclear, hover: unclear, 'focus-visible': unclear, active: unclear }), withLooks({}), probe('no-text')], unresolved: 0 });
    expect(a.summary.contrastJudged).toBe(1);
    expect(a.findings.filter((f) => f.kind === 'low-contrast-in-state')).toEqual([]);
  });
});

// ---- which elements are tried -------------------------------------------------------------------------------------------------

const cluster = (id: string, componentType: ComponentCluster['componentType'], n: number): ComponentCluster => ({
  clusterId: id, componentType, detectionConfidence: 'definite', sizeBucket: 'md', consistencyScore: 90, totalInstances: n, recommendedSpec: {}, outliers: [],
  members: Array.from({ length: n }, (_, i) => ({ elementId: `${id}-${i}`, selector: `.${id}-${i}` })),
});

describe('choosing what to try', () => {
  it('takes buttons, inputs and selects, not cards or badges', () => {
    const t = pickStateTargets([cluster('b', 'button', 2), cluster('c', 'card', 5), cluster('g', 'badge', 5), cluster('i', 'input', 1), cluster('s', 'select', 1)]);
    expect(t.map((x) => x.kind)).toEqual(['button', 'button', 'input', 'select']);
    expect(t[0]).toEqual({ elementId: 'b-0', selector: '.b-0', group: 'b', kind: 'button', ownText: false });
    const withText = cluster('x', 'button', 1);
    withText.members![0]!.ownText = true;
    expect(pickStateTargets([withText])[0]!.ownText).toBe(true);
  });
  it('caps a group, and the whole run', () => {
    expect(pickStateTargets([cluster('b', 'button', 50)])).toHaveLength(MAX_PER_GROUP);
    const many = Array.from({ length: 10 }, (_, i) => cluster(`g${i}`, 'button', 12));
    expect(pickStateTargets(many)).toHaveLength(MAX_PROBE_TARGETS);
  });
  it('copes with a group that has no member list', () => {
    const c = { ...cluster('b', 'button', 3) } as ComponentCluster;
    delete c.members;
    expect(pickStateTargets([c])).toEqual([]);
  });
});
