/// <reference types="bun" />
import { createHash } from 'node:crypto';

import { describe, expect, test } from 'bun:test';

import { epeSign, epeSignHeaders, md5, parsePairs } from './epe-sign';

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
