import { test, expect } from './fixtures';
import type { BrowserContext, Worker } from '@playwright/test';
import { openPanel, openSite, scan } from './helpers';

const SECRETS = ['sk-ant-api03', 'jane.doe@example.com', 'hunter2', 'csrf-token-value', '4111 1111', '415-555-0132', '3f2504e0'];

interface Env {
  context: BrowserContext;
  extensionId: string;
  serviceWorker: Worker;
  siteOrigin: string;
}

async function scanFixture({ context, extensionId, serviceWorker, siteOrigin }: Env, userSelectors?: string[]) {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/privacy.html`);
  if (userSelectors) await serviceWorker.evaluate((sel) => chrome.storage.local.set({ 'uilint.exclusions': { selectors: sel, builtInSignatures: true } }), userSelectors);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await expect(panel.getByText(/access granted/i)).toBeVisible();
  return (await scan(panel, tabId))[0]!;
}

test('no planted secret survives into the scan output', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const frame = await scanFixture({ context, extensionId, serviceWorker, siteOrigin });
  const json = JSON.stringify(frame);
  for (const s of SECRETS) expect(json, `leaked ${s}`).not.toContain(s);

  const named = frame.elements.filter((e) => e.accessibleName);
  const byTag = (t: string, pred: (n: string) => boolean = () => true) => named.find((e) => e.tagName === t && pred(e.accessibleName!));
  expect(byTag('button', (n) => n.startsWith('Copy key'))!.accessibleName).toContain('[redacted:api-key]');
  expect(byTag('a')!.accessibleName).toContain('[redacted:email]');
  // The long label is cut to the 40-character cap
  expect(named.find((e) => e.accessibleName!.startsWith('Save all your very'))!.accessibleName!.length).toBeLessThanOrEqual(40);

  // Sensitive fields have no name at all
  const inputs = frame.elements.filter((e) => e.tagName === 'input');
  expect(inputs).toHaveLength(3);
  expect(inputs.every((e) => e.accessibleName === undefined)).toBe(true);
  // [data-sensitive] subtree: element is scanned, but its name is not collected
  const sensitiveBtn = frame.elements.find((e) => e.selector.includes('section') && e.tagName === 'button')!;
  expect(sensitiveBtn.accessibleName).toBeUndefined();

  // The uuid id is unstable, so the selector builder never uses it (redactSelector is the second line of defence)
  expect(frame.elements.find((e) => e.tagName === 'button' && e.accessibleName?.startsWith('Copy key'))!.selector).toBe('html > body > main > button:nth-of-type(1)');
});

test('exclusions skip attribute, built-in and user-selector subtrees', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const frame = await scanFixture({ context, extensionId, serviceWorker, siteOrigin }, ['.promo', '!!not a selector']);
  const names = frame.elements.map((e) => e.accessibleName);
  expect(names).not.toContain('ignored by attribute');
  expect(names).not.toContain('Accept cookies');
  expect(names).not.toContain('ignored by user selector');
  expect(names).toContain('kept');
  expect(frame.elements.some((e) => e.selector.includes('onetrust'))).toBe(false);
  expect(frame.meta?.excludedSubtrees).toBe(3);
});

test('exclusions apply with defaults when nothing is stored', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const frame = await scanFixture({ context, extensionId, serviceWorker, siteOrigin });
  const names = frame.elements.map((e) => e.accessibleName);
  expect(names).not.toContain('ignored by attribute');
  expect(names).not.toContain('Accept cookies');
  expect(names).toContain('ignored by user selector'); // no user selector configured
  expect(frame.meta?.excludedSubtrees).toBe(2);
});
