import { CAP_MAX, CAP_MIN, capDefault, CAPS, isDefault, RULE_CATALOG, THRESHOLDS, type CapKey, type Settings, type ThresholdKey } from '../../../analyzers/settings';
import { DEFAULT_RULE_CONFIG } from '../../../types/config';
import { DEBOUNCE_MAX_MS, DEBOUNCE_MIN_MS } from '../../../types/live';
import type { DiscoveredPatterns, TokenSet } from '../../../types/tokens';
import { TokensSection } from './TokensSection';
import { btnPrimary, btnSecondary, SectionTitle } from './ui';

export interface SeenRule {
  id: string;
  label: string;
}

interface Props {
  settings: Settings;
  /** Accessibility rules found by the current scan: they are not in the built-in list. */
  seenRules: SeenRule[];
  onRuleEnabled: (ruleId: string, enabled: boolean) => void;
  onThreshold: (key: ThresholdKey, value: number) => void;
  onCapsEnabled: (enabled: boolean) => void;
  onCap: (key: CapKey, value: number) => void;
  onLiveUpdates: (enabled: boolean) => void;
  onDebounce: (ms: number) => void;
  /** What the last scan found on the page, if there is one. */
  discovered: DiscoveredPatterns | null;
  onTokens: (tokens: TokenSet | null) => void;
  onReset: () => void;
  onClose: () => void;
}

function RuleToggle({ id, label, muted, onChange }: { id: string; label: string; muted: boolean; onChange: (enabled: boolean) => void }) {
  return (
    <li>
      <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-surface">
        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" checked={!muted} onChange={(e) => onChange(e.target.checked)} data-rule={id} />
        <span className="flex min-w-0 flex-col">
          <span className="text-sm">{label}</span>
          <span className="truncate font-mono text-2xs text-fg-3">{id}</span>
        </span>
      </label>
    </li>
  );
}

