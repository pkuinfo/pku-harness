/// <reference types="bun" />
import { createCipheriv, createDecipheriv } from 'node:crypto';

import { describe, expect, test } from 'bun:test';

import { aesEcbBase64, clickWordAnswer, toReferencePoints } from './click-word';

// The captured captcha (pkucli docs/portal-services-api.md §1.3, services/venues/captcha-get.json).
const KEY = 'FASjBGKhkaYRs3Yw';
const TOKEN = '6dc2a7164f744bb6ae95c34ae165d07d';
const POINTS = [
  { x: 51, y: 80 },
  { x: 130, y: 40 },
  { x: 250, y: 99 },
];

const nodeEcb = (text: string, key: string) => {
  const c = createCipheriv(`aes-${Buffer.byteLength(key) * 8}-ecb`, Buffer.from(key, 'utf8'), null);
  return Buffer.concat([c.update(text, 'utf8'), c.final()]).toString('base64');
};
const nodeDecrypt = (b64: string, key: string) => {
  const d = createDecipheriv('aes-128-ecb', Buffer.from(key, 'utf8'), null);
  return Buffer.concat([d.update(Buffer.from(b64, 'base64')), d.final()]).toString('utf8');
};

describe('aesEcbBase64 (CryptoJS AES ECB/Pkcs7 with a UTF-8 key)', () => {
  test('fixed vectors (openssl enc -aes-128-ecb)', () => {
    expect(aesEcbBase64('[{"x":51,"y":80},{"x":130,"y":40},{"x":250,"y":99}]', KEY)).toBe('EEH7UsDLS8x90uvYc7EfnkGBLdbDoKNFr2t98xj9KV8hlw2UgvONc8Z1OjcTCcG3IGArF6Q9TAEk0tC2MXfjrw==');
  });

  test('matches node:crypto for any length, UTF-8 text and 128/192/256-bit keys', () => {
    for (const text of ['', 'a', 'x'.repeat(15), 'y'.repeat(16), 'z'.repeat(17), '旁直题', '😀'.repeat(9)]) {
      for (const key of [KEY, 'abcdefghijklmnopqrstuvwx', 'abcdefghijklmnopqrstuvwxyz012345']) expect(aesEcbBase64(text, key)).toBe(nodeEcb(text, key));
    }
  });

  test('refuses a key of the wrong size', () => {
    expect(() => aesEcbBase64('x', 'short')).toThrow('AES key');
  });
});

describe('toReferencePoints (pointTransfrom)', () => {
  test('taps on a picture shown at 310×155 stay as they are (rounded)', () => {
    expect(toReferencePoints([{ x: 50.6, y: 79.5 }], { width: 310, height: 155 })).toEqual([{ x: 51, y: 80 }]);
  });

  test('taps on a scaled picture are scaled to the 310×155 box', () => {
    expect(toReferencePoints([{ x: 102, y: 160 }, { x: 0, y: 0 }, { x: 620, y: 310 }], { width: 620, height: 310 })).toEqual([{ x: 51, y: 80 }, { x: 0, y: 0 }, { x: 310, y: 155 }]);
    // Math.round, like the page: 310 * 100 / 343 = 90.38…, 155 * 50.5 / 171.5 = 45.64…
    expect(toReferencePoints([{ x: 100, y: 50.5 }], { width: 343, height: 171.5 })).toEqual([{ x: 90, y: 46 }]);
  });
});

describe('clickWordAnswer (canvasClick)', () => {
  test('encrypted with the captcha key: fixed vectors', () => {
    const a = clickWordAnswer(POINTS, TOKEN, KEY);
    expect(a.pointJson).toBe('EEH7UsDLS8x90uvYc7EfnkGBLdbDoKNFr2t98xj9KV8hlw2UgvONc8Z1OjcTCcG3IGArF6Q9TAEk0tC2MXfjrw==');
    expect(a.captchaVerification).toBe('gGtgd1osiidCW0dItouYpsV3+qZIBx7LMl/GeVZ/9Pi3I88GJTtMv59VZLKgFpzPL8wDrpsFYXm34+O0qFNPCpIitjCktKqczMsSSuxNJR+ZLYkQK2VKc0BogX+VKQaW');
    expect(nodeDecrypt(a.pointJson, KEY)).toBe('[{"x":51,"y":80},{"x":130,"y":40},{"x":250,"y":99}]');
    expect(nodeDecrypt(a.captchaVerification, KEY)).toBe(`${TOKEN}---[{"x":51,"y":80},{"x":130,"y":40},{"x":250,"y":99}]`);
  });

  test('no secretKey: the same strings in plain text', () => {
    expect(clickWordAnswer([{ x: 1, y: 2 }], 'tok', '')).toEqual({ pointJson: '[{"x":1,"y":2}]', captchaVerification: 'tok---[{"x":1,"y":2}]' });
  });

  test('only x and y, in that order', () => {
    const extra = [{ y: 2, x: 1, t: 9 }] as unknown as { x: number; y: number }[];
    expect(clickWordAnswer(extra, 'tok', '').pointJson).toBe('[{"x":1,"y":2}]');
  });
});
