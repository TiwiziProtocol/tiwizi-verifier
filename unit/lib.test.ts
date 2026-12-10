// Isolated unit tests with mocked upstream responses. These do NOT stand in for end-to-end
// acceptance, which runs the real browser against the real verifier API (see e2e/).
import { describe, expect, it } from "vitest";
import { ConfigError, parseConfig } from "@/lib/config";
import { checkCredentialText, sanitizeText } from "@/lib/credential";
import { FixedWindowLimiter, ConcurrencyGate } from "@/lib/rate-limit";
import { parseVerificationResult } from "@/lib/result";
import {
  createRuntime,
  handleVerify,
  mapUpstreamFailure,
  originAllowed,
} from "@/lib/verify-service";

const TOKEN = "unit-test-token-0123456789abcdef";
const env = (extra: Record<string, string> = {}): Record<string, string> => ({
  TIWIZI_VERIFIER_API_URL: "http://verifier.internal:8080",
  TIWIZI_VERIFIER_API_TOKEN: TOKEN,
  ...extra,
});
const credential = {
  "@context": ["https://www.w3.org/ns/credentials/v2"],
  id: "urn:uuid:11111111-1111-4111-8111-111111111111",
  type: ["VerifiableCredential"],
  issuer: "https://issuer.example.org/issuer",
  credentialSubject: { id: "urn:uuid:22222222-2222-4222-8222-222222222222" },
};
const goodResult = {
  proof: "valid",
  issuerAuthorization: "valid",
  status: "active",
  issuerTrust: "trusted",
  presenterIdentity: "not_checked",
  claimAccuracy: "not_checked",
  issues: [],
  policyId: "p",
  checkedAt: "2026-12-09T00:00:00.000Z",
};

