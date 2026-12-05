// The mandatory review screen (RULES.md rule 4, PLAN §11.2). It shows the exact bytes that will leave the
// panel, lets the person edit them, and is the ONLY code allowed to mint a ReviewedPayload.
import { useEffect, useRef, useState } from 'react';
import { findSecrets, redactText } from '../../../content/redactor';
import { copyReviewedPayload } from '../utils/outbound';
import { estimateTokens, type DraftPayload } from '../utils/prompt-builder';
import { mintReviewedPayload } from '../utils/reviewed-payload';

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" data-testid="review-backdrop">
      <div role="dialog" aria-modal="true" aria-labelledby="review-title" className="flex max-h-full w-full max-w-3xl flex-col gap-3 rounded-lg bg-white p-4 shadow-xl" data-testid="review-modal">
        <div>
          <h2 id="review-title" className="text-base font-semibold">Review before copying</h2>
          <p className="text-xs text-neutral-700">
            This is exactly what will be copied to your clipboard. Edit anything you do not want to share. Redaction is best-effort, so please read it.
          </p>
        </div>

        {draft.redactions.length > 0 && (
          <p className="rounded bg-neutral-100 p-2 text-xs text-neutral-800" data-testid="redaction-note">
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
          className="min-h-64 flex-1 resize-y rounded border border-neutral-300 p-2 font-mono text-xs"
        />

        <p className="text-xs text-neutral-600" data-testid="review-meta">
          {draft.itemCount} item{draft.itemCount === 1 ? '' : 's'} · about {estimateTokens(text).toLocaleString()} tokens · {text.length.toLocaleString()} characters{edited ? ' · edited' : ''}
        </p>

        {secrets.length > 0 && (
          <div role="alert" className="space-y-2 rounded border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900" data-testid="secret-warning">
            <p>
              <strong>This text still looks like it contains:</strong> {secrets.map((s) => `${s.count} ${s.kind}`).join(', ')}.
            </p>
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" onClick={() => setText(redactText(text))} className="rounded border border-amber-400 bg-white px-2 py-0.5 hover:bg-amber-100" data-testid="redact-now">
                Mask them
              </button>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={sendAnyway} onChange={(e) => setSendAnyway(e.target.checked)} data-testid="send-anyway" />
                I have checked: copy it as it is
              </label>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={copy}
            disabled={blocked || text.trim() === ''}
            className="rounded bg-neutral-900 px-3 py-1.5 text-white hover:bg-neutral-700 disabled:opacity-40"
            data-testid="review-copy"
          >
            Copy to clipboard
          </button>
          {edited && (
            <button type="button" onClick={() => setText(draft.text)} className="rounded border border-neutral-300 px-3 py-1.5 hover:bg-neutral-100">
              Reset to draft
            </button>
          )}
          <button type="button" onClick={onClose} className="ml-auto rounded border border-neutral-300 px-3 py-1.5 hover:bg-neutral-100" data-testid="review-close">
            {status.kind === 'copied' ? 'Done' : 'Cancel'}
          </button>
        </div>

        {status.kind === 'copied' && <p role="status" className="text-xs text-green-700" data-testid="copy-status">Copied to the clipboard.</p>}
        {status.kind === 'error' && <p role="alert" className="text-xs text-red-700" data-testid="copy-status">{status.message}</p>}
      </div>
    </div>
  );
}
