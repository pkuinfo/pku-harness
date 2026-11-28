import forge from 'node-forge';

/**
 * AJ-Captcha "clickWord" answers, pure so they can be unit-tested. The user taps the words on the
 * picture in our sheet; this turns the taps into what the site's own page sends. Nothing here
 * looks at the picture: the captcha is always solved by the user.
 *
 * Mirrors the 智慧场馆 PC bundle (chunk-1114c466, component VerifyPoints, read 2026-11-28; pkucli
 * docs/portal-services-api.md §1.3):
 *
 *   pointTransfrom(e, t): x = Math.round(310 * x / imgWidth), y = Math.round(155 * y / imgHeight)
 *   d(e, t):              CryptoJS.AES.encrypt(Utf8(e), Utf8(t), { mode: ECB, padding: Pkcs7 }).toString()
 *   canvasClick:          pointJson           = secretKey ? d(JSON.stringify(points), secretKey) : JSON.stringify(points)
 *                         captchaVerification = secretKey ? d(token + "---" + JSON.stringify(points), secretKey)
 *                                                         : token + "---" + JSON.stringify(points)
 */

export type Point = { x: number; y: number };

/** AJ-Captcha's reference box (VerifyPoints `imgSize` default: 310px × 155px). */
export const CLICK_WORD_BOX = { width: 310, height: 155 } as const;

/** base64(AES-ECB-PKCS7(utf8(text), utf8(key))): CryptoJS's `AES.encrypt(...).toString()` with a raw key. */
export function aesEcbBase64(text: string, key: string): string {
  const k = forge.util.encodeUtf8(key);
  if (![16, 24, 32].includes(k.length)) throw new Error('AES key must be 16, 24 or 32 bytes');
  const cipher = forge.cipher.createCipher('AES-ECB', k);
  cipher.start();
  cipher.update(forge.util.createBuffer(forge.util.encodeUtf8(text)));
  cipher.finish();
  return forge.util.encode64(cipher.output.getBytes());
}

/** Taps on the picture as shown (`shown` = its on-screen size) → points in the reference box (pointTransfrom). */
export function toReferencePoints(taps: Point[], shown: { width: number; height: number }, box: { width: number; height: number } = CLICK_WORD_BOX): Point[] {
  return taps.map((p) => ({ x: Math.round((box.width * p.x) / shown.width), y: Math.round((box.height * p.y) / shown.height) }));
}

/** The answer for `captcha/check` (pointJson) and for the protected call (captchaVerification). */
export function clickWordAnswer(points: Point[], token: string, secretKey: string): { pointJson: string; captchaVerification: string } {
  // JSON.stringify of { x, y } objects, keys in that order, as the page builds them.
  const json = JSON.stringify(points.map((p) => ({ x: p.x, y: p.y })));
  const verification = `${token}---${json}`;
  return secretKey ? { pointJson: aesEcbBase64(json, secretKey), captchaVerification: aesEcbBase64(verification, secretKey) } : { pointJson: json, captchaVerification: verification };
}
