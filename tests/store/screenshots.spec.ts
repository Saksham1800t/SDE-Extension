// Captures the Chrome Web Store / Edge Add-ons screenshots (1280x800) from the real built extension, using the synthetic eval pages.
// Run with `npm run store:assets`. Output: docs/store/screenshots/. Nothing here is a mock-up: each image is the panel after a real scan.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { test, expect } from '../e2e/fixtures';
import { openPanel, openSite, openTab, scanAndWait } from '../e2e/helpers';

const OUT = resolve('docs/store/screenshots');
const SIZE = { width: 1280, height: 800 };

test('store screenshots', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  mkdirSync(OUT, { recursive: true });
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/corpus/saas-landing.html`, SIZE);
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.setViewportSize(SIZE);
  await scanAndWait(panel);

  await panel.screenshot({ path: `${OUT}/1-health-report.png` });

  await openTab(panel, /^issues/i);
  await panel.screenshot({ path: `${OUT}/2-issues.png` });

  // Highlight the first issue on the page, then capture the page with the overlay.
  await panel.getByTestId('issue').first().getByRole('button', { name: /show on page/i }).click();
  await site.bringToFront();
  await site.screenshot({ path: `${OUT}/3-page-highlight.png` });
  await panel.bringToFront();

  await panel.getByRole('button', { name: /copy prompt…/i }).first().click();
  await expect(panel.getByTestId('review-modal')).toBeVisible();
  await panel.screenshot({ path: `${OUT}/4-review-before-copy.png` });
});
