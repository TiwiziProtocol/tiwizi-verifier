// Regression tests for the v0.1 source-inspection findings (Developer Preview hardening).
// Isolated unit tests; real-browser acceptance is in e2e/.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { parseAccessGate } from "@/lib/access-gate";
import { BodyTimeoutError, BodyUnreadableError, readBounded } from "@/lib/body";
import { ConfigError, parseConfig } from "@/lib/config";
import {
  createRuntime,
  handleVerify,
  originAllowed,
} from "@/lib/verify-service";

const TOKEN = "hardening-token-0123456789abcdef";
const env = (extra: Record<string, string> = {}) => ({
  TIWIZI_VERIFIER_API_URL: "http://verifier.internal:8080",
  TIWIZI_VERIFIER_API_TOKEN: TOKEN,
  ...extra,
});
const request = (
  headers: Record<string, string>,
  url = "http://web.test/api/verify",
  body?: BodyInit,
  signal?: AbortSignal,
) =>
  new Request(url, {
    method: "POST",
    headers: {
      host: new URL(url).host,
      "sec-fetch-site": "same-origin",
      "content-type": "application/json",
      ...headers,
    },
    body: body ?? "{}",
    signal,
    // @ts-expect-error Node's fetch requires this for stream bodies.
    duplex: "half",
  });

describe("exact origin matching", () => {
  const configured = parseConfig(
    env({ TIWIZI_WEB_ALLOWED_ORIGINS: "https://verify.example.org" }),
  );
  it("rejects a different scheme for the configured host", () => {
    expect(
      originAllowed(
        request({ origin: "http://verify.example.org" }),
        configured,
      ),
    ).toBe(false);
    expect(
      originAllowed(
        request({ origin: "https://verify.example.org" }),
        configured,
      ),
    ).toBe(true);
  });
  it("rejects a different port, subdomain or trailing variants", () => {
    for (const origin of [
      "https://verify.example.org:8443",
      "https://sub.verify.example.org",
      "https://verify.example.org/",
      "https://VERIFY.example.org.evil.test",
      "null",
    ])
      expect(originAllowed(request({ origin }), configured)).toBe(false);
  });
  it("does not let the Host header satisfy a configured deployment", () => {
    expect(
      originAllowed(
        request({ origin: "http://web.test", host: "web.test" }),
        configured,
      ),
    ).toBe(false);
  });
  it("unconfigured mode requires the scheme received, not just the host", () => {
    const open = parseConfig(env());
    expect(originAllowed(request({ origin: "http://web.test" }), open)).toBe(
      true,
    );
    expect(originAllowed(request({ origin: "https://web.test" }), open)).toBe(
      false,
    );
  });
  it("rejects a missing Origin and a cross-site Sec-Fetch-Site", () => {
    expect(originAllowed(request({}), configured)).toBe(false);
    expect(
      originAllowed(
        request({
          origin: "https://verify.example.org",
          "sec-fetch-site": "cross-site",
        }),
        configured,
      ),
    ).toBe(false);
  });
  it("is enforced end to end with a distinct error code", async () => {
    const runtime = createRuntime(configured);
    const response = await handleVerify(
      request({ origin: "http://verify.example.org" }),
      runtime,
    );
    expect(response.status).toBe(403);
  });
});

describe("trusted reverse-proxy assumptions", () => {
  it("refuses to start with proxy hops but no explicit public origin", () => {
    expect(() =>
      parseConfig(env({ TIWIZI_WEB_TRUSTED_PROXY_HOPS: "1" })),
    ).toThrow(new ConfigError("TRUSTED_PROXY_REQUIRES_ALLOWED_ORIGINS"));
  });
  it("ignores X-Forwarded-Host when deciding origin, with or without hops", () => {
    const forged = request({
      origin: "https://attacker.example",
      "x-forwarded-host": "attacker.example",
    });
    expect(originAllowed(forged, parseConfig(env()))).toBe(false);
    expect(
      originAllowed(
        forged,
        parseConfig(
          env({
            TIWIZI_WEB_TRUSTED_PROXY_HOPS: "1",
            TIWIZI_WEB_ALLOWED_ORIGINS: "https://pub.example",
          }),
        ),
      ),
    ).toBe(false);
  });
  it("rate-limit key comes from the entry the trusted proxy appended", async () => {
    const config = parseConfig(
      env({
        TIWIZI_WEB_TRUSTED_PROXY_HOPS: "1",
        TIWIZI_WEB_ALLOWED_ORIGINS: "https://pub.example",
        TIWIZI_WEB_RATE_LIMIT_PER_MINUTE: "1",
      }),
    );
    const runtime = createRuntime(config);
    const send = (xff: string) =>
      handleVerify(
        request({
          origin: "https://pub.example",
          "x-forwarded-for": xff,
        }),
        runtime,
      ).then((response) => response.status);
    // A client-supplied prefix cannot change the key: only the rightmost (proxy-appended) counts.
    expect(await send("1.1.1.1, 9.9.9.9")).toBe(400);
    expect(await send("2.2.2.2, 9.9.9.9")).toBe(429);
    expect(await send("2.2.2.2, 8.8.8.8")).toBe(400);
  });
});

