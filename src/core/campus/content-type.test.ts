import { describe, expect, test } from 'bun:test';

import { liftContentType } from './content-type';

describe('liftContentType', () => {
  test('moves a content-type header into contentType so the native body carries it', () => {
    const out = liftContentType({ url: 'https://x/', method: 'POST', body: 'a=1', headers: { 'Content-Type': 'application/x-www-form-urlencoded', origin: 'https://x' } });
    expect(out.contentType).toBe('application/x-www-form-urlencoded');
    expect(out.headers).toEqual({ origin: 'https://x' });
  });

  test('keeps an explicit contentType and leaves requests without the header alone', () => {
    expect(liftContentType({ url: 'https://x/', contentType: 'application/json', headers: { 'content-type': 'text/plain' } }).contentType).toBe('application/json');
    const plain = { url: 'https://x/', headers: { accept: '*/*' } };
    expect(liftContentType(plain)).toBe(plain);
  });
});
