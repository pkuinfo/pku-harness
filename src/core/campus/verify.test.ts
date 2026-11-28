import { describe, expect, mock, test } from 'bun:test';

// verify.ts reads the app language from src/i18n, which imports native modules; stub them.
mock.module('expo-localization', () => ({ getLocales: () => [{ languageCode: 'en' }] }));
mock.module('react-native', () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }));

const { askVerification, installVerificationPrompt, verification } = await import('./verify');

describe('verification requests that must not send on their own', () => {
  test('sendFirst keeps the send action behind the user: asking never calls resend', async () => {
    installVerificationPrompt();
    let sends = 0;
    const pending = askVerification({
      mode: 'sms',
      service: '校医院',
      sentTo: '138****1234',
      sendFirst: true,
      resend: async () => {
        sends++;
        return '138****1234';
      },
    });
    const req = verification.current();
    expect(req?.sendFirst).toBe(true);
    expect(sends).toBe(0);
    // The prompt's send button is the only caller; cancelling sends nothing.
    verification.answer(req!.id, null);
    expect(await pending).toBeNull();
    expect(sends).toBe(0);
  });

  test('a second request after a used code asks again (nothing carried over)', async () => {
    installVerificationPrompt();
    const first = askVerification({ mode: 'sms', service: 's', sendFirst: true, resend: async () => undefined });
    verification.answer(verification.current()!.id, '123456');
    expect(await first).toBe('123456');
    const second = askVerification({ mode: 'sms', service: 's', sendFirst: true, resend: async () => undefined });
    expect(verification.current()?.sendFirst).toBe(true);
    verification.answer(verification.current()!.id, null);
    expect(await second).toBeNull();
  });
});
