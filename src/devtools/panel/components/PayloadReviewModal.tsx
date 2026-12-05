// The mandatory review screen (RULES.md rule 4, PLAN §11.2). It shows the exact bytes that will leave the
// panel, lets the person edit them, and is the ONLY code allowed to mint a ReviewedPayload.
import { useEffect, useRef, useState } from 'react';
import { findSecrets, redactText } from '../../../content/redactor';
import { copyReviewedPayload } from '../utils/outbound';
import { estimateTokens, type DraftPayload } from '../utils/prompt-builder';
import { mintReviewedPayload } from '../utils/reviewed-payload';
import { btnPrimary, btnSecondary, LockIcon } from './ui';

interface Props {
  draft: DraftPayload;
  onClose: () => void;
}

type Status = { kind: 'idle' } | { kind: 'copied' } | { kind: 'error'; message: string };

export function PayloadReviewModal({ draft, onClose }: Props) {
  const [text, setText] = useState(draft.text);
  const [sendAnyway, setSendAnyway] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });
  const areaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => areaRef.current?.focus(), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  // Redaction is best-effort, so whatever is in the box right now is scanned again, including the person's edits.
  const secrets = findSecrets(text);
  const blocked = secrets.length > 0 && !sendAnyway;
  const edited = text !== draft.text;

  const copy = async () => {
    try {
      // The text is taken from the box at click time: the reviewed bytes are the copied bytes.
      await copyReviewedPayload(mintReviewedPayload(text, 'clipboard'));
      setStatus({ kind: 'copied' });
    } catch (e) {
      setStatus({ kind: 'error', message: e instanceof Error ? e.message : String(e) });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end bg-[rgb(11_10_9/0.62)] p-3 backdrop-blur-sm" data-testid="review-backdrop">
      <div role="dialog" aria-modal="true" aria-labelledby="review-title" className="anim-enter thin-scroll mx-auto flex max-h-full w-full max-w-3xl flex-col gap-3 overflow-y-auto rounded-xl border border-accent-line bg-panel p-4 shadow-[0_-12px_32px_rgb(11_10_9/0.38)]" data-testid="review-modal">
        <div className="space-y-1">
          <h2 id="review-title" className="flex items-center gap-2 text-md font-bold"><LockIcon size={15} />Review before copying</h2>
          <p className="text-sm text-fg-2">
            This is exactly what will be copied to your clipboard. Edit anything you do not want to share. Redaction is best-effort, so please read it.
          </p>
        </div>

        {draft.redactions.length > 0 && (
          <p className="rounded-lg border border-line bg-surface p-2 text-xs text-fg-2" data-testid="redaction-note">
            Already masked while building this prompt: {draft.redactions.map((r) => `${r.count} ${r.kind}`).join(', ')}.
          </p>
        )}

        <textarea
          ref={areaRef}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setStatus({ kind: 'idle' });
          }}
          spellCheck={false}
          aria-label="Prompt to copy"
          data-testid="review-text"
          className="thin-scroll min-h-40 flex-1 resize-y rounded-lg border border-line-strong bg-surface p-3 font-mono text-xs leading-normal text-fg"
        />

        <p className="text-xs text-fg-3" data-testid="review-meta">
          {draft.itemCount} item{draft.itemCount === 1 ? '' : 's'} · about {estimateTokens(text).toLocaleString()} tokens · {text.length.toLocaleString()} characters{edited ? ' · edited' : ''}
        </p>

        {secrets.length > 0 && (
          <div role="alert" className="space-y-2 rounded-lg border border-warn-line bg-warn-bg p-2.5 text-xs text-warn" data-testid="secret-warning">
            <p>
              <strong>This text still looks like it contains:</strong> {secrets.map((s) => `${s.count} ${s.kind}`).join(', ')}.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => setText(redactText(text))} className="rounded border border-warn-line bg-panel px-2 py-0.5 text-fg hover:bg-surface-hover" data-testid="redact-now">
                Mask them
              </button>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={sendAnyway} onChange={(e) => setSendAnyway(e.target.checked)} data-testid="send-anyway" />
                I have checked: copy it as it is
              </label>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={copy}
            disabled={blocked || text.trim() === ''}
            className={btnPrimary}
            data-testid="review-copy"
          >
            Copy to clipboard
          </button>
          {edited && (
            <button type="button" onClick={() => setText(draft.text)} className={btnSecondary}>
              Reset to draft
            </button>
          )}
          <button type="button" onClick={onClose} className={`ml-auto ${btnSecondary}`} data-testid="review-close">
            {status.kind === 'copied' ? 'Done' : 'Cancel'}
          </button>
        </div>

        {status.kind === 'copied' && <p role="status" className="text-xs text-ok" data-testid="copy-status">Copied to the clipboard.</p>}
        {status.kind === 'error' && <p role="alert" className="text-xs text-err" data-testid="copy-status">{status.message}</p>}
      </div>
    </div>
  );
}