describe("request body ingestion deadline", () => {
  const stalled = () =>
    new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"cred'));
        // never closes: a slow-loris client
      },
    });
  it("fails a stalled body after the deadline and cancels the source", async () => {
    let cancelled = false;
    const body = new ReadableStream<Uint8Array>({
      pull: () => new Promise(() => {}),
      cancel() {
        cancelled = true;
      },
    });
    const started = Date.now();
    await expect(
      readBounded(body, null, 1024, undefined, 80),
    ).rejects.toBeInstanceOf(BodyTimeoutError);
    expect(Date.now() - started).toBeLessThan(1000);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(cancelled).toBe(true);
  });
  it("the deadline covers the whole body, not each chunk", async () => {
    const body = new ReadableStream<Uint8Array>({
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 30));
        controller.enqueue(new Uint8Array([97]));
      },
    });
    await expect(
      readBounded(body, null, 1_000_000, undefined, 150),
    ).rejects.toBeInstanceOf(BodyTimeoutError);
  });
  it("reads a prompt body within the deadline", async () => {
    const body = new Response('{"ok":1}').body;
    await expect(readBounded(body, null, 1024, undefined, 500)).resolves.toBe(
      '{"ok":1}',
    );
  });
  it("is configurable and bounded", () => {
    expect(parseConfig(env()).bodyDeadlineMs).toBe(10_000);
    expect(
      parseConfig(env({ TIWIZI_WEB_BODY_DEADLINE_MS: "2000" })).bodyDeadlineMs,
    ).toBe(2000);
    for (const bad of ["0", "499", "60001", "abc"])
      expect(() =>
        parseConfig(env({ TIWIZI_WEB_BODY_DEADLINE_MS: bad })),
      ).toThrow(ConfigError);
  });
  it("handleVerify answers 408 and frees the slot for a stalled body", async () => {
    const runtime = createRuntime(
      parseConfig(
        env({
          TIWIZI_WEB_BODY_DEADLINE_MS: "500",
          TIWIZI_WEB_MAX_CONCURRENT: "1",
        }),
      ),
    );
    const response = await handleVerify(
      request({ origin: "http://web.test" }, undefined, stalled()),
      runtime,
    );
    expect(response.status).toBe(408);
    const release = runtime.gate.tryEnter();
    expect(release).not.toBeNull();
    release?.();
  });
});

describe("cancellation interrupts blocked reads and releases slots", () => {
  it("an abort rejects a blocked read immediately", async () => {
    const controller = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      pull: () => new Promise(() => {}),
    });
    const pending = readBounded(body, null, 1024, controller.signal, 60_000);
    setTimeout(() => controller.abort(), 20);
    await expect(pending).rejects.toBeInstanceOf(BodyUnreadableError);
  });
  it("an already-aborted signal never starts reading", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      readBounded(new Response("x").body, null, 10, controller.signal),
    ).rejects.toBeInstanceOf(BodyUnreadableError);
  });
  it("handleVerify releases its concurrency slot when the client disconnects mid-body", async () => {
    const runtime = createRuntime(
      parseConfig(
        env({
          TIWIZI_WEB_MAX_CONCURRENT: "1",
          TIWIZI_WEB_BODY_DEADLINE_MS: "60000",
        }),
      ),
    );
    const controller = new AbortController();
    const body = new ReadableStream<Uint8Array>({
      pull: () => new Promise(() => {}),
    });
    const pending = handleVerify(
      request(
        { origin: "http://web.test" },
        undefined,
        body,
        controller.signal,
      ),
      runtime,
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The slot is held while the read is blocked…
    expect(runtime.gate.tryEnter()).toBeNull();
    controller.abort();
    const response = await Promise.race([
      pending,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 2000)),
    ]);
    // …and returned promptly after cancellation, long before the 60 s deadline.
    expect(response).not.toBeNull();
    const release = runtime.gate.tryEnter();
    expect(release).not.toBeNull();
    release?.();
  });
  it("cancels a blocked upstream response read", async () => {
    const runtime = {
      ...createRuntime(
        parseConfig(
          env({
            TIWIZI_WEB_UPSTREAM_TIMEOUT_MS: "1000",
            TIWIZI_WEB_MAX_CONCURRENT: "1",
          }),
        ),
      ),
      fetchImpl: (async () =>
        new Response(
          new ReadableStream({ pull: () => new Promise(() => {}) }),
          {
            status: 200,
          },
        )) as unknown as typeof fetch,
    };
    const credential = {
      "@context": ["https://www.w3.org/ns/credentials/v2"],
      id: "urn:uuid:11111111-1111-4111-8111-111111111111",
      type: ["VerifiableCredential"],
      issuer: "https://issuer.example.org/issuer",
      credentialSubject: {
        id: "urn:uuid:22222222-2222-4222-8222-222222222222",
      },
    };
    const started = Date.now();
    const response = await handleVerify(
      request(
        { origin: "http://web.test" },
        undefined,
        JSON.stringify({ credential }),
      ),
      runtime,
    );
    expect(response.status).toBe(502); // unreadable upstream is never a verification outcome
    expect(Date.now() - started).toBeLessThan(3000);
    expect(runtime.gate.tryEnter()).not.toBeNull();
  });
});

