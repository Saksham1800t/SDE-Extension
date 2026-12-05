import { originToPattern } from '../../../background/origin-pattern';
import { btnPrimary, InfoIcon, LockIcon, ShieldIcon, StateCard } from './ui';

export interface GateState {
  origin: string | null;
  granted: boolean;
  registered: boolean;
  error?: string;
  /** Side panel: the tab's address is hidden until the toolbar icon is clicked on it. */
  needsActivation?: boolean;
}

interface Props {
  state: GateState;
  onRegister: (origin: string) => void;
}

/** The "Access granted for ..." pill shown in the header once the site is enabled. */
export function OriginPill({ origin }: { origin: string }) {
  const pattern = originToPattern(origin);
  if (!pattern) return null;
  return (
    <span className="inline-flex max-w-full items-center gap-1 overflow-hidden text-ellipsis whitespace-nowrap rounded-full border border-line bg-surface px-2 py-0.5 font-mono text-xs text-fg-2" title={`Access granted for ${pattern}`}>
      <LockIcon size={12} className="shrink-0" />
      <span className="truncate">Access granted for {pattern}</span>
    </span>
  );
}

/** Per-origin grant (PLAN §7.2). permissions.request must run inside the click handler (user gesture). */
export function PermissionGate({ state, onRegister }: Props) {
  const { origin, granted, registered, error, needsActivation } = state;
  const pattern = origin ? originToPattern(origin) : null;

  if (needsActivation) {
    return (
      <StateCard icon={<ShieldIcon size={20} />} title="Open SDE-Deslop on this tab">
        <p className="max-w-[340px] text-sm text-fg-2">
          Chrome only tells an extension which site a tab shows after you click its toolbar icon on that tab. Click the SDE-Deslop icon once here (if the panel closes, click it again).
        </p>
      </StateCard>
    );
  }
  if (!origin || !pattern) {
    return (
      <StateCard icon={<InfoIcon size={20} />} title="Unsupported page">
        <p className="max-w-[340px] text-sm text-fg-2">This page can’t be audited (only http and https pages are supported).</p>
      </StateCard>
    );
  }
  if (granted && registered) return null; // the header shows the pill

  const grant = async () => {
    const ok = await chrome.permissions.request({ origins: [pattern] });
    if (ok) onRegister(origin);
  };

  return (
    <StateCard icon={<ShieldIcon size={20} />} title={`Enable scanning for ${pattern}`}>
      <p className="max-w-[340px] text-sm text-fg-2">
        SDE-Deslop needs access to <code className="font-mono">{pattern}</code> to scan this page. Access is limited to this site and can be revoked any time.
      </p>
      <button type="button" onClick={grant} className={btnPrimary}>
        {granted ? 'Enable scanning on this site' : 'Grant access to this site'}
      </button>
      <span className="inline-flex items-center gap-1 text-xs text-fg-3">
        <InfoIcon size={12} />
        Runs locally. Nothing leaves your browser.
      </span>
      {error && <p role="alert" className="text-sm text-err">{error}</p>}
    </StateCard>
  );
}
