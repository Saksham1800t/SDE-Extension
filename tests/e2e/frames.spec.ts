import { test, expect } from './fixtures';
import { openPanel, openSite, scanViaUi } from './helpers';

// The test build has localhost granted in advance (the browser's prompt cannot be clicked by automation). The frame is added
// after the page's own site is enabled, so it has no content script yet: the situation after a site is allowed but not yet
// registered. The click then exercises the rest of the flow: ask, register the content script for that site, inject, scan again.
test.use({ extraHosts: ['http://localhost/*'] });

test('a frame from another site is listed as not scanned, and is scanned once the person allows it', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(90_000);
  const { site, tabId } = await openSite(context, serviceWorker, `${siteOrigin}/cross-frame.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();

  await site.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const frame = document.createElement('iframe');
        frame.title = 'other site';
        frame.width = '400';
        frame.height = '120';
        frame.onload = () => resolve();
        frame.src = `${location.origin.replace('127.0.0.1', 'localhost')}/frame.html`;
        document.body.append(frame);
      }),
  );
  await panel.getByRole('button', { name: /scan page/i }).click();
  await panel.getByTestId('scan-status').filter({ hasText: /scan complete/i }).waitFor({ timeout: 15_000 });
  await panel.locator('[data-testid=health-report][data-a11y=done]').waitFor({ timeout: 60_000 });

  const skipped = panel.getByTestId('skipped-frames');
  await expect(skipped).toContainText('not scanned');
  await expect(skipped).toContainText('http://localhost/*');
  await expect(panel.getByTestId('coverage')).toContainText(/1\s*frames/);

  await panel.getByTestId('include-frame').click();

  // It scans again by itself once the site is registered; the frame is then part of the result.
  await expect(panel.getByTestId('skipped-frames')).toHaveCount(0, { timeout: 25_000 });
  await panel.locator('[data-testid=health-report][data-a11y=done]').waitFor({ timeout: 60_000 });
  await expect(panel.getByTestId('coverage')).toContainText(/2\s*frames/);
});

test('a page without other-site frames lists nothing', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  const { tabId } = await openSite(context, serviceWorker, `${siteOrigin}/scan.html`, { width: 900, height: 700 });
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await scanViaUi(panel);
  await expect(panel.getByTestId('skipped-frames')).toHaveCount(0);
});
