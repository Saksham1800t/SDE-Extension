import { describe, expect, it } from 'vitest';
import { originToPattern, scriptIdForPattern } from '../../src/background/origin-pattern';

describe('originToPattern', () => {
  it.each([
    ['https://app.example.com', 'https://app.example.com/*'],
    ['http://localhost:3000', 'http://localhost/*'],
    ['http://127.0.0.1:5173', 'http://127.0.0.1/*'],
    ['http://[::1]:8080', 'http://[::1]/*'],
  ])('%s -> %s', (origin, pattern) => expect(originToPattern(origin)).toBe(pattern));

  it.each(['chrome://settings', 'file:///a.html', 'about:blank', 'not a url', ''])('rejects %s', (o) =>
    expect(originToPattern(o)).toBeNull(),
  );

  it('produces id-safe script ids', () => {
    expect(scriptIdForPattern('http://[::1]/*')).toMatch(/^uilint-[a-zA-Z0-9_]+$/);
    expect(scriptIdForPattern('https://a.com/*')).not.toBe(scriptIdForPattern('https://b.com/*'));
  });
});
