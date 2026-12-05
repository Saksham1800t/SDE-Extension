// Keeps the store-facing documents honest: docs/PERMISSIONS.md must list exactly what the manifest declares, the icons must
// exist with the right dimensions, and the "no network requests" claim in docs/PRIVACY.md is checked against the source.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(__dirname, '../..');
const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as {
  permissions?: string[];
  optional_permissions?: string[];
  host_permissions?: string[];
  optional_host_permissions?: string[];
  content_scripts?: unknown[];
  icons?: Record<string, string>;
  description: string;
  name: string;
};
const permissionsDoc = readFileSync(join(root, 'docs/PERMISSIONS.md'), 'utf8');
const privacyDoc = readFileSync(join(root, 'docs/PRIVACY.md'), 'utf8');

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? sourceFiles(p) : /\.(ts|tsx)$/.test(name) ? [p] : [];
  });
}

describe('docs/PERMISSIONS.md vs manifest.json', () => {
  const declared = [...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? []), ...(manifest.optional_host_permissions ?? [])];

  it('declares something (guards the test itself)', () => expect(declared.length).toBeGreaterThan(0));

  for (const entry of declared) {
    it(`lists \`${entry}\``, () => expect(permissionsDoc).toContain(`\`${entry}\``));
  }

  it('has no install-time host access', () => {
    expect(manifest.host_permissions ?? []).toEqual([]);
    expect(manifest.content_scripts ?? []).toEqual([]);
  });

  it('keeps least privilege: no broad or sensitive permissions are declared', () => {
    const banned = ['tabs', 'activeTab', 'webRequest', 'cookies', 'history', 'downloads', 'clipboardRead', 'clipboardWrite', 'management', 'nativeMessaging', 'identity'];
    for (const p of [...(manifest.permissions ?? []), ...(manifest.optional_permissions ?? [])]) expect(banned).not.toContain(p);
    expect(manifest.permissions).not.toContain('debugger'); // debugger stays optional (RULES.md rule 6)
  });
});

describe('store listing basics', () => {
  it('stays inside store limits', () => {
    expect(manifest.name.length).toBeLessThanOrEqual(75);
    expect(manifest.description.length).toBeLessThanOrEqual(132);
  });

  it('declares icons that exist and are PNGs of the right size', () => {
    expect(Object.keys(manifest.icons ?? {}).sort()).toEqual(['128', '16', '32', '48']);
    for (const [size, path] of Object.entries(manifest.icons ?? {})) {
      const file = join(root, 'public', path);
      expect(existsSync(file), file).toBe(true);
      const png = readFileSync(file);
      expect(png.subarray(1, 4).toString('ascii')).toBe('PNG');
      expect(png.readUInt32BE(16)).toBe(Number(size)); // IHDR width
      expect(png.readUInt32BE(20)).toBe(Number(size)); // IHDR height
    }
  });
});

describe('docs/PRIVACY.md claims, checked against the source', () => {
  const files = sourceFiles(join(root, 'src'));
  const text = (f: string) => readFileSync(f, 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

  it('finds the source tree (guards the test itself)', () => expect(files.length).toBeGreaterThan(30));

  // The one allowed eval is DevTools' own API called with a fixed literal (documented in both docs): it reads the inspected tab's origin.
  const ALLOWED_EVAL = /chrome\.devtools\.inspectedWindow\.eval\(\s*'location\.origin'/g;

  it('makes no network request of its own and runs no dynamic code', () => {
    const net = /\bfetch\s*\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|importScripts\s*\(|\beval\s*\(|new Function\s*\(/;
    expect(files.filter((f) => net.test(text(f).replace(ALLOWED_EVAL, ''))).map((f) => f.replace(root, ''))).toEqual([]);
  });

  it('has exactly one inspectedWindow.eval and it is the documented origin read', () => {
    const uses = files.flatMap((f) => text(f).match(/inspectedWindow\.eval\(/g) ?? []);
    const allowed = files.flatMap((f) => text(f).match(ALLOWED_EVAL) ?? []);
    expect(uses.length).toBe(1);
    expect(allowed.length).toBe(1);
    expect(privacyDoc).toContain('location.origin');
    expect(permissionsDoc).toContain('location.origin');
  });

  it('never writes to chrome.storage.sync or the page storages', () => {
    expect(files.filter((f) => /storage\.sync|localStorage|sessionStorage|indexedDB/.test(text(f)))).toEqual([]);
  });

  it('only reads chrome.storage.local (v0.1); update this test and PRIVACY.md when that changes', () => {
    expect(files.filter((f) => /storage\.local\.(set|remove|clear)/.test(text(f)))).toEqual([]);
  });

  it('has no remote script or style references in the extension pages', () => {
    const pages = files.length ? ['src/devtools/devtools.html', 'src/devtools/panel/panel.html'] : [];
    for (const page of pages) expect(readFileSync(join(root, page), 'utf8')).not.toMatch(/(?:src|href)=["']https?:\/\//);
  });

  it('states the review gate and the redaction caveat', () => {
    expect(privacyDoc).toMatch(/not a guarantee/i);
    expect(privacyDoc).toMatch(/no server, no account, no analytics and no telemetry/i);
  });
});
