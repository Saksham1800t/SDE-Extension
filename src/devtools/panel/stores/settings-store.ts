// The user's settings, saved in chrome.storage.local (nothing leaves the browser). One store per panel.
import { DEFAULT_SETTINGS, sanitizeSettings, withCap, withCapsEnabled, withDebounce, withLiveUpdates, withRuleEnabled, withThreshold, withTokens, type CapKey, type Settings, type ThresholdKey } from '../../../analyzers/settings';
import type { TokenSet } from '../../../types/tokens';

export const SETTINGS_KEY = 'sde-deslop-settings';

export interface SettingsStorage {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export function createSettingsStore(storage: SettingsStorage | null) {
  let state: Settings = DEFAULT_SETTINGS;
  const listeners = new Set<() => void>();
  const apply = (next: Settings, persist: boolean) => {
    state = next;
    if (persist) void storage?.set({ [SETTINGS_KEY]: next }).catch(() => undefined);
    listeners.forEach((l) => l());
  };
  return {
    getState: (): Settings => state,
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /** Reads the saved settings; the defaults stay in place when nothing is saved or storage is unavailable. */
    async load(): Promise<void> {
      if (!storage) return;
      try {
        const saved = (await storage.get(SETTINGS_KEY))[SETTINGS_KEY];
        if (saved !== undefined) apply(sanitizeSettings(saved), false);
      } catch {
        // keep the defaults
      }
    },
    setRuleEnabled: (ruleId: string, enabled: boolean): void => apply(withRuleEnabled(state, ruleId, enabled), true),
    setThreshold: (key: ThresholdKey, value: number): void => apply(withThreshold(state, key, value), true),
    setCapsEnabled: (enabled: boolean): void => apply(withCapsEnabled(state, enabled), true),
    setCap: (key: CapKey, value: number): void => apply(withCap(state, key, value), true),
    setLiveUpdates: (enabled: boolean): void => apply(withLiveUpdates(state, enabled), true),
    setDebounce: (ms: number): void => apply(withDebounce(state, ms), true),
    setTokens: (tokens: TokenSet | null): void => apply(withTokens(state, tokens), true),
    /** Rules, thresholds, caps and live updates go back to the defaults; the imported tokens are the person's own data and stay. */
    reset: (): void => apply({ ...sanitizeSettings(null), tokens: state.tokens }, true),
  };
}

export type SettingsStore = ReturnType<typeof createSettingsStore>;

export const settingsStore: SettingsStore = createSettingsStore(typeof chrome !== 'undefined' && chrome.storage?.local ? chrome.storage.local : null);
