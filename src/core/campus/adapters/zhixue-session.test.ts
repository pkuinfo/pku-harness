/// <reference types="bun" />
import { describe, expect, test } from 'bun:test';

import { captureCsrf, needsCsrf, zhixueSessionLost } from './zhixue-session';

describe('captureCsrf', () => {
  test('takes the newest header, keeps the old one otherwise', () => {
    expect(captureCsrf({ 'x-csrf-token': 'tok2', 'content-type': 'application/json' }, 'tok1')).toBe('tok2');
    expect(captureCsrf({ 'X-CSRF-Token': 'tok3' }, null)).toBe('tok3');
    expect(captureCsrf({ 'content-type': 'text/event-stream' }, 'tok1')).toBe('tok1');
    expect(captureCsrf({ 'x-csrf-token': '' }, 'tok1')).toBe('tok1');
    expect(captureCsrf(undefined, null)).toBeNull();
  });

  test('only writes need it', () => {
    expect(needsCsrf('POST')).toBe(true);
    expect(needsCsrf('delete')).toBe(true);
    expect(needsCsrf('GET')).toBe(false);
    expect(needsCsrf(undefined)).toBe(false);
  });
});

describe('zhixueSessionLost', () => {
  test('401 or error_code 1003', () => {
    expect(zhixueSessionLost(401, '')).toBe(true);
    expect(zhixueSessionLost(200, '{"error_code":1003,"error_msg":"未登录"}')).toBe(true);
    expect(zhixueSessionLost(200, '{"error_code":0,"models":["DeepSeek-V4-Flash"]}')).toBe(false);
    expect(zhixueSessionLost(400, '{"error_code":1006,"error_msg":"参数异常: task is invalid"}')).toBe(false);
    expect(zhixueSessionLost(200, 'data: {"answer": "</think>"}\n\ndata: {"end": "end"}\n')).toBe(false);
  });
});
