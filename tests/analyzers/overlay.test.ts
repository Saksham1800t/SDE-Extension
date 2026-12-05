import { describe, expect, it, vi } from 'vitest';
import { clipBox, isInView, labelPlacement, LABEL_MAX_CHARS, SEVERITY_COLORS, truncateLabel } from '../../src/content/overlay-geometry';
import { createOverlayStore, itemsForCluster, itemsForIssue } from '../../src/devtools/panel/stores/overlay-store';
import { isPanelToWorker, isWorkerToContent, MAX_OVERLAY_ITEMS, type OverlayItem, type PanelToWorker } from '../../src/types/messages';

const r = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe('clipBox', () => {
  it('keeps a box that is fully inside', () => expect(clipBox(r(10, 20, 100, 50), 800, 600)).toEqual(r(10, 20, 100, 50)));
  it('clips to each edge', () => {
    expect(clipBox(r(-20, -10, 100, 50), 800, 600)).toEqual(r(0, 0, 80, 40));
    expect(clipBox(r(750, 560, 100, 100), 800, 600)).toEqual(r(750, 560, 50, 40));
  });
  it('returns null when nothing is visible', () => {
    expect(clipBox(r(900, 10, 50, 50), 800, 600)).toBeNull(); // right of the viewport
    expect(clipBox(r(10, -100, 50, 50), 800, 600)).toBeNull(); // above it
    expect(clipBox(r(10, 10, 0, 50), 800, 600)).toBeNull(); // zero width
    expect(clipBox(r(799.5, 10, 50, 50), 800, 600)).toBeNull(); // under 1px sliver
  });
});

describe('labels', () => {
  it('collapses whitespace and truncates with an ellipsis', () => {
    expect(truncateLabel('  Page   scrolls\n horizontally ')).toBe('Page scrolls horizontally');
    const long = truncateLabel('x'.repeat(100));
    expect(long).toHaveLength(LABEL_MAX_CHARS);
    expect(long.endsWith('…')).toBe(true);
  });
  it('places the label above the box unless it would leave the viewport', () => {
    expect(labelPlacement(r(0, 100, 10, 10))).toBe('above');
    expect(labelPlacement(r(0, 18, 10, 10))).toBe('above');
    expect(labelPlacement(r(0, 5, 10, 10))).toBe('inside');
  });
});

describe('isInView', () => {
  it('is true only when the whole box is visible', () => {
    expect(isInView(r(10, 10, 100, 100), 800, 600)).toBe(true);
    expect(isInView(r(10, 550, 100, 100), 800, 600)).toBe(false);
    expect(isInView(r(-1, 10, 100, 100), 800, 600)).toBe(false);
  });
  it('respects a margin', () => {
    expect(isInView(r(5, 5, 100, 100), 800, 600, 10)).toBe(false);
    expect(isInView(r(10, 10, 100, 100), 800, 600, 10)).toBe(true);
  });
});

it('has a distinct colour per severity', () => {
  expect(new Set(Object.values(SEVERITY_COLORS)).size).toBe(3);
});

describe('overlay items', () => {
  it('maps an issue to one box per element, with the severity and a short title', () => {
    const items = itemsForIssue({ elementIds: ['a', 'b'], severity: 'critical', title: 'Main content causes horizontal scrolling and more words here' });
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ elementId: 'a', severity: 'critical' });
    expect(items[0]!.label.length).toBeLessThanOrEqual(40);
  });
  it('caps the number of boxes', () => {
    const ids = Array.from({ length: 250 }, (_, i) => `e${i}`);
    expect(itemsForIssue({ elementIds: ids, severity: 'info', title: 't' })).toHaveLength(MAX_OVERLAY_ITEMS);
  });
  it('maps component outliers to warning boxes', () => {
    const items = itemsForCluster({ componentType: 'button', outliers: [{ elementId: 'x', selector: '#x', diffs: {} }] });
    expect(items).toEqual([{ elementId: 'x', severity: 'warning', label: 'button outlier' }]);
  });
});

