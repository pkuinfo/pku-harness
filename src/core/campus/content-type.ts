import type { RequestOptions } from '../../../modules/campus-http';

/**
 * The native client types the body from `contentType` (default text/plain), and OkHttp then
 * overwrites any `content-type` header with it. A form sent with only the header arrived as
 * text/plain and the mail server read no account or password (ERR.LOGIN.PASSERR), so move it.
 */
export function liftContentType(req: RequestOptions): RequestOptions {
  if (!req.headers) return req;
  const key = Object.keys(req.headers).find((k) => k.toLowerCase() === 'content-type');
  if (!key) return req;
  const { [key]: type, ...headers } = req.headers;
  return { ...req, headers, contentType: req.contentType ?? type };
}
