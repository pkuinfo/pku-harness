import forge from 'node-forge';

/**
 * 智慧场馆 (epe.pku.edu.cn/venue-server) request signing, pkucli docs/portal-apps-api.md §3.2
 * (checked against the site's `window.setSign`, 2026-11-28):
 *
 *   app-key:   8fceb735082b5a529312040b58ea780b
 *   timestamp: <ms epoch>
 *   sign:      md5(W + path + Σ(sorted keys: key + value) + timestamp + " " + W)
 *
 * W is the site's fixed secret, path the part after /venue-server. Values that are objects, empty,
 * null or undefined are skipped. MD5 is computed here in pure TS (synchronous, unit-testable),
 * since every request needs it and expo-crypto would only add a native round trip.
 */

export const EPE_APP_KEY = '8fceb735082b5a529312040b58ea780b';
const W = 'c640ca392cd45fb3a55b00a63a86c618';

export type SignValue = string | number | boolean | null | undefined | object;

/** The `sign` header for one request. */
export function epeSign(timestamp: number | string, path: string, params: Record<string, SignValue>): string {
  let pairs = '';
  for (const key of Object.keys(params).sort()) {
    const v = params[key];
    if (v == null || v === '' || typeof v === 'object') continue;
    pairs += key + String(v);
  }
  return md5(`${W}${path}${pairs}${timestamp} ${W}`);
}

/** The three signing headers. */
export function epeSignHeaders(timestamp: number, path: string, params: Record<string, SignValue>): Record<string, string> {
  return { 'app-key': EPE_APP_KEY, timestamp: String(timestamp), sign: epeSign(timestamp, path, params) };
}

/** application/x-www-form-urlencoded or a query string → decoded pairs (later keys win). */
export function parsePairs(encoded: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of encoded.split('&')) {
    if (!part) continue;
    const i = part.indexOf('=');
    const dec = (s: string) => {
      try {
        return decodeURIComponent(s.replace(/\+/g, ' '));
      } catch {
        return s;
      }
    };
    out[dec(i < 0 ? part : part.slice(0, i))] = i < 0 ? '' : dec(part.slice(i + 1));
  }
  return out;
}

// ── orderPin (booking submit) ─────────────────────────────────────────────────────────────────

/**
 * The submit body's `orderPin` (pkucli docs/portal-services-api.md §1.4): the PC page's
 * `submitData(e)` in chunk-1114c466 sends `keySetPassword(e.clientX + "," + e.clientY)`, the
 * position of the click on 提交. keySetPassword (chingo.*.js `Q`) is
 * `AES.encrypt(Utf8(text), Utf8(H), { iv: Utf8(B), mode: CBC, padding: Pkcs7 }).ciphertext.toString()`
 * (hex), with H / B the config's joined arrays `k` and `v`.
 */
const PIN_KEY = ['c1h', '2i', '5n6g', '2o', '2k', '4a7'].join('');
const PIN_IV = ['C2', 'H3', 'I4N', '5G2O', '3K', '1E4'].join('');

export function epeOrderPin(clientX: number, clientY: number): string {
  const cipher = forge.cipher.createCipher('AES-CBC', PIN_KEY);
  cipher.start({ iv: PIN_IV });
  cipher.update(forge.util.createBuffer(forge.util.encodeUtf8(`${clientX},${clientY}`)));
  cipher.finish();
  return cipher.output.toHex();
}

/** A click on a desktop page's 提交 button: whole CSS pixels, like MouseEvent.clientX/Y. */
export function submitClick(random: () => number = Math.random): { x: number; y: number } {
  return { x: 860 + Math.floor(random() * 240), y: 620 + Math.floor(random() * 160) };
}

/**
 * Fill an empty `orderPin` in an order/submit form body (plugins send `orderPin=` and can't do AES).
 * Other bodies, and a pin the caller already set, are returned unchanged.
 */
export function withOrderPin(path: string, body: string | undefined, pin: () => string): string | undefined {
  if (path !== '/api/reservation/order/submit' || !body) return body;
  const pairs = parsePairs(body);
  if (!('orderPin' in pairs) || pairs.orderPin !== '') return body;
  pairs.orderPin = pin();
  return Object.entries(pairs)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join('&');
}

// ── Session loss ──────────────────────────────────────────────────────────────────────────────

/**
 * The site's own rule (chingo.*.js ajax wrapper, success handler): `code == 401 && data.toLogin === 1`,
 * `code == 408` (LOGIN_EXPIRE) or `code == "406"` sends the user to log in again; any other code is
 * just an error message (a captcha that expired, a slot already taken, …). HTTP 401 means the same.
 */
export function epeSessionLost(status: number, body: string): boolean {
  if (status === 401) return true;
  let j: { code?: unknown; data?: { toLogin?: unknown } | null };
  try {
    j = JSON.parse(body) as typeof j;
  } catch {
    return false;
  }
  if (!j || typeof j !== 'object') return false;
  const code = Number(j.code);
  return code === 408 || code === 406 || (code === 401 && j.data?.toLogin === 1);
}

/** Every POST (order/submit, order/pay, finances/order/cancel, captcha/check) is never sent twice. */
export const isEpeWrite = (method: string | undefined) => (method ?? 'GET').toUpperCase() !== 'GET';

// ── MD5 (RFC 1321) over the UTF-8 bytes of a string ───────────────────────────────────────────

const S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);

function utf8(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

export function md5(input: string): string {
  const bytes = utf8(input);
  const bitLen = bytes.length * 8;
  bytes.push(0x80);
  while (bytes.length % 64 !== 56) bytes.push(0);
  for (let i = 0; i < 8; i++) bytes.push(i < 4 ? (bitLen >>> (8 * i)) & 0xff : Math.floor(bitLen / 2 ** (8 * i)) & 0xff);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;
  const m = new Array<number>(16);
  for (let off = 0; off < bytes.length; off += 64) {
    for (let j = 0; j < 16; j++) {
      const p = off + j * 4;
      m[j] = bytes[p] | (bytes[p + 1] << 8) | (bytes[p + 2] << 16) | (bytes[p + 3] << 24);
    }
    let a = a0;
    let b = b0;
    let c = c0;
    let d = d0;
    for (let i = 0; i < 64; i++) {
      let f: number;
      let g: number;
      if (i < 16) {
        f = (b & c) | (~b & d);
        g = i;
      } else if (i < 32) {
        f = (d & b) | (~d & c);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        f = b ^ c ^ d;
        g = (3 * i + 5) % 16;
      } else {
        f = c ^ (b | ~d);
        g = (7 * i) % 16;
      }
      const tmp = d;
      d = c;
      c = b;
      const x = (a + f + K[i] + m[g]) | 0;
      b = (b + ((x << S[i]) | (x >>> (32 - S[i])))) | 0;
      a = tmp;
    }
    a0 = (a0 + a) | 0;
    b0 = (b0 + b) | 0;
    c0 = (c0 + c) | 0;
    d0 = (d0 + d) | 0;
  }
  let hex = '';
  for (const w of [a0, b0, c0, d0]) for (let i = 0; i < 4; i++) hex += ((w >>> (8 * i)) & 0xff).toString(16).padStart(2, '0');
  return hex;
}
