import { useState } from 'react';
import { originToPattern } from '../../../background/origin-pattern';
import type { AuditReport } from '../../../types/audit';
import { btnSecondary, InfoIcon } from './ui';

interface Props {
  frames: AuditReport['coverage']['framesSkipped'];
  /** Asks the browser for access to the frame's site (it shows its own prompt) and, if given, includes it in the next scan. Resolves false when access was not given. */
  onInclude: (origin: string) => Promise<boolean>;
}

/** Frames from other sites are not scanned until the person allows each site, one at a time. */
export function SkippedFrames({ frames, onInclude }: Props) {
  const [busy, setBusy] = useState<string | null>(null);
  const [declined, setDeclined] = useState<string | null>(null);
  if (frames.length === 0) return null;

  const include = async (origin: string) => {
    setBusy(origin);
    setDeclined(null);
    try {
      if (!(await onInclude(origin))) setDeclined(origin);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-2 rounded-lg border border-line bg-surface p-3" data-testid="skipped-frames">
      <p className="flex items-start gap-1.5 text-sm text-fg-2">
        <InfoIcon size={14} className="mt-0.5 shrink-0" />
        <span>
          {frames.length === 1 ? 'A frame from another site was' : `${frames.length} frames from other sites were`} <strong>not scanned</strong>. Each site needs its own access, which the browser asks you to confirm.
        </span>
      </p>
      <ul className="flex flex-col gap-1.5">
        {frames.map((f) => {
          const pattern = originToPattern(f.origin);
          return (
            <li key={f.origin} className="flex flex-wrap items-center justify-between gap-2">
              <code className="truncate font-mono text-xs" title={f.origin}>{pattern ?? f.origin}</code>
              {pattern && (
                <button type="button" className={btnSecondary} disabled={busy !== null} onClick={() => void include(f.origin)} data-testid="include-frame" data-origin={f.origin}>
                  {busy === f.origin ? 'Waiting…' : 'Allow and scan'}
                </button>
              )}
              {declined === f.origin && <span role="alert" className="w-full text-xs text-err">Access was not given, so this frame is still not scanned.</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