/** Which rules are on and a few thresholds. Changes apply at once to the scan on screen and are saved in this browser. */
export function SettingsView({ settings, seenRules, onRuleEnabled, onThreshold, onCapsEnabled, onCap, onLiveUpdates, onDebounce, discovered, onTokens, onReset, onClose }: Props) {
  const muted = new Set(settings.mutedRules);
  const known = new Set(RULE_CATALOG.map((r) => r.id));
  const extra = new Map<string, string>();
  for (const r of seenRules) if (!known.has(r.id)) extra.set(r.id, r.label);
  for (const id of settings.mutedRules) if (!known.has(id) && !extra.has(id)) extra.set(id, id); // switched off earlier, not in this scan
  const groups = [...new Set(RULE_CATALOG.map((r) => r.group))];

  return (
    <section aria-label="Settings" data-testid="settings" className="thin-scroll flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-md font-bold tracking-tight">Settings</h2>
        <div className="flex items-center gap-2">
          <button type="button" className={btnSecondary} onClick={onReset} disabled={isDefault(settings)} data-testid="settings-reset">Reset to defaults</button>
          <button type="button" className={btnPrimary} onClick={onClose} data-testid="settings-done">Done</button>
        </div>
      </div>
      <p className="text-sm text-fg-2">Changes apply to the scan on screen straight away and are saved in this browser only.</p>

      <TokensSection tokens={settings.tokens} discovered={discovered} onTokens={onTokens} />

      <div className="space-y-2">
        <SectionTitle>Thresholds</SectionTitle>
        <ul className="overflow-hidden rounded-lg border border-line bg-panel">
          {THRESHOLDS.map((t) => (
            <li key={t.key} className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
              <label htmlFor={`threshold-${t.key}`} className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">{t.label}</span>
                <span className="text-xs text-fg-3">{t.hint}</span>
              </label>
              <input
                id={`threshold-${t.key}`}
                type="number"
                min={t.min}
                max={t.max}
                step={t.step}
                value={settings.thresholds[t.key] ?? defaultOf(t.key)}
                onChange={(e) => e.target.value !== '' && onThreshold(t.key, Number(e.target.value))}
                className="h-8 w-20 shrink-0 rounded-md border border-line-strong bg-surface px-2 text-right font-mono text-sm tabular-nums"
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2" data-testid="settings-caps">
        <SectionTitle>Score caps</SectionTitle>
        <p className="text-xs text-fg-3">A page with a critical accessibility or layout issue cannot score above these, whatever else is good about it. The lower of the two that apply is used.</p>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-surface">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" checked={settings.capsOff !== true} onChange={(e) => onCapsEnabled(e.target.checked)} data-testid="settings-caps-enabled" />
          <span className="text-sm">Cap the score when a critical issue is found</span>
        </label>
        <ul className="overflow-hidden rounded-lg border border-line bg-panel">
          {CAPS.map((c) => (
            <li key={c.key} className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
              <label htmlFor={`cap-${c.key}`} className="flex min-w-0 flex-col">
                <span className="text-sm font-medium">{c.label}</span>
                <span className="text-xs text-fg-3">{c.hint}</span>
              </label>
              <input
                id={`cap-${c.key}`}
                type="number"
                min={CAP_MIN}
                max={CAP_MAX}
                step={1}
                disabled={settings.capsOff === true}
                value={settings.caps?.[c.key] ?? capDefault(c.key)}
                onChange={(e) => e.target.value !== '' && onCap(c.key, Number(e.target.value))}
                className="h-8 w-20 shrink-0 rounded-md border border-line-strong bg-surface px-2 text-right font-mono text-sm tabular-nums disabled:opacity-50"
              />
            </li>
          ))}
        </ul>
      </div>

      <div className="space-y-2" data-testid="settings-live">
        <SectionTitle>Live updates</SectionTitle>
        <p className="text-xs text-fg-3">After a scan, the report follows the page: only what changed is read again. Changes made only through a style sheet's script interface, without touching the page, are not noticed.</p>
        <label className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 hover:bg-surface">
          <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]" checked={settings.manualOnly !== true} onChange={(e) => onLiveUpdates(e.target.checked)} data-testid="settings-live-enabled" />
          <span className="text-sm">Update the report when the page changes</span>
        </label>
        <div className="flex items-center justify-between gap-3 rounded-lg border border-line bg-panel px-3 py-2.5">
          <label htmlFor="live-debounce" className="flex min-w-0 flex-col">
            <span className="text-sm font-medium">Wait after the last change</span>
            <span className="text-xs text-fg-3">Milliseconds, from {DEBOUNCE_MIN_MS} to {DEBOUNCE_MAX_MS}. Press Enter to apply.</span>
          </label>
          {/* Applied on Enter or on leaving: clamping each keystroke would turn a typed 1500 into 150 at the first digit. */}
          <input
            key={settings.debounceMs ?? DEFAULT_RULE_CONFIG.mutationDebounceMs}
            id="live-debounce"
            type="number"
            min={DEBOUNCE_MIN_MS}
            max={DEBOUNCE_MAX_MS}
            step={50}
            disabled={settings.manualOnly === true}
            defaultValue={settings.debounceMs ?? DEFAULT_RULE_CONFIG.mutationDebounceMs}
            onBlur={(e) => e.target.value !== '' && onDebounce(Number(e.target.value))}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            className="h-8 w-20 shrink-0 rounded-md border border-line-strong bg-surface px-2 text-right font-mono text-sm tabular-nums disabled:opacity-50"
          />
        </div>
      </div>

      <div className="space-y-3">
        <SectionTitle>Rules</SectionTitle>
        <p className="text-xs text-fg-3">Untick a rule to hide its findings and keep them out of the score.</p>
        {groups.map((g) => (
          <div key={g} className="space-y-1">
            <h3 className="px-2 text-xs font-semibold uppercase tracking-wide text-fg-3">{g}</h3>
            <ul>
              {RULE_CATALOG.filter((r) => r.group === g).map((r) => <RuleToggle key={r.id} id={r.id} label={r.label} muted={muted.has(r.id)} onChange={(on) => onRuleEnabled(r.id, on)} />)}
            </ul>
          </div>
        ))}
        {extra.size > 0 && (
          <div className="space-y-1">
            <h3 className="px-2 text-xs font-semibold uppercase tracking-wide text-fg-3">Accessibility and others</h3>
            <ul>
              {[...extra].sort((a, b) => a[0].localeCompare(b[0])).map(([id, label]) => <RuleToggle key={id} id={id} label={label} muted={muted.has(id)} onChange={(on) => onRuleEnabled(id, on)} />)}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}

function defaultOf(key: ThresholdKey): number {
  return DEFAULT_RULE_CONFIG[key];
}