describe("access gate fails closed", () => {
  const digest = "a".repeat(64);
  it("classifies unset, valid and invalid values", () => {
    expect(parseAccessGate(undefined)).toEqual({ mode: "off" });
    expect(parseAccessGate("")).toEqual({ mode: "off" });
    expect(parseAccessGate(digest)).toEqual({ mode: "on", sha256: digest });
    for (const bad of [
      "plaintext-password",
      "A".repeat(64),
      "a".repeat(63),
      "a".repeat(65),
      " " + digest,
      digest + "\n",
      "   ",
      "g".repeat(64),
    ])
      expect(parseAccessGate(bad).mode).toBe("invalid");
  });
  it("configuration refuses an invalid gate value", () => {
    for (const bad of ["secret", "A".repeat(64), "   "])
      expect(() => parseConfig(env({ TIWIZI_WEB_ACCESS_SHA256: bad }))).toThrow(
        new ConfigError("INVALID_TIWIZI_WEB_ACCESS_SHA256"),
      );
  });
  it("the proxy answers 503, never passes through, for an invalid gate", async () => {
    const { proxy } = await import("@/proxy");
    const { NextRequest } = await import("next/server");
    const previous = process.env.TIWIZI_WEB_ACCESS_SHA256;
    try {
      process.env.TIWIZI_WEB_ACCESS_SHA256 = "not-a-digest";
      const blocked = proxy(new NextRequest("http://web.test/"));
      expect(blocked.status).toBe(503);
      expect(proxy(new NextRequest("http://web.test/api/verify")).status).toBe(
        503,
      );
      // Probes stay open so orchestrators can see the instance is unhealthy-but-alive.
      expect(proxy(new NextRequest("http://web.test/api/health")).status).toBe(
        200,
      );
      process.env.TIWIZI_WEB_ACCESS_SHA256 = digest;
      expect(proxy(new NextRequest("http://web.test/")).status).toBe(401);
      delete process.env.TIWIZI_WEB_ACCESS_SHA256;
      expect(proxy(new NextRequest("http://web.test/")).status).toBe(200);
    } finally {
      if (previous === undefined) delete process.env.TIWIZI_WEB_ACCESS_SHA256;
      else process.env.TIWIZI_WEB_ACCESS_SHA256 = previous;
    }
  });
});

describe("server-side values cannot reach the browser", () => {
  const root = join(__dirname, "..");
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? walk(path) : [path];
    });
  const sources = walk(join(root, "src")).filter((f) => /\.(ts|tsx)$/.test(f));
  const SERVER_ONLY = [
    "lib/config",
    "lib/runtime",
    "lib/verify-service",
    "lib/body",
    "lib/rate-limit",
    "lib/access-gate",
    "proxy",
  ];
  const importsOf = (text: string) =>
    [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map(
      (m) => m[1]!,
    );

  it("no client component imports a server-only module or node built-in", () => {
    const clients = sources.filter((f) =>
      /^\s*["']use client["']/.test(readFileSync(f, "utf8")),
    );
    expect(clients.length).toBeGreaterThan(0);
    for (const file of clients)
      for (const spec of importsOf(readFileSync(file, "utf8"))) {
        expect(
          spec.startsWith("node:"),
          `${relative(root, file)} -> ${spec}`,
        ).toBe(false);
        expect(
          SERVER_ONLY.some((m) => spec.endsWith(m)),
          `${relative(root, file)} -> ${spec}`,
        ).toBe(false);
      }
  });
  it("no source outside server code reads the token or gate variables", () => {
    const allowed = new Set(["lib/config.ts", "proxy.ts"]);
    for (const file of sources) {
      const rel = relative(join(root, "src"), file);
      if (allowed.has(rel)) continue;
      const text = readFileSync(file, "utf8");
      expect(text, rel).not.toMatch(
        /TIWIZI_VERIFIER_API_TOKEN|TIWIZI_WEB_ACCESS_SHA256/,
      );
    }
  });
  it("no variable is exposed to the client through NEXT_PUBLIC_ or next.config env", () => {
    const config = readFileSync(join(root, "next.config.ts"), "utf8");
    expect(config).not.toMatch(
      /\benv\s*:|publicRuntimeConfig|serverRuntimeConfig/,
    );
    for (const file of sources)
      expect(readFileSync(file, "utf8"), file).not.toMatch(/NEXT_PUBLIC_/);
  });
});