function post(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request("http://web.test/api/verify", {
    method: "POST",
    headers: {
      host: "web.test",
      origin: "http://web.test",
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
const runtimeWith = (
  upstream: () => Response | Promise<Response>,
  extra = {},
) => ({
  ...createRuntime(parseConfig(env(extra))),
  fetchImpl: (async () => upstream()) as unknown as typeof fetch,
});

describe("configuration is server-controlled and strict", () => {
  it("accepts a valid origin-only URL and a bounded token", () => {
    const config = parseConfig(env());
    expect(config.verifierBaseUrl).toBe("http://verifier.internal:8080");
  });
  it.each([
    ["no URL", { TIWIZI_VERIFIER_API_URL: "" }],
    ["credentials in URL", { TIWIZI_VERIFIER_API_URL: "http://u:p@h:1" }],
    ["path in URL", { TIWIZI_VERIFIER_API_URL: "http://h:1/x" }],
    ["query in URL", { TIWIZI_VERIFIER_API_URL: "http://h:1/?a=1" }],
    ["non-http scheme", { TIWIZI_VERIFIER_API_URL: "file:///etc/passwd" }],
    ["short token", { TIWIZI_VERIFIER_API_TOKEN: "short" }],
    [
      "token with whitespace",
      { TIWIZI_VERIFIER_API_TOKEN: "has space in token 0123456789" },
    ],
    ["bad limit", { TIWIZI_WEB_RATE_LIMIT_PER_MINUTE: "0" }],
    ["bad access digest", { TIWIZI_WEB_ACCESS_SHA256: "nope" }],
    [
      "bad origin list",
      { TIWIZI_WEB_ALLOWED_ORIGINS: "https://a.example/path" },
    ],
  ])("rejects %s without echoing the value", (_name, extra) => {
    const run = () => parseConfig(env(extra));
    expect(run).toThrow(ConfigError);
    try {
      run();
    } catch (error) {
      expect(String((error as Error).message)).not.toContain(TOKEN);
      expect(String((error as Error).message)).toMatch(/^[A-Z_0-9]+$/);
    }
  });
  it("refuses both a token and a token file", () => {
    expect(() =>
      parseConfig(env({ TIWIZI_VERIFIER_API_TOKEN_FILE: "/x" })),
    ).toThrow(ConfigError);
  });
});

describe("credential intake", () => {
  it("accepts a structurally plausible credential", () => {
    expect(checkCredentialText(JSON.stringify(credential)).ok).toBe(true);
  });
  it.each([
    ["", "EMPTY"],
    ["   ", "EMPTY"],
    ["{not json", "NOT_JSON"],
    ["[1,2]", "NOT_OBJECT"],
    ['"text"', "NOT_OBJECT"],
    [JSON.stringify({ ...credential, "@context": [] }), "MISSING_CONTEXT"],
    [JSON.stringify({ ...credential, type: ["Other"] }), "MISSING_TYPE"],
    [JSON.stringify({ ...credential, issuer: "" }), "MISSING_ISSUER"],
    [
      JSON.stringify({ ...credential, credentialSubject: "x" }),
      "MISSING_SUBJECT",
    ],
    [JSON.stringify({ ...credential, pad: "x".repeat(70_000) }), "TOO_LARGE"],
  ])("rejects %#", (text, problem) => {
    const check = checkCredentialText(text);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.problem).toBe(problem);
  });
  it("rejects deeply nested input", () => {
    const deep = `{"a":`.repeat(60) + "1" + "}".repeat(60);
    const check = checkCredentialText(deep);
    expect(check.ok).toBe(false);
  });
  it("sanitizes control, bidi and zero-width characters and bounds length", () => {
    expect(sanitizeText("a‮b\u0000c​d", 50)).toBe("abcd");
    expect(sanitizeText("x".repeat(500), 10)).toHaveLength(11);
  });
});

describe("verification result contract is strict", () => {
  it("accepts a complete result", () => {
    expect(parseVerificationResult(goodResult)?.status).toBe("active");
  });
  it.each([
    ["extra field", { ...goodResult, verified: true }],
    ["missing field", { ...goodResult, issues: undefined }],
    ["unknown enum", { ...goodResult, status: "fine" }],
    ["presenter checked", { ...goodResult, presenterIdentity: "valid" }],
    ["claims checked", { ...goodResult, claimAccuracy: "valid" }],
    [
      "bad issue code",
      { ...goodResult, issues: [{ code: "bad code", message: "x" }] },
    ],
    ["bad time", { ...goodResult, checkedAt: "yesterday" }],
    ["not an object", "ok"],
  ])("rejects %s", (_name, value) => {
    expect(parseVerificationResult(value)).toBeNull();
  });
});

describe("verify proxy", () => {
  it("returns a validated result and forwards exactly one field with the server-held token", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const runtime = {
      ...createRuntime(parseConfig(env())),
      fetchImpl: (async (url: string, init: RequestInit) => {
        seen = { url, init };
        return new Response(JSON.stringify(goodResult), { status: 200 });
      }) as unknown as typeof fetch,
    };
    const response = await handleVerify(post({ credential }), runtime);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as { result: unknown };
    expect(body.result).toEqual(goodResult);
    expect(seen?.url).toBe(
      "http://verifier.internal:8080/v1/credentials/verify",
    );
    expect(Object.keys(JSON.parse(String(seen?.init.body)))).toEqual([
      "credential",
    ]);
    expect((seen?.init.headers as Record<string, string>).authorization).toBe(
      `Bearer ${TOKEN}`,
    );
    expect(seen?.init.redirect).toBe("manual");
  });
  it("never treats a 200 with an unexpected body as a result", async () => {
    for (const body of [
      { verified: true },
      "OK",
      { ...goodResult, status: "great" },
    ]) {
      const response = await handleVerify(
        post({ credential }),
        runtimeWith(() => new Response(JSON.stringify(body), { status: 200 })),
      );
      expect(response.status).toBe(502);
      expect(
        ((await response.json()) as { error: { code: string } }).error.code,
      ).toBe("UNEXPECTED_RESPONSE");
    }
  });
  it("ignores caller-supplied endpoints, policies and extra fields", async () => {
    const runtime = runtimeWith(() => new Response(JSON.stringify(goodResult)));
    for (const extra of [
      { url: "http://evil" },
      { policyId: "x" },
      { allowedUrls: [] },
      { tenantId: "t" },
    ]) {
      const response = await handleVerify(
        post({ credential, ...extra }),
        runtime,
      );
      expect(response.status).toBe(400);
    }
  });
  it("rejects bad origins, media types and oversized bodies", async () => {
    const runtime = runtimeWith(() => new Response(JSON.stringify(goodResult)));
    expect(
      (
        await handleVerify(
          post({ credential }, { origin: "http://evil.test" }),
          runtime,
        )
      ).status,
    ).toBe(403);
    expect(
      (
        await handleVerify(
          post({ credential }, { "sec-fetch-site": "cross-site" }),
          runtime,
        )
      ).status,
    ).toBe(403);
    const noOrigin = post({ credential });
    noOrigin.headers.delete("origin");
    expect((await handleVerify(noOrigin, runtime)).status).toBe(403);
    expect(
      (
        await handleVerify(
          post({ credential }, { "content-type": "text/plain" }),
          runtime,
        )
      ).status,
    ).toBe(415);
    const big = post(
      JSON.stringify({
        credential: { ...credential, pad: "x".repeat(80_000) },
      }),
    );
    expect((await handleVerify(big, runtime)).status).toBe(413);
  });
  it("maps every upstream failure to a fixed code and never relays upstream text", async () => {
    for (const [status, code] of [
      [400, "CREDENTIAL_REJECTED"],
      [401, "SERVICE_MISCONFIGURED"],
      [403, "SERVICE_MISCONFIGURED"],
      [413, "PAYLOAD_TOO_LARGE"],
      [429, "SERVICE_BUSY"],
      [503, "SERVICE_UNAVAILABLE"],
      [504, "TIMEOUT"],
      [500, "SERVICE_UNAVAILABLE"],
      [302, "UNEXPECTED_RESPONSE"],
    ] as const) {
      expect(mapUpstreamFailure(status)).toBe(code);
      const response = await handleVerify(
        post({ credential }),
        runtimeWith(
          () =>
            new Response(
              JSON.stringify({
                error: { code: "X", message: `LEAK-${TOKEN}` },
              }),
              { status },
            ),
        ),
      );
      const text = await response.text();
      expect(text).not.toContain("LEAK");
      expect(text).not.toContain(TOKEN);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }
  });
  it("reports an unreachable verifier as unavailable, not as a result", async () => {
    const response = await handleVerify(
      post({ credential }),
      runtimeWith(() => {
        throw new TypeError("fetch failed: connect ECONNREFUSED 10.0.0.9:8080");
      }),
    );
    expect(response.status).toBe(503);
    const text = await response.text();
    expect(text).not.toContain("ECONNREFUSED");
    expect(text).not.toContain("10.0.0.9");
  });
  it("rate limits before calling the verifier", async () => {
    let calls = 0;
    const runtime = runtimeWith(
      () => {
        calls++;
        return new Response(JSON.stringify(goodResult));
      },
      { TIWIZI_WEB_RATE_LIMIT_PER_MINUTE: "2" },
    );
    const statuses = [];
    for (let i = 0; i < 4; i++)
      statuses.push((await handleVerify(post({ credential }), runtime)).status);
    expect(statuses).toEqual([200, 200, 429, 429]);
    expect(calls).toBe(2);
  });
  it("does not log credential content or the token", async () => {
    const lines: string[] = [];
    const original = console.info;
    console.info = (line: string) => lines.push(String(line));
    try {
      await handleVerify(
        post({ credential }),
        runtimeWith(() => new Response(JSON.stringify(goodResult))),
      );
    } finally {
      console.info = original;
    }
    const joined = lines.join("\n");
    expect(joined).toContain("VERIFY");
    expect(joined).not.toContain(credential.id);
    expect(joined).not.toContain(TOKEN);
  });
});

describe("origin policy", () => {
  const config = parseConfig(
    env({ TIWIZI_WEB_ALLOWED_ORIGINS: "https://verify.example.org" }),
  );
  it("allows same-host and explicitly configured origins only", () => {
    // Unconfigured deployments fall back to scheme + Host matching.
    const open = parseConfig(env());
    expect(originAllowed(post({}), open)).toBe(true);
    // Configured deployments accept ONLY the exact configured origin.
    expect(
      originAllowed(
        post(
          {},
          { origin: "https://verify.example.org", host: "internal:3000" },
        ),
        config,
      ),
    ).toBe(true);
    expect(originAllowed(post({}), config)).toBe(false);
    expect(
      originAllowed(post({}, { origin: "https://evil.example.org" }), config),
    ).toBe(false);
  });
  it("trusts x-forwarded-host only when proxy hops are configured", () => {
    // Forwarded headers never define the origin; behind a proxy the exact origin is configured.
    const request = post(
      {},
      { origin: "https://pub.example", "x-forwarded-host": "pub.example" },
    );
    expect(originAllowed(request, parseConfig(env()))).toBe(false);
    expect(originAllowed(request, config)).toBe(false);
    expect(
      originAllowed(
        request,
        parseConfig(
          env({
            TIWIZI_WEB_TRUSTED_PROXY_HOPS: "1",
            TIWIZI_WEB_ALLOWED_ORIGINS: "https://pub.example",
          }),
        ),
      ),
    ).toBe(true);
  });
});

describe("limiters", () => {
  it("fixed window resets and bounds key growth", () => {
    const limiter = new FixedWindowLimiter(1, 1000, 2);
    expect(limiter.consume("a", 0).allowed).toBe(true);
    expect(limiter.consume("a", 1).allowed).toBe(false);
    expect(limiter.consume("a", 1001).allowed).toBe(true);
    limiter.consume("b", 1002);
    expect(limiter.consume("c", 1003).allowed).toBe(true);
    expect(limiter.consume("d", 1004).allowed).toBe(false);
  });
  it("concurrency gate releases once", () => {
    const gate = new ConcurrencyGate(1);
    const release = gate.tryEnter();
    expect(release).not.toBeNull();
    expect(gate.tryEnter()).toBeNull();
    release?.();
    release?.();
    expect(gate.tryEnter()).not.toBeNull();
  });
});
