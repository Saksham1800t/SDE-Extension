// Saved baselines (PLAN §14, v0.5), kept in chrome.storage.local and nowhere else. One store per panel.
import { baselineOf, editBaseline, MAX_BASELINES, sanitizeBaselines, withBaseline, withoutBaseline } from '../../../analyzers/baseline';
import type { AuditReport } from '../../../types/audit';
import type { Baseline } from '../../../types/baseline';
import type { BaselineEdit } from '../../../analyzers/baseline';
import type { SettingsStorage } from './settings-store';

export const BASELINES_KEY = 'sde-deslop-baselines';

export function createBaselineStore(storage: SettingsStorage | null, now: () => number = Date.now, makeId: () => string = () => crypto.randomUUID()) {
  let state: readonly Baseline[] = [];
  const listeners = new Set<() => void>();
  const apply = (next: readonly Baseline[], persist: boolean) => {
    state = next;
    if (persist) void storage?.set({ [BASELINES_KEY]: next }).catch(() => undefined);
    listeners.forEach((l) => l());
  };
  return {
    getState: (): readonly Baseline[] => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    async load(): Promise<void> {
      if (!storage) return;
      try {
        const saved = (await storage.get(BASELINES_KEY))[BASELINES_KEY];
        if (saved !== undefined) apply(sanitizeBaselines(saved), false);
      } catch {
        // keep what is in memory
      }
    },
    /** Saves a summary of a finished scan and returns it. */
    save(report: AuditReport, name: string): Baseline {
      const baseline = baselineOf(report, name, makeId(), now());
      apply(withBaseline(state, baseline), true);
      return baseline;
    },
    /** Renames a baseline or changes the pages and screen sizes it applies to. Returns why it could not be done, or null. */
    update(id: string, edit: BaselineEdit, pageUrl: string, viewport?: Baseline['viewportLabel']): string | null {
      const result = editBaseline(state, id, edit, pageUrl, viewport);
      if (result.error !== null) return result.error;
      apply(result.baselines, true);
      return null;
    },
    /**
     * Adds a baseline read from a file. One already saved is left as it is, and a full list is not added to: dropping the oldest
     * to make room is only done for a scan the person saves themselves.
     */
    add(baseline: Baseline): 'added' | 'exists' | 'full' {
      if (state.some((b) => b.id === baseline.id)) return 'exists';
      if (state.length >= MAX_BASELINES) return 'full';
      apply(withBaseline(state, baseline), true);
      return 'added';
    },
    remove: (id: string): void => apply(withoutBaseline(state, id), true),
  };
}

export type BaselineStore = ReturnType<typeof createBaselineStore>;

export const baselineStore: BaselineStore = createBaselineStore(typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null);
