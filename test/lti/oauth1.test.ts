import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  hmacSha1Signature,
  rfc3986,
  signatureBaseString,
  verifySignature,
  type OAuthParams,
} from "../../src/lti/oauth1.js";

interface Vector {
  name: string;
  method: string;
  url: string;
  consumerSecret: string;
  params: [string, string][];
  baseString: string;
  signature: string;
}

// Signed by oauthlib; see test/fixtures/oauth1-vectors.py.
const { vectors } = JSON.parse(
  readFileSync(
    new URL("../fixtures/oauth1-vectors.json", import.meta.url),
    "utf8",
  ),
) as { vectors: Vector[] };

/** Form pairs → the shape @fastify/formbody produces (repeats → arrays). */
function toParams(
  pairs: [string, string][],
): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};
  for (const [k, v] of pairs) {
    const prev = out[k];
    out[k] = prev === undefined ? v : [...[prev].flat(), v];
  }
  return out;
}

function vectorInput(v: Vector) {
  return {
    method: v.method,
    url: v.url,
    params: toParams(v.params),
    consumerSecret: v.consumerSecret,
  };
}

describe("rfc3986", () => {
  it("leaves unreserved characters alone", () => {
    expect(rfc3986("AZaz09-._~")).toBe("AZaz09-._~");
  });

  it("encodes everything else as uppercase UTF-8 percent escapes", () => {
    expect(rfc3986("a b+c*d!e'f(g)h")).toBe("a%20b%2Bc%2Ad%21e%27f%28g%29h");
    expect(rfc3986("ë🐙")).toBe("%C3%AB%F0%9F%90%99");
    expect(rfc3986("&=/?%")).toBe("%26%3D%2F%3F%25");
  });
});

describe("signatureBaseString: published vectors", () => {
  it("matches the RFC 5849 §3.4.1.1 example", () => {
    // Query, Authorization-header oauth params and body, all as parameters.
    const params: OAuthParams = {
      c2: "",
      a3: "2 q",
      oauth_consumer_key: "9djdj82h48djs9d2",
      oauth_token: "kkk9d7dh3k39sjv7",
      oauth_signature_method: "HMAC-SHA1",
      oauth_timestamp: "137131201",
      oauth_nonce: "7d8f3e4a",
      oauth_signature: "bYT5CMsGcbgUdFHObYMEfcx6bsw=",
    };
    expect(
      signatureBaseString(
        "POST",
        "http://example.com/request?b5=%3D%253D&a3=a&c%40=&a2=r%20b",
        params,
      ),
    ).toBe(
      "POST&http%3A%2F%2Fexample.com%2Frequest&a2%3Dr%2520b%26a3%3D2%2520q" +
        "%26a3%3Da%26b5%3D%253D%25253D%26c%2540%3D%26c2%3D" +
        "%26oauth_consumer_key%3D9djdj82h48djs9d2%26oauth_nonce%3D7d8f3e4a" +
        "%26oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D137131201" +
        "%26oauth_token%3Dkkk9d7dh3k39sjv7",
    );
  });

  it("matches the OAuth Core 1.0 Appendix A.5 example signature", () => {
    const base = signatureBaseString(
      "GET",
      "http://photos.example.net/photos?file=vacation.jpg&size=original",
      {
        oauth_consumer_key: "dpf43f3p2l4k3l03",
        oauth_token: "nnch734d00sl2jdk",
        oauth_signature_method: "HMAC-SHA1",
        oauth_timestamp: "1191242096",
        oauth_nonce: "kllo9940pd9333jh",
        oauth_version: "1.0",
      },
    );
    expect(base).toBe(
      "GET&http%3A%2F%2Fphotos.example.net%2Fphotos&file%3Dvacation.jpg" +
        "%26oauth_consumer_key%3Ddpf43f3p2l4k3l03%26oauth_nonce%3Dkllo9940pd9333jh" +
        "%26oauth_signature_method%3DHMAC-SHA1%26oauth_timestamp%3D1191242096" +
        "%26oauth_token%3Dnnch734d00sl2jdk%26oauth_version%3D1.0%26size%3Doriginal",
    );
    expect(
      hmacSha1Signature(base, "kd94hf93k423kf44", "pfkkdhi9sl3r4s00"),
    ).toBe("tR3+Ty81lMeYAr/Fid0kMTYa/WM=");
  });
});

