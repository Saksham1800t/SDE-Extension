import { describe, expect, it } from 'vitest';
import { mergeAxe, mergeElements } from '../../src/analyzers/live-merge';
import { isContentToWorker, isPanelToWorker, isWorkerToContent, isWorkerToPanel } from '../../src/types/messages';
import type { AxeRuleSlice } from '../../src/types/a11y';
import type { LiveDelta } from '../../src/types/live';
import type { ElementSnapshot } from '../../src/types/snapshot';
import { el } from './factory';

const at = (id: string, parentId: string | null, o: Parameters<typeof el>[0] = {}): ElementSnapshot => el({ id, parentId, ...o });
const page = () => [at('html', null), at('body', 'html'), at('list', 'body'), at('a', 'list'), at('a1', 'a'), at('b', 'list'), at('footer', 'body')];
const delta = (o: Partial<LiveDelta> = {}): LiveDelta => ({
  replaced: [], gone: [], elements: [], moved: [], documentScroll: { scrollWidth: 800, clientWidth: 800 }, viewport: { width: 800, height: 600 }, ...o,
});
const ids = (els: ElementSnapshot[]) => els.map((e) => e.id);

describe('merging a changed subtree', () => {
  it('replaces it where it was, so document order stays', () => {
    const next = [at('list', 'body', { childCount: 3 }), at('new', 'list'), at('b', 'list')];
    const r = mergeElements(page(), delta({ replaced: ['list'], gone: ['a', 'a1'], elements: next }));
    expect(ids(r.elements)).toEqual(['html', 'body', 'list', 'new', 'b', 'footer']);
    expect(r.elements[2]!.childCount).toBe(3);
    expect([...r.stale].sort()).toEqual(['a', 'a1', 'b', 'list']);
    expect([...r.gone].sort()).toEqual(['a', 'a1']);
  });

  it('refreshes ancestors read on their own without touching their other children', () => {
    const r = mergeElements(page(), delta({ replaced: ['a'], elements: [at('body', 'html', { childCount: 9 }), at('a', 'list')], gone: ['a1'] }));
    expect(ids(r.elements)).toEqual(['html', 'body', 'list', 'a', 'b', 'footer']);
    expect(r.elements[1]!.childCount).toBe(9);
    expect(r.stale.has('body')).toBe(false);
  });

  it('moves and hides elements that were not read again', () => {
    const r = mergeElements(page(), delta({ moved: [{ id: 'footer', x: 5, y: 40, width: 100, height: 0, scrollX: 0, scrollY: 300, visible: false }] }));
    const footer = r.elements.find((e) => e.id === 'footer')!;
    expect(footer).toMatchObject({ visible: false, rectViewport: { x: 5, y: 40, height: 0 }, rectDoc: { x: 5, y: 340 } });
  });

  it('appends a part that was not known before', () => {
    const r = mergeElements(page(), delta({ replaced: ['late'], elements: [at('late', 'body'), at('late1', 'late')] }));
    expect(ids(r.elements).slice(-2)).toEqual(['late', 'late1']);
    expect(r.elements).toHaveLength(9);
  });

  it('never lists an element twice, also when the whole document is replaced', () => {
    const all = page();
    const r = mergeElements(all, delta({ replaced: ['html'], elements: page() }));
    expect(ids(r.elements)).toEqual(ids(all));
  });
});

describe('merging accessibility results', () => {
  const slice = (ruleId: string, kind: AxeRuleSlice['kind'], ...nodes: string[]): AxeRuleSlice => ({
    ruleId, kind, impact: 'serious', help: ruleId, description: '', helpUrl: '', tags: [], nodes: nodes.map((elementId) => ({ elementId })),
  });
  const before = [slice('image-alt', 'violation', 'a', 'footer'), slice('region', 'violation', 'footer'), slice('label', 'pass'), slice('link-name', 'violation', 'a1')];
  const summary = (s: AxeRuleSlice[]) => s.map((r) => `${r.ruleId}/${r.kind}:${r.nodes.map((n) => n.elementId).join(',')}`);

  it('drops what was said about changed elements, replaces page rules, keeps the rest', () => {
    const next = [slice('image-alt', 'violation', 'new'), slice('heading-order', 'violation', 'b')];
    expect(summary(mergeAxe(before, next, new Set(['a', 'a1']), new Set(['a1'])))).toEqual(['image-alt/violation:footer', 'label/pass:', 'image-alt/violation:new', 'heading-order/violation:b']);
  });

  it('without a new run only forgets elements that left the page', () => {
    expect(summary(mergeAxe(before, undefined, new Set(['a', 'a1']), new Set(['a1'])))).toEqual(['image-alt/violation:a,footer', 'region/violation:footer', 'label/pass:']);
  });
});

describe('live messages', () => {
  const start = { kind: 'watch/start', tabId: 1, watchId: 'scan-1', debounceMs: 400, axe: true };
  it('accepts a start within range and refuses one outside it', () => {
    expect(isPanelToWorker(start)).toBe(true);
    for (const bad of [{ debounceMs: 10 }, { debounceMs: 9000 }, { watchId: '' }, { axe: 'yes' }]) expect(isPanelToWorker({ ...start, ...bad }), JSON.stringify(bad)).toBe(false);
    expect(isWorkerToContent({ kind: 'watch/start', watchId: 'scan-1', debounceMs: 400, axe: false })).toBe(true);
    expect(isWorkerToContent({ kind: 'watch/stop' })).toBe(true);
  });
  it('checks the shape of what a page sends', () => {
    const msg = { kind: 'live/delta', watchId: 'scan-1', frameId: -1, delta: delta({ moved: [{ id: 'a', x: 0, y: 0, width: 1, height: 1, scrollX: 0, scrollY: 0, visible: true }] }) };
    expect(isContentToWorker(msg)).toBe(true);
    expect(isWorkerToPanel(msg)).toBe(true);
    for (const bad of [{ moved: [{ id: 'a' }] }, { replaced: [1] }, { elements: 'x' }, { viewport: {} }, { axe: [{}] }]) {
      expect(isContentToWorker({ ...msg, delta: { ...msg.delta, ...bad } }), JSON.stringify(bad)).toBe(false);
    }
    expect(isWorkerToPanel({ kind: 'live/busy', watchId: 'scan-1' })).toBe(true);
  });
});
