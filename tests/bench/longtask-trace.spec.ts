// Traces a 4x-throttled 10k scan and lists the longest main-thread tasks of the inspected page with what ran inside them.
import { readFileSync } from 'node:fs';
import { test } from '../e2e/fixtures';
import { openPanel, timedScan } from '../e2e/helpers';

interface TraceEvent { name: string; ph: string; ts: number; dur?: number; pid: number; tid: number; args?: Record<string, unknown>; cat?: string }

test('trace: longest tasks during a throttled 10k scan', async ({ context, extensionId, serviceWorker, siteOrigin }) => {
  test.setTimeout(240_000);
  const site = await context.newPage();
  await site.setViewportSize({ width: 1280, height: 800 });
  await site.goto(`${siteOrigin}/gen/stress-10000.html`);
  const tabId = await serviceWorker.evaluate(async (u) => (await chrome.tabs.query({ url: u }))[0]?.id ?? -1, site.url());
  const panel = await openPanel(context, extensionId, tabId, siteOrigin);
  await panel.getByRole('button', { name: /enable scanning/i }).click();
  await panel.getByRole('button', { name: /scan page/i }).waitFor();
  await site.bringToFront();
  await timedScan(panel, tabId);

  const cdp = await context.newCDPSession(site);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const events: TraceEvent[] = [];
  cdp.on('Tracing.dataCollected', (d) => void events.push(...(d.value as unknown as TraceEvent[])));
  const done = new Promise<void>((res) => cdp.on('Tracing.tracingComplete', () => res()));
  await cdp.send('Tracing.start', { categories: 'toplevel,devtools.timeline,v8,disabled-by-default-v8.gc,blink', transferMode: 'ReportEvents' });
  const r = await timedScan(panel, tabId);
  await site.waitForTimeout(300);
  await cdp.send('Tracing.end');
  await done;
  console.log(`TRACE collectMs=${Math.round(r.collectMs)} events=${events.length}`);

  const top = new Map<string, number>(); for (const e of events) if (e.ph === 'X' && (e.dur ?? 0) > 20000) top.set(e.name, Math.max(top.get(e.name) ?? 0, e.dur ?? 0)); console.log('TRACE max dur by name (>20ms): ' + [...top.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n, d]) => n + '=' + Math.round(d / 1000)).join(', '));
  const tasks = events.filter((e) => e.name === 'RunTask' && e.ph === 'X' && (e.dur ?? 0) > 30_000).sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0)).slice(0, 6);
  for (const t of tasks) {
    console.log(`TRACE task ${Math.round((t.dur ?? 0) / 1000)} ms  pid=${t.pid} tid=${t.tid}`);
    const inside = events.filter((e) => e.ph === 'X' && e.pid === t.pid && e.tid === t.tid && e.ts >= t.ts && e.ts + (e.dur ?? 0) <= t.ts + (t.dur ?? 0) && e.name !== 'RunTask' && (e.dur ?? 0) > 3000);
    const agg = new Map<string, number>();
    for (const e of inside) agg.set(e.name, (agg.get(e.name) ?? 0) + (e.dur ?? 0));
    for (const [n, d] of [...agg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)) console.log(`TRACE     ${String(Math.round(d / 1000)).padStart(5)} ms  ${n}`);
  }
  if (tasks.length === 0) {
    const all = events.filter((e) => e.name === 'RunTask' && e.ph === 'X').sort((a, b) => (b.dur ?? 0) - (a.dur ?? 0)).slice(0, 5);
    console.log('TRACE no task over 30 ms; longest: ' + all.map((t) => `${Math.round((t.dur ?? 0) / 1000)}ms(pid ${t.pid})`).join(', '));
  }
  void readFileSync;
});
