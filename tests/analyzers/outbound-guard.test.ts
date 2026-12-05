// RULES.md rule 4: every outbound payload goes through review. These tests are the proof that there is
// no other path: one set exercises the runtime gate, the other scans every source file.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { copyReviewedPayload } from '../../src/devtools/panel/utils/outbound';
import { assertReviewed, mintReviewedPayload, type ReviewedPayload } from '../../src/devtools/panel/utils/reviewed-payload';

// ---------- runtime gate ----------

describe('the runtime gate', () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubClipboard = (writeText: (t: string) => Promise<void>) => vi.stubGlobal('navigator', { clipboard: { writeText } });

  it('copies exactly the reviewed text, once', async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    const payload = mintReviewedPayload('hello, reviewed', 'clipboard');
    await expect(copyReviewedPayload(payload)).resolves.toBe('clipboard-api');
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith('hello, reviewed');
  });

  it('refuses an object literal cast to the type, and never touches the clipboard', async () => {
    const writeText = vi.fn(async () => undefined);
    stubClipboard(writeText);
    const forged = { text: 'secret', destination: 'clipboard' } as unknown as ReviewedPayload;
    await expect(copyReviewedPayload(forged)).rejects.toThrow(/review screen/i);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('refuses a copy of a real payload, because identity is what counts', async () => {
    stubClipboard(vi.fn(async () => undefined));
    const real = mintReviewedPayload('x', 'clipboard');
    const clone = { ...real } as unknown as ReviewedPayload;
    await expect(copyReviewedPayload(clone)).rejects.toThrow(/review screen/i);
  });

  it.each([null, undefined, 'text', 42, {}, []])('assertReviewed rejects %j', (v) => {
    expect(() => assertReviewed(v)).toThrow();
  });

  it('minted payloads cannot be edited after review', () => {
    const payload = mintReviewedPayload('as reviewed', 'clipboard');
    expect(Object.isFrozen(payload)).toBe(true);
    expect(() => {
      (payload as { text: string }).text = 'changed afterwards';
    }).toThrow(TypeError);
    expect(payload.text).toBe('as reviewed');
  });

  it('falls back to the legacy copy command when the async API is refused', async () => {
    stubClipboard(async () => Promise.reject(new Error('NotAllowedError')));
    const appended: unknown[] = [];
    const area = { value: '', style: {} as Record<string, string>, setAttribute: vi.fn(), select: vi.fn(), remove: vi.fn() };
    vi.stubGlobal('document', {
      createElement: () => area,
      body: { appendChild: (n: unknown) => appended.push(n) },
      execCommand: vi.fn(() => true),
    });
    await expect(copyReviewedPayload(mintReviewedPayload('fallback text', 'clipboard'))).resolves.toBe('exec-command');
    expect(area.value).toBe('fallback text');
    expect(area.remove).toHaveBeenCalled(); // the helper node never lingers
  });

  it('reports a failure instead of pretending it copied', async () => {
    stubClipboard(async () => Promise.reject(new Error('NotAllowedError')));
    vi.stubGlobal('document', {
      createElement: () => ({ style: {}, setAttribute: vi.fn(), select: vi.fn(), remove: vi.fn() }),
      body: { appendChild: vi.fn() },
      execCommand: vi.fn(() => false),
    });
    await expect(copyReviewedPayload(mintReviewedPayload('x', 'clipboard'))).rejects.toThrow(/refused/i);
  });
});

// ---------- source scan ----------

const SRC = join(__dirname, '..', '..', 'src');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

/** Source without comments or string-free documentation, so a mention in a comment is not a use. */
function code(file: string): string {
  return readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const files = sourceFiles(SRC).map((f) => ({ rel: relative(SRC, f).split(sep).join('/'), src: code(f) }));
const filesMatching = (re: RegExp) => files.filter((f) => re.test(f.src)).map((f) => f.rel).sort();

describe('no other path exists (source scan)', () => {
  it('scans a meaningful number of files', () => {
    expect(files.length).toBeGreaterThan(40);
  });

  it('only PayloadReviewModal (and the module that defines it) mentions mintReviewedPayload', () => {
    expect(filesMatching(/\bmintReviewedPayload\b/)).toEqual(['devtools/panel/components/PayloadReviewModal.tsx', 'devtools/panel/utils/reviewed-payload.ts']);
  });

  it('nothing outside the defining module casts to ReviewedPayload', () => {
    expect(filesMatching(/\bas\s+(?:unknown\s+as\s+)?ReviewedPayload\b|<ReviewedPayload>\s*[({\w]/)).toEqual(['devtools/panel/utils/reviewed-payload.ts']);
  });

  it('only outbound.ts reaches the clipboard', () => {
    expect(filesMatching(/navigator\s*\.\s*clipboard|execCommand\s*\(|ClipboardItem/)).toEqual(['devtools/panel/utils/outbound.ts']);
  });

  it('only the modal calls the clipboard sender', () => {
    expect(filesMatching(/\bcopyReviewedPayload\s*\(/)).toEqual(['devtools/panel/components/PayloadReviewModal.tsx', 'devtools/panel/utils/outbound.ts']);
  });

  it('nothing in the extension talks to the network yet (AI providers arrive in v0.4, behind the same gate)', () => {
    expect(filesMatching(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|new\s+WebSocket|new\s+EventSource|importScripts\s*\(/)).toEqual([]);
  });

  it('no dynamic code execution in the extension itself', () => {
    expect(filesMatching(/(?<![.\w])eval\s*\(|new\s+Function\s*\(/)).toEqual([]);
  });

  it('the one DevTools eval is the hard-coded, read-only location.origin lookup and nothing else', () => {
    // chrome.devtools.inspectedWindow.eval runs a string in the INSPECTED page. It is used only to learn which
    // site is open before access is granted (the panel has no tabs permission). Any other use must be reviewed.
    const uses = files.flatMap((f) => [...f.src.matchAll(/\.eval\s*\(\s*([^,)]*)/g)].map((m) => `${f.rel}: ${m[1]!.trim()}`));
    expect(uses).toEqual(["devtools/panel/target.ts: 'location.origin'"]);
  });

  it('the prompt builder cannot send anything: it imports neither the sender nor the gate', () => {
    const builder = files.find((f) => f.rel === 'devtools/panel/utils/prompt-builder.ts')!;
    expect(builder.src).not.toMatch(/outbound|reviewed-payload/);
  });
});
