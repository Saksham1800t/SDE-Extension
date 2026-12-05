import { originToPattern } from '../../../background/origin-pattern';

export interface GateState {
  origin: string | null;
  granted: boolean;
  registered: boolean;
  error?: string;
}

interface Props {
  state: GateState;
  onRegister: (origin: string) => void;
}

/** Per-origin grant (PLAN §7.2). permissions.request must run inside the click handler (user gesture). */
export function PermissionGate({ state, onRegister }: Props) {
  const { origin, granted, registered, error } = state;
  const pattern = origin ? originToPattern(origin) : null;

  if (!origin || !pattern) {
    return <p className="text-neutral-600">This page can’t be audited (only http and https pages are supported).</p>;
  }
  if (granted && registered) {
    return <p className="text-green-700">Access granted for {pattern}</p>;
  }

  const grant = async () => {
    const ok = await chrome.permissions.request({ origins: [pattern] });
    if (ok) onRegister(origin);
  };

  return (
    <div className="space-y-2">
      <p>
        SDE-Deslop needs access to <code>{pattern}</code> to scan this page. Access is limited to this site and can be revoked any time.
      </p>
      <button type="button" onClick={grant} className="rounded bg-blue-600 px-3 py-1.5 text-white hover:bg-blue-700">
        {granted ? 'Enable scanning on this site' : 'Grant access to this site'}
      </button>
      {error && <p className="text-red-700">{error}</p>}
    </div>
  );
}