describe('overlay store', () => {
  const item: OverlayItem = { elementId: 'a', severity: 'warning', label: 'x' };
  const setup = () => {
    const sent: PanelToWorker[] = [];
    const store = createOverlayStore();
    store.bind((m) => void sent.push(m), 7);
    return { store, sent };
  };

  it('sends a highlight with the tab id and records the active key', () => {
    const { store, sent } = setup();
    store.highlight('k1', [item]);
    expect(sent).toEqual([{ kind: 'overlay/highlight', tabId: 7, items: [item], scroll: true }]);
    expect(store.getState().activeKey).toBe('k1');
  });
  it('toggle turns the same key off and a different key replaces it', () => {
    const { store, sent } = setup();
    store.toggle('k1', [item]);
    store.toggle('k2', [item]);
    expect(store.getState().activeKey).toBe('k2');
    store.toggle('k2', [item]);
    expect(store.getState().activeKey).toBeNull();
    expect(sent.map((m) => m.kind)).toEqual(['overlay/highlight', 'overlay/highlight', 'overlay/clear']);
  });
  it('clear only talks to the page when something is highlighted', () => {
    const { store, sent } = setup();
    store.clear();
    expect(sent).toEqual([]);
    store.highlight('k', [item]);
    store.clear();
    store.clear();
    expect(sent.filter((m) => m.kind === 'overlay/clear')).toHaveLength(1);
  });
  it('does nothing without a connection or without elements', () => {
    const unbound = createOverlayStore();
    unbound.highlight('k', [item]);
    expect(unbound.getState().activeKey).toBeNull();
    const { store, sent } = setup();
    store.highlight('k', []);
    expect(sent).toEqual([]);
    expect(store.getState().activeKey).toBeNull();
  });
  it('notifies subscribers', () => {
    const { store } = setup();
    const listener = vi.fn();
    const off = store.subscribe(listener);
    store.highlight('k', [item]);
    store.clear();
    off();
    store.highlight('k2', [item]);
    expect(listener).toHaveBeenCalledTimes(2);
  });
});

describe('overlay message guards', () => {
  const item = { elementId: 'a', severity: 'critical', label: 'x' };
  it('accepts valid panel messages', () => {
    expect(isPanelToWorker({ kind: 'overlay/highlight', tabId: 1, items: [item], scroll: true })).toBe(true);
    expect(isPanelToWorker({ kind: 'overlay/clear', tabId: 1 })).toBe(true);
  });
  it('rejects malformed ones: bad severity, missing fields, too many items', () => {
    expect(isPanelToWorker({ kind: 'overlay/highlight', tabId: 1, items: [{ ...item, severity: 'bad' }], scroll: true })).toBe(false);
    expect(isPanelToWorker({ kind: 'overlay/highlight', tabId: 1, items: [{ elementId: 'a' }], scroll: true })).toBe(false);
    expect(isPanelToWorker({ kind: 'overlay/highlight', tabId: 1, items: [item], scroll: 'yes' })).toBe(false);
    expect(isPanelToWorker({ kind: 'overlay/highlight', tabId: 1, items: Array(MAX_OVERLAY_ITEMS + 1).fill(item), scroll: true })).toBe(false);
    expect(isPanelToWorker({ kind: 'overlay/clear' })).toBe(false);
  });
  it('content script accepts highlight and clear, and still rejects unknown kinds', () => {
    expect(isWorkerToContent({ kind: 'overlay/highlight', items: [item], scroll: false })).toBe(true);
    expect(isWorkerToContent({ kind: 'overlay/clear' })).toBe(true);
    expect(isWorkerToContent({ kind: 'scan/request', requestId: 'a' })).toBe(true);
    expect(isWorkerToContent({ kind: 'scan/request' })).toBe(false);
    expect(isWorkerToContent({ kind: 'overlay/other' })).toBe(false);
    expect(isWorkerToContent(null)).toBe(false);
  });
});
