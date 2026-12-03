// OAuth 1.0a (RFC 5849) HMAC-SHA1 signatures, as used by LTI 1.1 launches.
//
// Pure functions only: timestamp and nonce checks happen in the launch
// route. The URL passed in must be built from PUBLIC_BASE_URL, never from
// request headers (docs/SPEC.md, Boundaries).

import { createHmac, timingSafeEqual } from "node:crypto";

/** Form parameters as parsed by @fastify/formbody: repeated keys → arrays. */
export type OAuthParams = Readonly<
  Record<string, string | readonly string[] | undefined>
>;

/** RFC 3986 percent-encoding (RFC 5849 §3.6): only A-Z a-z 0-9 - . _ ~ stay. */
export function rfc3986(value: string): string {
  // encodeURIComponent leaves ! ' ( ) * alone; OAuth requires them encoded.
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`,
  );
}

/**
 * The signature base string (RFC 5849 §3.4.1): method, base string URI and
 * normalized parameters from the URL query plus `params`, excluding
 * oauth_signature.
 */
export function signatureBaseString(
  method: string,
  url: string,
  params: OAuthParams,
): string {
  const parsed = new URL(url);
  // WHATWG URL lowercases scheme and host and drops default ports, as
  // RFC 5849 §3.4.1.2 requires.
  const baseUri = `${parsed.protocol}//${parsed.host}${parsed.pathname}`;

  const pairs: [string, string][] = [];
  // URLSearchParams decodes form-style ("+" is a space), per §3.4.1.3.1.
  for (const [name, value] of parsed.searchParams) {
    pairs.push([name, value]);
  }
  for (const [name, value] of Object.entries(params)) {
    if (name === "oauth_signature" || value === undefined) continue;
    for (const v of typeof value === "string" ? [value] : value) {
      pairs.push([name, v]);
    }
  }

  // §3.4.1.3.2: encode, then sort by name, then value (byte order; the
  // encoded strings are ASCII, so code-unit comparison is byte order).
  const normalized = pairs
    .map(([n, v]) => [rfc3986(n), rfc3986(v)] as const)
    .sort(([an, av], [bn, bv]) =>
      an < bn ? -1 : an > bn ? 1 : av < bv ? -1 : av > bv ? 1 : 0,
    )
    .map(([n, v]) => `${n}=${v}`)
    .join("&");

  return [method.toUpperCase(), baseUri, normalized].map(rfc3986).join("&");
}

/** HMAC-SHA1 signature (RFC 5849 §3.4.2), base64-encoded. */
export function hmacSha1Signature(
  baseString: string,
  consumerSecret: string,
  tokenSecret = "",
): string {
  const key = `${rfc3986(consumerSecret)}&${rfc3986(tokenSecret)}`;
  return createHmac("sha1", key).update(baseString).digest("base64");
}

export interface VerifyInput {
  method: string;
  /** Full request URL, rebuilt from PUBLIC_BASE_URL. */
  url: string;
  params: OAuthParams;
  consumerSecret: string;
}

/**
 * True if `params` carries exactly one valid HMAC-SHA1 oauth_signature.
 * LTI 1.1 uses no token secret.
 */
export function verifySignature(input: VerifyInput): boolean {
  const { oauth_signature: given, oauth_signature_method: sigMethod } =
    input.params;
  if (typeof given !== "string" || sigMethod !== "HMAC-SHA1") {
    return false;
  }
  const expected = hmacSha1Signature(
    signatureBaseString(input.method, input.url, input.params),
    input.consumerSecret,
  );
  // Compare the encoded text, not decoded bytes: base64 decoding ignores
  // padding bits, so only the canonical spelling is accepted.
  const a = Buffer.from(given, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}
