// The redactor skips its ~11 regex passes for strings that cannot contain a secret (a 20% saving per scan at 10k nodes).
// That is only acceptable if the shortcut NEVER skips a string the full pass would change.
import { describe, expect, it } from 'vitest';
import { findSecrets, mightContainSecret, redactSelector, redactText, redactTextExhaustive } from '../../src/content/redactor';

// Planted secrets of every class; built from parts so scanners do not flag the repo.
const SECRETS = [
  ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'].join('.'),
  'Bearer abcdef1234567890xyz', 'sk-' + 'ant-api03-AbCdEfGhIjKlMnOpQrStUv', 'AIza' + 'SyA-1234567890abcdefghijklmnopqrstu', 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789',
  'xoxb-' + '1234567890-abcdefghijkl', 'AKIA' + 'IOSFODNN7EXAMPLE', '3f2504e0-4f89-11d3-9a0c-0305e82c3301', 'a'.repeat(8) + 'b'.repeat(8) + '0123456789abcdef' + 'f'.repeat(8),
  'jane.doe+test@example.co.uk', '+1 (415) 555-0132', '415-555-0132', '4111 1111 1111 1111', '415 555 0132', '(415)555.0132', '4111-1111-1111-1111',
];

describe('the shortcut never skips a string the full pass would change', () => {
  it.each(SECRETS)('planted secret %#', (secret) => {
    for (const wrapped of [secret, `before ${secret} after`, `div.item-${secret} > span`, `a[data-x="${secret}"]`]) {
      expect(mightContainSecret(wrapped)).toBe(true);
      expect(redactText(wrapped)).toBe(redactTextExhaustive(wrapped));
      expect(redactText(wrapped)).not.toBe(wrapped);
    }
  });

  it('agrees with the full pass on 20000 generated strings', () => {
    // Deterministic PRNG so a failure is reproducible.
    let seed = 0x2545f491;
    const rnd = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32);
    const alphabet = ['a', 'b', 'c', 'd', 'e', 'f', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '-', '_', '.', ' ', '@', '(', ')', '+', 'x', 'k', 's', 'z', 'A', 'I', 'e', 'y', 'J', 'g', 'h', 'p', '>', '#', ':', '[', ']', '"'];
    const pieces = ['sk-', 'AIza', 'ghp_', 'xoxb-', 'AKIA', 'eyJ', 'Bearer ', '@', '4111 1111 1111 1111', '415-555-0132', 'deadbeefcafe', '-'];
    let changed = 0;
    for (let i = 0; i < 20000; i++) {
      let str = '';
      const len = 1 + Math.floor(rnd() * 60);
      for (let j = 0; j < len; j++) str += rnd() < 0.08 ? pieces[Math.floor(rnd() * pieces.length)]! : alphabet[Math.floor(rnd() * alphabet.length)]!;
      const full = redactTextExhaustive(str);
      if (full !== str) {
        changed++;
        expect(mightContainSecret(str), `skipped a string the full pass changes: ${JSON.stringify(str)}`).toBe(true);
      }
      expect(redactText(str)).toBe(full);
    }
    expect(changed, 'the generator must actually produce secrets, or this test proves nothing').toBeGreaterThan(200);
  });

  it('skips ordinary selector segments and prose, which is the whole point', () => {
    for (const s of ['div.card:nth-of-type(3)', 'main', 'button.btn.primary', 'a[data-testid="checkout"]', 'Add to cart', 'Total $1,299.00', '2026-12-05', 'ul > li:nth-of-type(12)']) {
      expect(mightContainSecret(s), s).toBe(false);
      expect(redactText(s)).toBe(s);
    }
  });

  it('keeps selector redaction and secret counting unchanged', () => {
    expect(redactSelector('div#user-3f2504e0-4f89-11d3-9a0c-0305e82c3301 > a.link')).toBe('div#user-REDACTED > a.link');
    expect(Object.fromEntries(findSecrets('a@b.co c@d.io +1 (415) 555-0132').map((x) => [x.kind, x.count]))).toEqual({ email: 2, phone: 1 });
  });
});
