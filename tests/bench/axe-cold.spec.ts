// Cold first accessibility run after a viewport scan, on fresh pages, 4x throttle: native viewport ms, axe viewport ms, and their sum.
import { test } from '../e2e/fixtures';
import { openPanel, runAxe, scanPhased } from '../e2e/helpers';

for (let i = 0; i < 4; i++) test(`cold viewport scan + axe on 10000 nodes (${i})`, async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(300_000);
  {
    const site = await context.newPage();
    await site.setViewportSize({ width: 1280, height: 800 });
    await site.goto(`${siteOrigin}/gen/stress-10000.html?i=${i}`);
    const tabId = await serviceWorker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id ?? -1, site.url());
    const panel = await openPanel(context, extensionId, tabId, siteOrigin);
    await panel.getByRole('button', { name: /enable scanning/i }).click();
    await panel.getByRole('button', { name: /scan page/i }).waitFor();
    await site.bringToFront();
    const cdp = await context.newCDPSession(site);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const t0 = Date.now();
    const n = await scanPhased(panel, tabId, false, true);
    const a = await runAxe(panel, tabId, 120_000, true);
    console.log(`COLD run${i} nativeMs=${Math.round(n.msViewport)} axeWallMs=${Math.round(a.wallMs)} sum=${Math.round(n.msViewport + a.wallMs)} total=${Date.now() - t0}`);
  }
});
