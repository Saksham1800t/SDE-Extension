import { describe, expect, it } from 'vitest';
import { isSensitiveField, NAME_MAX_CHARS, redactAccessibleName, redactSelector, redactText, redactUrl } from '../../src/content/redactor';

// Planted secrets of each redactor class (PLAN §13.5). Built from parts so scanners don't flag the repo.
const JWT = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NTY3ODkwIn0', 'dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'].join('.');
const SK = 'sk-' + 'ant-api03-AbCdEfGhIjKlMnOpQrStUv';
const AIZA = 'AIza' + 'SyA-1234567890abcdefghijklmnopqrstu';
const GHP = 'ghp_' + 'abcdefghijklmnopqrstuvwxyz0123456789';
const XOX = 'xoxb-' + '1234567890-abcdefghijkl';
const AKIA = 'AKIA' + 'IOSFODNN7EXAMPLE';
const UUID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301';
const HEX = 'a'.repeat(8) + 'b'.repeat(8) + '0123456789abcdef' + 'f'.repeat(8);

describe('redactText', () => {
  const secrets: Array<[string, string]> = [
    ['jwt', JWT],
    ['bearer', 'Bearer abcdef1234567890xyz'],
    ['sk key', SK],
    ['google key', AIZA],
    ['github token', GHP],
    ['slack token', XOX],
    ['aws key', AKIA],
    ['uuid', UUID],
    ['long hex', HEX],
    ['email', 'jane.doe+test@example.co.uk'],
    ['phone intl', '+1 (415) 555-0132'],
    ['phone plain', '415-555-0132'],
    ['visa test card', '4111 1111 1111 1111'],
  ];
  it.each(secrets)('removes %s', (_name, secret) => {
    const out = redactText(`before ${secret} after`);
    expect(out).not.toContain(secret);
    expect(out).toMatch(/^before \[redacted:[a-z-]+\] after$/);
  });

  it('keeps ordinary text, short numbers and prices', () => {
    for (const s of ['Save changes', 'Add to cart (3)', 'Total $1,299.00', 'Version 2.4.1', 'Call us', '2026-12-05']) expect(redactText(s)).toBe(s);
  });
  it('leaves a non-Luhn 16-digit number alone (not a card, too long for a phone)', () => {
    expect(redactText('1234 5678 9012 3456')).toBe('1234 5678 9012 3456');
  });
});

describe('redactSelector', () => {
  it('replaces uuids, hex and emails but keeps a valid selector shape', () => {
    expect(redactSelector(`div#user-${UUID} > a.link`)).toBe('div#user-REDACTED > a.link');
    expect(redactSelector('div.item-deadbeefcafe0123 > span')).toBe('div.item-REDACTED > span');
    expect(redactSelector('a[data-id="jane@example.com"]')).not.toContain('@');
    expect(redactSelector('main > section:nth-of-type(2) > h1.title')).toBe('main > section:nth-of-type(2) > h1.title');
  });
});

describe('redactUrl', () => {
  it('drops query, fragment and credentials', () => {
    expect(redactUrl('https://user:pw@app.example.com/a/b?token=abc#frag')).toBe('https://app.example.com/a/b');
    expect(redactUrl('http://localhost:3000/?x=1')).toBe('http://localhost:3000/');
  });
  it('returns empty string for garbage', () => expect(redactUrl('not a url')).toBe(''));
});

describe('isSensitiveField', () => {
  it.each([
    [{ tagName: 'input', type: 'password' }, true],
    [{ tagName: 'input', type: 'HIDDEN' }, true],
    [{ tagName: 'input', type: 'text', autocomplete: 'cc-number' }, true],
    [{ tagName: 'input', type: 'text', autocomplete: 'section-a cc-exp' }, true],
    [{ tagName: 'input', type: 'text', autocomplete: 'one-time-code' }, true],
    [{ tagName: 'button', sensitiveAttr: true }, true],
    [{ tagName: 'input', type: 'text', autocomplete: 'email' }, false],
    [{ tagName: 'button' }, false],
  ])('%j -> %s', (field, expected) => expect(isSensitiveField(field)).toBe(expected));
});

describe('redactAccessibleName', () => {
  it('returns undefined for sensitive fields and empty names', () => {
    expect(redactAccessibleName('hunter2', true)).toBeUndefined();
    expect(redactAccessibleName('   \n ', false)).toBeUndefined();
  });
  it('collapses whitespace and caps at 40 characters', () => {
    const out = redactAccessibleName('  Save \n  all   your very very long changes right now please  ', false)!;
    expect(out.length).toBeLessThanOrEqual(NAME_MAX_CHARS);
    expect(out.startsWith('Save all your very')).toBe(true);
  });
  it('redacts before truncating so a secret is never cut in half', () => {
    const out = redactAccessibleName(`Copy key ${SK}`, false)!;
    expect(out).not.toContain('sk-');
    expect(out).toContain('[redacted:api-key]');
  });
});
