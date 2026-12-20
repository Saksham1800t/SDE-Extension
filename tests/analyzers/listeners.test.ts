import { describe, expect, it } from 'vitest';
import { COLLECT_EXPRESSION, probeListeners } from '../../src/background/cdp-listeners';
import type { Send } from '../../src/background/cdp-states';
import { analyzeListeners } from '../../src/analyzers/listeners';
import type { HandlerTarget } from '../../src/types/handlers';

const target = (path: string, o: Partial<HandlerTarget> = {}): HandlerTarget => ({ path, tag: 'div', role: 'button', ownClick: false, ownKey: false, aboveClick: false, aboveKey: false, ...o });

describe('which controls answer only the mouse', () => {
  it('flags a control with its own click listener and no key listener anywhere, as likely', () => {
    const a = analyzeListeners({ targets: [target('#a', { ownClick: true })] });
    expect(a.findings).toHaveLength(1);
    expect(a.findings[0]).toMatchObject({ severity: 'warning', confidence: 'likely', path: '#a', role: 'button' });
    expect(a.doubts).toEqual([]);
    expect(a.summary).toEqual({ controls: 1, handled: 0, mouseOnly: 1, unsure: 0, silent: 0 });
  });

  it('passes a control that listens for keys itself', () => {
    const a = analyzeListeners({ targets: [target('#a', { ownClick: true, ownKey: true, aboveKey: true })] });
    expect(a.findings).toEqual([]);
    expect(a.doubts).toEqual([]);
    expect(a.summary.handled).toBe(1);
  });

  it('does not decide when only something higher up listens', () => {
    const a = analyzeListeners({ targets: [target('#keys', { ownClick: true, aboveKey: true }), target('#click', { aboveClick: true })] });
    expect(a.findings).toEqual([]);
    expect(a.doubts.map((d) => d.path)).toEqual(['#keys', '#click']);
    expect(a.summary.unsure).toBe(2);
  });

  it('says nothing about a control that listens for neither', () => {
    const a = analyzeListeners({ targets: [target('#a')] });
    expect(a.findings).toEqual([]);
    expect(a.summary).toEqual({ controls: 1, handled: 0, mouseOnly: 0, unsure: 0, silent: 1 });
  });

  it('names the keys and the native element for each role', () => {
    const roles = ['button', 'link', 'checkbox', 'switch'] as const;
    const a = analyzeListeners({ targets: roles.map((role) => target(`#${role}`, { role, ownClick: true })) });
    expect(a.findings.map((f) => f.fix)).toEqual([
      expect.stringContaining('<button>'),
      expect.stringContaining('<a href>'),
      expect.stringContaining('<input type="checkbox">'),
      expect.stringContaining('<button>'),
    ]);
    expect(a.findings[1]!.explanation).toContain('so Enter do nothing');
  });

  it('lists at most ten of each and still counts them all', () => {
    const many = Array.from({ length: 15 }, (_, i) => [target(`#m${i}`, { ownClick: true }), target(`#u${i}`, { aboveKey: true })]).flat();
    const a = analyzeListeners({ targets: many });
    expect(a.findings).toHaveLength(10);
    expect(a.doubts).toHaveLength(10);
    expect(a.summary).toEqual({ controls: 30, handled: 0, mouseOnly: 15, unsure: 15, silent: 0 });
  });
});

describe('looking through the debugger', () => {
  /** Two controls under one shared parent (node 1); node 2 stands for the window. */
  const info = [
    { path: 'div#8f14e45fceea167a5a36dedd4bea2543', tag: 'div', role: 'button', self: 0, above: [1, 2] },
    { path: '#b', tag: 'span', role: 'checkbox', self: 3, above: [1, 2] },
  ];
  const heard: Record<string, string[]> = { n0: ['click'], n1: [], n2: ['keydown'], n3: ['keyup', 'focus'] };
  const page = (o: { failOn?: string; info?: unknown } = {}) => {
    const log: string[] = [];
    const send: Send = async (method, params = {}) => {
      log.push(method === 'DOMDebugger.getEventListeners' ? `${method} ${String(params.objectId)}` : method);
      if (method === o.failOn) throw new Error('boom');
      if (method === 'Runtime.evaluate' && params.expression === COLLECT_EXPRESSION) return { result: { objectId: 'root' } };
      if (method === 'Runtime.callFunctionOn') return String(params.functionDeclaration).includes('this.info') ? { result: { value: o.info ?? info } } : { result: { objectId: 'nodes' } };
      if (method === 'Runtime.getProperties') return { result: [0, 1, 2, 3].map((i) => ({ name: String(i), value: { objectId: `n${i}` } })) };
      if (method === 'DOMDebugger.getEventListeners') return { listeners: (heard[String(params.objectId)] ?? []).map((type) => ({ type })) };
      return {};
    };
    return { send, log };
  };

  it('reads what each control and everything above it listens for, asking once per node', async () => {
    const p = page();
    const r = await probeListeners(p.send);
    expect(r.targets).toMatchObject([
      { tag: 'div', role: 'button', ownClick: true, ownKey: false, aboveClick: false, aboveKey: true },
      { tag: 'span', role: 'checkbox', ownClick: false, ownKey: true, aboveClick: false, aboveKey: true },
    ]);
    expect(p.log.filter((l) => l.startsWith('DOMDebugger'))).toHaveLength(4);
    expect(p.log.at(-1)).toBe('Runtime.releaseObjectGroup');
  });

  it('masks the positions it reports', async () => {
    const r = await probeListeners(page().send);
    expect(r.targets[0]!.path).toContain('REDACTED');
  });

  it('lets go of the page objects when a step fails', async () => {
    const p = page({ failOn: 'DOMDebugger.getEventListeners' });
    await expect(probeListeners(p.send)).rejects.toThrow('boom');
    expect(p.log.at(-1)).toBe('Runtime.releaseObjectGroup');
    const q = page({ info: 'nonsense' });
    await expect(probeListeners(q.send)).rejects.toThrow('could not be read');
    expect(q.log.at(-1)).toBe('Runtime.releaseObjectGroup');
  });

  it('collects the page with a script that only looks', () => {
    expect(COLLECT_EXPRESSION).not.toMatch(/\.click\(|\.focus\(|\.blur\(|\.style\b|setAttribute|dispatchEvent|addEventListener|\.submit\(|\.remove\(/);
    expect(COLLECT_EXPRESSION).toContain('tabindex');
  });
});
