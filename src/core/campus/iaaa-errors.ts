/**
 * What a failed oauthlogin.do means, by IAAA's own codes (OAuthLogin.js, 2026-11-13): E01 wrong
 * ID or password (with `showCode` once a captcha is required), E02 activate the account, E03
 * captcha, E04 SMS code, E05 手机令牌 code, E11 unknown app. The messages are English and several
 * end in "NOT correct", so only the code tells a wrong password from a wrong second-factor code.
 */
export type IaaaFailure =
  | 'wrongPassword'
  | 'captchaRequired'
  | 'activate'
  | 'smsWrong'
  | 'otpWrong'
  | 'appRejected'
  | 'other';

export function iaaaFailure(out: { errors?: { code?: string; msg?: string }; showCode?: boolean }): IaaaFailure {
  switch (out.errors?.code) {
    case 'E01':
      return out.showCode ? 'captchaRequired' : 'wrongPassword';
    case 'E02':
      return 'activate';
    case 'E03':
      return 'captchaRequired';
    case 'E04':
      return 'smsWrong';
    case 'E05':
      return 'otpWrong';
    case 'E11':
      return 'appRejected';
    default:
      return 'other';
  }
}
