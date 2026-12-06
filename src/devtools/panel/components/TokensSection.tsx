import { useState } from 'react';
import { exportTokens, parseTokens, tokenCount, tokensFromDiscovered, toCss, TOKEN_FORMATS, type TokenFormat } from '../../../analyzers/token-formats';
import type { DiscoveredPatterns, TokenSet } from '../../../types/tokens';
import { btnPrimary, btnSecondary, SectionTitle } from './ui';

interface Props {
  tokens: TokenSet | null;
  /** What the last scan found on the page; the source for "Start from this page". */
  discovered: DiscoveredPatterns | null;
  onTokens: (tokens: TokenSet | null) => void;
}

type Note = { tone: 'ok' | 'err'; text: string; details?: string[] } | null;

const MAX_FILE_BYTES = 500_000;

function summary(t: TokenSet): string {
  const parts = [
    [Object.keys(t.colors).length, 'color'],
    [Object.keys(t.spacing).length, 'spacing'],
    [Object.keys(t.radii).length, 'radius', 'radii'],
    [Object.keys(t.fontSizes).length, 'font size'],
  ] as const;
  return parts.filter(([n]) => n > 0).map(([n, one, many]) => `${n} ${n === 1 ? one : (many ?? `${one}s`)}`).join(', ');
}

function download(text: string, fileName: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Design tokens: paste or load some, or start from what this page uses, then the page is compared with them. They are kept in
 * this browser only. Export is a file download (nothing goes to the clipboard or off the machine).
 */
export function TokensSection({ tokens, discovered, onTokens }: Props) {
  const [text, setText] = useState('');
  const [note, setNote] = useState<Note>(null);
  const [format, setFormat] = useState<TokenFormat>('css');

  const doImport = () => {
    const r = parseTokens(text);
    if (!r.ok) {
      setNote({ tone: 'err', text: r.error });
      return;
    }
    onTokens(r.tokens);
    setText('');
    setNote({ tone: 'ok', text: `Saved ${tokenCount(r.tokens)} tokens from ${TOKEN_FORMATS.find((f) => f.id === r.format)?.label ?? r.format}: ${summary(r.tokens)}.`, ...(r.warnings.length ? { details: r.warnings } : {}) });
  };

  const startFromPage = () => {
    if (!discovered) return;
    setText(toCss(tokensFromDiscovered(discovered)));
    setNote({ tone: 'ok', text: 'This is what the page uses. Edit it to what you want the page to follow, then save.' });
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setNote({ tone: 'err', text: 'That file is too large to read as tokens.' });
      return;
    }
    setText(await file.text());
    setNote(null);
  };

  const out = tokens ? exportTokens(tokens, format) : null;

  return (
    <div className="space-y-3" data-testid="tokens-section">
      <SectionTitle>Design tokens</SectionTitle>
      <p className="text-xs text-fg-3">
        Add your colors, spacing, radii and font sizes and the page is checked against them. Paste CSS variables, a Tailwind theme or W3C design tokens. They stay in this browser and nothing is sent anywhere.
      </p>

      {tokens && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-panel px-3 py-2.5" data-testid="tokens-current">
          <span className="text-sm"><strong>{tokenCount(tokens)} tokens in use:</strong> <span className="text-fg-2">{summary(tokens)}</span></span>
          <button type="button" className={btnSecondary} onClick={() => { onTokens(null); setNote(null); }} data-testid="tokens-remove">Remove tokens</button>
        </div>
      )}

      <label htmlFor="tokens-input" className="sr-only">Design tokens to import</label>
      <textarea
        id="tokens-input"
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck={false}
        rows={7}
        placeholder={':root {\n  --color-primary: #2563eb;\n  --space-4: 16px;\n  --radius-md: 6px;\n  --font-size-sm: 14px;\n}'}
        className="w-full resize-y rounded-md border border-line-strong bg-surface p-2 font-mono text-xs"
        data-testid="tokens-input"
      />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={btnPrimary} onClick={doImport} disabled={text.trim() === ''} data-testid="tokens-import">{tokens ? 'Replace tokens' : 'Save tokens'}</button>
        <button type="button" className={btnSecondary} onClick={startFromPage} disabled={!discovered} title={discovered ? undefined : 'Scan the page first'} data-testid="tokens-from-page">Start from this page</button>
        <label className={`${btnSecondary} cursor-pointer`}>
          Load a file…
          <input type="file" accept=".css,.json,.js,.cjs,.mjs,.ts,text/css,application/json,text/javascript" className="sr-only" data-testid="tokens-file" onChange={(e) => { void loadFile(e.target.files?.[0]); e.target.value = ''; }} />
        </label>
      </div>
      {note && (
        <div role={note.tone === 'err' ? 'alert' : 'status'} className={`rounded-md border px-3 py-2 text-xs ${note.tone === 'err' ? 'border-err-line text-err' : 'border-ok-line text-ok'}`} data-testid="tokens-note">
          <p>{note.text}</p>
          {note.details && (
            <details className="mt-1 text-fg-2">
              <summary className="cursor-pointer">{note.details.length} skipped</summary>
              <ul className="mt-1 list-disc pl-4">{note.details.map((d) => <li key={d}>{d}</li>)}</ul>
            </details>
          )}
        </div>
      )}

      {out && (
        <div className="space-y-2 rounded-lg border border-line bg-panel p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="tokens-format" className="text-sm font-medium">Export</label>
            <div className="flex items-center gap-2">
              <select id="tokens-format" value={format} onChange={(e) => setFormat(e.target.value as TokenFormat)} className="h-8 rounded-md border border-line-strong bg-surface px-2 text-sm" data-testid="tokens-format">
                {TOKEN_FORMATS.map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
              </select>
              <button type="button" className={btnSecondary} onClick={() => download(out.text, out.fileName, out.mime)} data-testid="tokens-download">Download {out.fileName}</button>
            </div>
          </div>
          <textarea readOnly aria-label="Exported tokens" value={out.text} rows={6} className="w-full resize-y rounded-md border border-line bg-surface p-2 font-mono text-xs" data-testid="tokens-export" />
        </div>
      )}
    </div>
  );
}