describe("oauthlib-signed vectors", () => {
  it("has the expected fixtures", () => {
    expect(vectors.map((v) => v.name)).toEqual([
      "canvas-launch",
      "unicode-and-specials",
      "repeated-keys",
      "query-port-case",
      "non-default-port",
    ]);
  });

  it.each(vectors.map((v) => [v.name, v] as const))(
    "%s: base string and signature match oauthlib",
    (_name, v) => {
      const base = signatureBaseString(v.method, v.url, toParams(v.params));
      expect(base).toBe(v.baseString);
      expect(hmacSha1Signature(base, v.consumerSecret)).toBe(v.signature);
      expect(verifySignature(vectorInput(v))).toBe(true);
    },
  );
});

describe("verifySignature rejections", () => {
  const launch = vectors.find((v) => v.name === "canvas-launch");
  if (!launch) throw new Error("canvas-launch vector missing");
  const valid = () => vectorInput(launch);

  it("accepts the untouched launch", () => {
    expect(verifySignature(valid())).toBe(true);
  });

  it("rejects a missing oauth_signature", () => {
    const input = valid();
    delete input.params.oauth_signature;
    expect(verifySignature(input)).toBe(false);
  });

  it("rejects a repeated oauth_signature", () => {
    const input = valid();
    const sig = input.params.oauth_signature as string;
    input.params.oauth_signature = [sig, sig];
    expect(verifySignature(input)).toBe(false);
  });

  it("rejects a wrong secret", () => {
    expect(verifySignature({ ...valid(), consumerSecret: "nope" })).toBe(false);
  });

  it("rejects a changed parameter", () => {
    const input = valid();
    input.params.roles = "Instructor";
    expect(verifySignature(input)).toBe(false);
  });

  it("rejects an added parameter", () => {
    const input = valid();
    input.params.extra = "1";
    expect(verifySignature(input)).toBe(false);
  });

  it.each([
    "https://evil.example.edu/lti/launch",
    "https://octoroster.example.edu/lti/launch2",
    "http://octoroster.example.edu/lti/launch",
    "https://octoroster.example.edu:8443/lti/launch",
    "https://octoroster.example.edu/lti/launch?x=1",
  ])("rejects a changed URL: %s", (url) => {
    expect(verifySignature({ ...valid(), url })).toBe(false);
  });

  it("rejects a changed HTTP method", () => {
    expect(verifySignature({ ...valid(), method: "GET" })).toBe(false);
  });

  it.each(["HMAC-SHA256", "PLAINTEXT", "RSA-SHA1", "hmac-sha1", ""])(
    "rejects oauth_signature_method %j",
    (method) => {
      const input = valid();
      input.params.oauth_signature_method = method;
      expect(verifySignature(input)).toBe(false);
    },
  );

  it("rejects a non-canonical encoding of the right signature", () => {
    // 20-byte MAC → 28 base64 chars; the char before "=" has 2 padding
    // bits, so flipping its lowest bit decodes to the same bytes.
    const alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    const input = valid();
    const sig = input.params.oauth_signature as string;
    const i = sig.length - 2;
    const variant =
      sig.slice(0, i) +
      alphabet.charAt(alphabet.indexOf(sig.charAt(i)) ^ 1) +
      sig.slice(i + 1);
    expect(Buffer.from(variant, "base64")).toEqual(Buffer.from(sig, "base64"));
    input.params.oauth_signature = variant;
    expect(verifySignature(input)).toBe(false);
  });
});
