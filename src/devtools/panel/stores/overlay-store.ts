// Tracks which issue is highlighted on the page and sends highlight/clear requests. One store per view.
import type { AuditIssue, ComponentCluster } from '../../../types/audit';
import { MAX_OVERLAY_ITEMS, type OverlayItem, type PanelToWorker } from '../../../types/messages';

export interface OverlayState {
  /** dedupeKey of the issue (or clusterId of the component group) being highlighted. */
  activeKey: string | null;
}

const LABEL_MAX = 40;

function short(label: string): string {
  const clean = label.replace(/\s+/g, ' ').trim();
  return clean.length > LABEL_MAX ? `${clean.slice(0, LABEL_MAX - 1)}…` : clean;
}

/** Boxes for an issue: one per listed element, coloured by severity. */
export function itemsForIssue(issue: Pick<AuditIssue, 'elementIds' | 'severity' | 'title'>): OverlayItem[] {
  return issue.elementIds.slice(0, MAX_OVERLAY_ITEMS).map((elementId) => ({ elementId, severity: issue.severity, label: short(issue.title) }));
}

/** Boxes for the outliers of a component group. */
export function itemsForCluster(cluster: Pick<ComponentCluster, 'outliers' | 'componentType'>): OverlayItem[] {
  return cluster.outliers.slice(0, MAX_OVERLAY_ITEMS).map((o) => ({ elementId: o.elementId, severity: 'warning' as const, label: `${cluster.componentType} outlier` }));
}

export function createOverlayStore() {
  let state: OverlayState = { activeKey: null };
  const listeners = new Set<() => void>();
  let send: ((m: PanelToWorker) => void) | null = null;
  let tabId = 0;

  const set = (activeKey: string | null) => {
    state = { activeKey };
    listeners.forEach((l) => l());
  };

  const store = {
    getState: (): OverlayState => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /** The panel's port and the inspected tab; called once the connection exists. */
    bind(sendFn: (m: PanelToWorker) => void, tab: number): void {
      send = sendFn;
      tabId = tab;
    },
    highlight(key: string, items: OverlayItem[], scroll = true): void {
      if (!send || items.length === 0) return;
      send({ kind: 'overlay/highlight', tabId, items: items.slice(0, MAX_OVERLAY_ITEMS), scroll });
      set(key);
    },
    /** Click again to turn the highlight off. */
    toggle(key: string, items: OverlayItem[]): void {
      if (state.activeKey === key) store.clear();
      else store.highlight(key, items);
    },
    clear(): void {
      if (state.activeKey !== null && send) send({ kind: 'overlay/clear', tabId });
      set(null);
    },
  };
  return store;
}

export type OverlayStore = ReturnType<typeof createOverlayStore>;
export const overlayStore: OverlayStore = createOverlayStore();
