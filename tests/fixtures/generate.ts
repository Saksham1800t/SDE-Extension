// Generated pages for the stress suite (PLAN §13.4): big DOMs, a virtualized list, a mutating dashboard.

const PAGE_START = (title: string) =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>
  body{margin:0;font:14px/20px system-ui,sans-serif;color:#111;background:#fff}
  .card{border:1px solid #d1d5db;border-radius:8px;padding:12px;margin:8px;width:260px;display:inline-block;vertical-align:top;box-sizing:border-box}
  .card h3{margin:0 0 4px;font-size:16px}.card p{margin:0 0 8px;color:#374151}.card ul{margin:0 0 8px;padding-left:16px}
  .btn{height:32px;padding:0 12px;border:0;border-radius:6px;background:#2563eb;color:#fff;font:500 14px/20px system-ui}
  .btn.alt{background:#e5e7eb;color:#111}
  .row{display:flex;gap:8px;padding:4px 12px;border-bottom:1px solid #eee}.cell{flex:1}
  </style></head><body>`;

/** About `nodes` elements: a grid of product-like cards (10 elements each). */
export function stressPage(nodes: number): string {
  const cards = Math.max(1, Math.round(nodes / 10));
  const parts: string[] = [PAGE_START(`stress ${nodes}`), '<main><h1>Stress page</h1>'];
  for (let i = 0; i < cards; i++) {
    parts.push(
      `<div class="card"><h3>Item ${i}</h3><p>Description for item ${i} with some text.</p>` +
        `<ul><li>Feature one</li><li>Feature two</li><li>Feature three</li></ul>` +
        `<span class="tag">${i % 7 === 0 ? 'New' : 'Sale'}</span> <a href="#i${i}">Details</a> ` +
        `<button class="btn${i % 5 === 0 ? ' alt' : ''}" type="button">Add</button></div>`,
    );
  }
  parts.push('</main></body></html>');
  return parts.join('');
}

/**
 * A tall page (well over `viewportFirstMinElements`, about 10000 px high) with seeded accessibility issues:
 * `img#top-noalt` is in the first screen, `img#far-noalt` and `p#far-contrast` are thousands of pixels below it.
 * Used to test viewport-first scanning (PLAN §9.1a).
 */
export function phasedPage(cards = 300): string {
  const parts: string[] = [PAGE_START('phased'), '<main><h1>Phased page</h1><img id="top-noalt" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">'];
  for (let i = 0; i < cards; i++) {
    parts.push(
      `<div class="card"><h3>Item ${i}</h3><p>Description for item ${i} with some text.</p>` +
        `<ul><li>Feature one</li><li>Feature two</li><li>Feature three</li></ul>` +
        `<span class="tag">${i % 7 === 0 ? 'New' : 'Sale'}</span> <a href="#i${i}">Details</a> ` +
        `<button class="btn" type="button">Add</button></div>`,
    );
  }
  parts.push(
    '<img id="far-noalt" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" width="40" height="40">',
    '<p id="far-contrast" style="color:#bbb;background:#fff">Pale grey text at the bottom of the page</p>',
    '</main></body></html>',
  );
  return parts.join('');
}

/** A virtualized list: 40 rows are rendered out of 100000, and the window is re-rendered on every scroll. */
export function virtualListPage(): string {
  return (
    PAGE_START('virtual list') +
    `<main><h1>Virtual list</h1><div id="vp" style="height:500px;overflow:auto;border:1px solid #ccc" tabindex="0" role="region" aria-label="Rows">
    <div id="spacer" style="height:${100000 * 28}px;position:relative"></div></div></main>
    <script>
      const vp = document.getElementById('vp'), sp = document.getElementById('spacer');
      function render() {
        const first = Math.floor(vp.scrollTop / 28);
        const rows = [];
        for (let i = first; i < first + 40; i++) rows.push('<div class="row" style="position:absolute;top:' + i * 28 + 'px;left:0;right:0"><span class="cell">Row ' + i + '</span><span class="cell">Value ' + (i * 7) + '</span><button class="btn" type="button">Open</button></div>');
        sp.innerHTML = rows.join('');
      }
      vp.addEventListener('scroll', render); render();
      window.__autoScroll = () => { let t = 0; (function step() { vp.scrollTop = (t += 40) % 200000; requestAnimationFrame(step); })(); };
    </script></body></html>`
  );
}

/** A live dashboard: about 1500 elements, with 100 nodes changing per second. */
export function dashboardPage(): string {
  const rows: string[] = [];
  for (let i = 0; i < 150; i++) rows.push(`<div class="row"><span class="cell">Service ${i}</span><span class="cell val" data-i="${i}">0</span><span class="cell">ok</span><button class="btn alt" type="button">Details</button></div>`);
  return (
    PAGE_START('dashboard') +
    `<main><h1>Live dashboard</h1>${rows.join('')}</main>
    <script>
      const cells = document.querySelectorAll('.val');
      let n = 0;
      setInterval(() => { for (let k = 0; k < 10; k++) cells[(n++) % cells.length].textContent = String(Math.round(Math.random() * 1000)); }, 100);
    </script></body></html>`
  );
}
