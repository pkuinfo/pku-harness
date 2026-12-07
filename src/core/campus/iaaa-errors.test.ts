import { describe, expect, test } from 'bun:test';

import { iaaaFailure } from './iaaa-errors';

describe('iaaaFailure', () => {
  test('only E01 is a wrong ID or password', () => {
    expect(iaaaFailure({ errors: { code: 'E01', msg: 'User ID or Password is NOT correct.' } })).toBe('wrongPassword');
    expect(iaaaFailure({ errors: { code: 'E11', msg: 'App ID is NOT correct.' } })).toBe('appRejected');
    expect(iaaaFailure({ errors: { code: 'E05', msg: 'OTP Code is NOT correct.' } })).toBe('otpWrong');
    expect(iaaaFailure({ errors: { code: 'E04' } })).toBe('smsWrong');
  });

  test('a captcha demand is not a wrong password', () => {
    expect(iaaaFailure({ errors: { code: 'E01' }, showCode: true })).toBe('captchaRequired');
    expect(iaaaFailure({ errors: { code: 'E03' } })).toBe('captchaRequired');
    expect(iaaaFailure({ errors: { code: 'E99', msg: '登录次数过多' } })).toBe('other');
  });
});
