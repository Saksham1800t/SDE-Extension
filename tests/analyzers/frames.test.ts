import { describe, expect, it } from 'vitest';
import { analyze } from '../../src/analyzers';
import type { FrameSnapshot } from '../../src/types/snapshot';
import { el } from './factory';

const frame = (frameId: number, origin: string, skipped?: string[]): FrameSnapshot => ({
  frameId, origin, url: `${origin}/`, context: frameId === 0 ? 'main' : 'iframe-cross-origin', viewport: { width: 1280, height: 800 }, documentScroll: { scrollWidth: 1280, clientWidth: 1280 },
  closedShadowRootsScanned: 0, excludedSubtrees: 0, elements: [el({ id: `f${frameId}` })], ...(skipped ? { skippedFrames: skipped } : {}),
});

const skippedOf = (frames: FrameSnapshot[]) => analyze(frames, false).report.coverage.framesSkipped;

describe('frames from other sites', () => {
  it('lists the sites no scanned frame covers, once each and in order', () => {
    expect(skippedOf([frame(0, 'https://a.test', ['https://z.test', 'https://b.test', 'https://b.test'])])).toEqual([
      { origin: 'https://b.test', reason: 'not-granted' },
      { origin: 'https://z.test', reason: 'not-granted' },
    ]);
  });
  it('does not list a site whose frame was scanned', () => {
    expect(skippedOf([frame(0, 'https://a.test', ['https://b.test', 'https://c.test']), frame(3, 'https://b.test')])).toEqual([{ origin: 'https://c.test', reason: 'not-granted' }]);
  });
  it('includes what a scanned cross-origin frame could not enter itself', () => {
    expect(skippedOf([frame(0, 'https://a.test'), frame(2, 'https://b.test', ['https://c.test'])])).toEqual([{ origin: 'https://c.test', reason: 'not-granted' }]);
  });
  it('lists nothing for a page without such frames', () => {
    expect(skippedOf([frame(0, 'https://a.test')])).toEqual([]);
  });
});
