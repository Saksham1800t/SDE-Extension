// The ONLY place in the extension that writes to the clipboard. It accepts nothing but a reviewed payload.
// (AI provider calls arrive in v0.4 and will live here too, behind the same check.)
import { assertReviewed, type ReviewedPayload } from './reviewed-payload';

export type CopyMethod = 'clipboard-api' | 'exec-command';

/** Copies the reviewed text. Must be called from a user gesture (a click) so the browser allows it. */
export async function copyReviewedPayload(payload: ReviewedPayload): Promise<CopyMethod> {
  assertReviewed(payload); // runtime check as well as the type: a cast or a look-alike object is refused
  if (payload.destination !== 'clipboard') throw new Error(`Not a clipboard payload: ${payload.destination}`);

  try {
    await navigator.clipboard.writeText(payload.text);
    return 'clipboard-api';
  } catch {
    // Some DevTools contexts reject the async API even with a click; fall back to the legacy copy command.
    const area = document.createElement('textarea');
    area.value = payload.text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area); // this is the panel's own document, never the inspected page
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) throw new Error('The browser refused to copy to the clipboard.');
    return 'exec-command';
  }
}
