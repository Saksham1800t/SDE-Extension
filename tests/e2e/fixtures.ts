/* eslint-disable no-empty-pattern -- Playwright fixtures require a destructuring first argument */
import { chromium, test as base, type BrowserContext, type Worker } from '@playwright/test';
import { cpSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { existsSync } from 'node:fs';
import { dashboardPage, phasedPage, stressPage, virtualListPage } from '../fixtures/generate';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

interface Fx {
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
  siteOrigin: string;
  /** More host patterns pre-granted in the test build (the permission prompt cannot be clicked by automation). Set per file with test.use. */
  extraHosts: string[];
  /** Permissions granted in advance in the test build (the debugger permission prompt cannot be clicked by automation either). */
  extraPermissions: string[];
}

/**
 * Loads dist/ as an unpacked extension (RULES.md: launchPersistentContext + --load-extension).
 * Chrome's host-permission prompt cannot be clicked by automation, so the copy under test has the
 * fixture origin pre-granted; the prompt itself is covered by the manual checklist.
 */
export const test = base.extend<Fx>({
  extraHosts: [[], { option: true }],
  extraPermissions: [[], { option: true }],
  siteOrigin: async ({}, use) => {
    const server: Server = createServer((req, res) => {
      // Serves tests/fixtures/*.html; "/" is a minimal page.
      const name = (req.url ?? '/').split('?')[0]?.replace(/^\//, '') ?? '';
      const file = resolve('tests/fixtures', name);
      res.setHeader('content-type', 'text/html');
      // Generated stress pages: /gen/stress-10000.html, /gen/virtual-list.html, /gen/dashboard.html
      const gen = /^gen\/(stress-(\d{2,6})|virtual-list|dashboard|phased)\.html$/.exec(name);
      if (gen) {
        if (gen[2]) return void res.end(stressPage(Number(gen[2])));
        return void res.end(gen[1] === 'virtual-list' ? virtualListPage() : gen[1] === 'phased' ? phasedPage() : dashboardPage());
      }
      // Eval corpus pages: /corpus/<id>.html (tests/eval/corpus/<id>.html)
      const corpus = /^corpus\/([\w-]+)\.html$/.exec(name);
      if (corpus) {
        const f = resolve('tests/eval/corpus', `${corpus[1]}.html`);
        if (existsSync(f)) return void res.end(readFileSync(f));
      }
      // csp-*.html pages forbid inline styles: the overlay must still render there.
      if (name.startsWith('csp-')) res.setHeader('content-security-policy', "default-src 'self'; style-src 'none'");
      if (name && /^[\w.-]+\.html$/.test(name) && existsSync(file)) res.end(readFileSync(file));
      else res.end('<!doctype html><title>fixture</title><main><button>Hello</button></main>');
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    await use(`http://127.0.0.1:${port}`);
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
  },
  context: async ({ extraHosts, extraPermissions, channel }, use) => {
    const base = mkdtempSync(join(process.env.UILINT_TMP ?? tmpdir(), 'uilint-e2e-'));
    const ext = join(base, 'ext');
    cpSync(resolve('dist'), ext, { recursive: true });
    const manifestPath = join(ext, 'manifest.json');
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    manifest.host_permissions = ['http://127.0.0.1/*', ...extraHosts];
    if (extraPermissions.length) manifest.permissions = [...((manifest.permissions as string[] | undefined) ?? []), ...extraPermissions];
    writeFileSync(manifestPath, JSON.stringify(manifest));
    const context = await chromium.launchPersistentContext(join(base, 'profile'), {
      headless: false,
      channel, // set by the e2e-edge project; the Chromium build otherwise
      args: ['--headless=new', `--disable-extensions-except=${ext}`, `--load-extension=${ext}`],
    });
    await use(context);
    await context.close();
    rmSync(base, { recursive: true, force: true });
  },
  serviceWorker: async ({ context }, use) => {
    const sw = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
    await use(sw);
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
});

export const expect = test.expect;
