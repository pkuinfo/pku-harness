/// <reference types="bun" />
import { createCipheriv, createHash } from 'node:crypto';

import { describe, expect, test } from 'bun:test';

import { epeOrderPin, epeSessionLost, epeSign, epeSignHeaders, isEpeWrite, md5, parsePairs, submitClick, withOrderPin } from './epe-sign';

describe('md5', () => {
  test('RFC 1321 vectors', () => {
    expect(md5('')).toBe('d41d8cd98f00b204e9800998ecf8427e');
    expect(md5('abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(md5('The quick brown fox jumps over the lazy dog')).toBe('9e107d9d372bb6826bd81d3542a419d6');
  });

  test('matches node for UTF-8 and multi-block input', () => {
    for (const s of ['北京大学 羽毛球', 'x'.repeat(55), 'y'.repeat(56), 'z'.repeat(64), '😀'.repeat(40) + 'tail']) {
      expect(md5(s)).toBe(createHash('md5').update(s, 'utf8').digest('hex'));
    }
  });
});

describe('epeSign', () => {
  test('verified vector (window.setSign)', () => {
    expect(epeSign(123, '/api/x', { b: 'y', a: 1, n: null, o: { z: 1 } })).toBe('6c3b51e194dc6f04b83191557cbfdf01');
  });

  test('empty and undefined values are skipped', () => {
    expect(epeSign(123, '/api/x', { b: 'y', a: 1, e: '', u: undefined })).toBe(epeSign(123, '/api/x', { a: 1, b: 'y' }));
  });

  test('headers carry the app key and the same timestamp', () => {
    const h = epeSignHeaders(1700000000000, '/api/orders/mine', { page: '0', size: '20', nocache: '1700000000000' });
    expect(h['app-key']).toBe('8fceb735082b5a529312040b58ea780b');
    expect(h.timestamp).toBe('1700000000000');
    expect(h.sign).toBe(epeSign(1700000000000, '/api/orders/mine', { nocache: '1700000000000', page: '0', size: '20' }));
  });
});

describe('parsePairs', () => {
  test('decodes form and query strings', () => {
    expect(parsePairs('roleid=3&q=%E7%BE%BD+x&flag&')).toEqual({ roleid: '3', q: '羽 x', flag: '' });
  });
});

describe('orderPin (keySetPassword of the 提交 click)', () => {
  test('fixed vector (openssl enc -aes-128-cbc, key c1h2i5n6g2o2k4a7, iv C2H3I4N5G2O3K1E4)', () => {
    expect(epeOrderPin(1003, 712)).toBe('e9ab4ffebfbdc868c574c5605bad3010');
  });

  test('matches node:crypto for other clicks', () => {
    for (const [x, y] of [[0, 0], [860, 620], [1099, 779], [12345, 67890]] as const) {
      const c = createCipheriv('aes-128-cbc', Buffer.from('c1h2i5n6g2o2k4a7'), Buffer.from('C2H3I4N5G2O3K1E4'));
      expect(epeOrderPin(x, y)).toBe(Buffer.concat([c.update(`${x},${y}`, 'utf8'), c.final()]).toString('hex'));
    }
  });

  test('a click inside the page, in whole pixels', () => {
    expect(submitClick(() => 0)).toEqual({ x: 860, y: 620 });
    expect(submitClick(() => 0.9999)).toEqual({ x: 1099, y: 779 });
  });

  test('fills only an empty orderPin of order/submit, keeping the other fields and their order', () => {
    const body = 'captchaVerification=a%2Bb&reservationOrderJson=%5B%7B%22spaceId%22%3A%22155%22%7D%5D&orderPin=&venueSiteId=60';
    expect(withOrderPin('/api/reservation/order/submit', body, () => 'PIN')).toBe('captchaVerification=a%2Bb&reservationOrderJson=%5B%7B%22spaceId%22%3A%22155%22%7D%5D&orderPin=PIN&venueSiteId=60');
    expect(withOrderPin('/api/reservation/order/submit', 'orderPin=set', () => 'PIN')).toBe('orderPin=set');
    expect(withOrderPin('/api/reservation/order/submit', 'venueSiteId=60', () => 'PIN')).toBe('venueSiteId=60');
    expect(withOrderPin('/api/captcha/check', 'orderPin=', () => 'PIN')).toBe('orderPin=');
    expect(withOrderPin('/api/reservation/order/submit', undefined, () => 'PIN')).toBeUndefined();
  });
});

describe('session loss', () => {
  test('only the site\'s own log-in-again codes', () => {
    expect(epeSessionLost(401, '')).toBe(true);
    expect(epeSessionLost(200, '{"code":408,"message":"登录已过期"}')).toBe(true);
    expect(epeSessionLost(200, '{"code":"406","message":"x"}')).toBe(true);
    expect(epeSessionLost(200, '{"code":401,"data":{"toLogin":1}}')).toBe(true);
  });
  test('a captcha that expired or another error is not a lost session', () => {
    expect(epeSessionLost(200, '{"code":500,"message":"验证码已过期，请重新获取"}')).toBe(false);
    expect(epeSessionLost(200, '{"code":400,"message":"token失效"}')).toBe(false);
    expect(epeSessionLost(200, '{"code":401,"message":"无权限"}')).toBe(false);
    expect(epeSessionLost(200, '{"code":200,"data":{}}')).toBe(false);
    expect(epeSessionLost(200, '<html>')).toBe(false);
  });
  test('every POST is a write', () => {
    expect(isEpeWrite('POST')).toBe(true);
    expect(isEpeWrite('post')).toBe(true);
    expect(isEpeWrite('GET')).toBe(false);
    expect(isEpeWrite(undefined)).toBe(false);
  });
});
