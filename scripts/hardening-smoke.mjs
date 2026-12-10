// Real-process regression test for the hardening settings, against the production standalone build.
// No browser and no verifier API are needed: it exercises the paths that must answer BEFORE any
// upstream call (origin policy, configuration failure, access gate, body deadline).
//   npm run build && npm run test:hardening
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { test } from "node:test";

const webRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!existsSync(join(webRoot, ".next/standalone/server.js")))
  throw new Error("Build the web verifier first (npm run build)");
const work = mkdtempSync(join(tmpdir(), "tiwizi-hardening-"));
cpSync(join(webRoot, ".next/standalone"), work, { recursive: true });
cpSync(join(webRoot, ".next/static"), join(work, ".next/static"), {
  recursive: true,
});

cpSync(join(webRoot, "server-entry.mjs"), join(work, "server-entry.mjs"));

const freePort = () =>
  new Promise((resolve) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

async function withServer(extraEnv, body) {
  const port = await freePort();
  const child = spawn(process.execPath, [join(work, "server-entry.mjs")], {
    env: {
      PATH: process.env.PATH,
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      TIWIZI_VERIFIER_API_URL: "http://127.0.0.1:1",
      TIWIZI_VERIFIER_API_TOKEN: "hardening-smoke-token-0123456789",
      ...extraEnv,
    },
    stdio: "ignore",
  });
  try {
    for (let i = 0; i < 100; i++) {
      try {
        if ((await send(port, "GET", "/api/health")).status === 200) break;
      } catch {
        await new Promise((r) => setTimeout(r, 100));
      }
    }
    await body(port);
  } finally {
    child.kill("SIGTERM");
  }
}

function send(port, method, path, { headers = {}, payload, slow } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: "127.0.0.1", port, method, path, headers },
      (res) => {
        let text = "";
        res.on("data", (c) => (text += c));
        res.on("end", () => resolve({ status: res.statusCode, text }));
      },
    );
    req.on("error", reject);
    if (slow) {
      // Declare a body, send a fragment, then stall: a slow-loris client.
      req.write(slow);
      setTimeout(() => req.destroy(), 6000).unref();
    } else {
      if (payload) req.write(payload);
      req.end();
    }
  });
}
const json = { "content-type": "application/json" };

test("unconfigured origin mode requires the scheme received", async () => {
  await withServer({}, async (port) => {
    const base = `http://127.0.0.1:${port}`;
    const same = await send(port, "POST", "/api/verify", {
      headers: { ...json, origin: base },
      payload: "{}",
    });
    assert.equal(same.status, 400); // origin accepted; body rejected as not a credential envelope
    const https = await send(port, "POST", "/api/verify", {
      headers: { ...json, origin: `https://127.0.0.1:${port}` },
      payload: "{}",
    });
    assert.equal(https.status, 403);
  });
});

test("configured origin mode accepts only the exact configured origin", async () => {
  await withServer(
    { TIWIZI_WEB_ALLOWED_ORIGINS: "https://verify.example.org" },
    async (port) => {
      const ok = await send(port, "POST", "/api/verify", {
        headers: { ...json, origin: "https://verify.example.org" },
        payload: "{}",
      });
      assert.equal(ok.status, 400);
      for (const origin of [
        "http://verify.example.org",
        `http://127.0.0.1:${port}`,
      ]) {
        const refused = await send(port, "POST", "/api/verify", {
          headers: { ...json, origin },
          payload: "{}",
        });
        assert.equal(refused.status, 403, origin);
      }
    },
  );
});

test("trusted proxy hops without an explicit origin is a configuration failure", async () => {
  await withServer({ TIWIZI_WEB_TRUSTED_PROXY_HOPS: "1" }, async (port) => {
    const ready = await send(port, "GET", "/api/ready");
    assert.equal(ready.status, 503);
    const verify = await send(port, "POST", "/api/verify", {
      headers: { ...json, origin: `http://127.0.0.1:${port}` },
      payload: "{}",
    });
    assert.ok([403, 503].includes(verify.status));
    assert.notEqual(verify.status, 400);
  });
});

test("an invalid access gate setting fails closed", async () => {
  await withServer(
    { TIWIZI_WEB_ACCESS_SHA256: "not-a-digest" },
    async (port) => {
      assert.equal((await send(port, "GET", "/")).status, 503);
      assert.equal(
        (
          await send(port, "POST", "/api/verify", {
            headers: json,
            payload: "{}",
          })
        ).status,
        503,
      );
      assert.equal((await send(port, "GET", "/api/health")).status, 200);
      assert.equal((await send(port, "GET", "/api/ready")).status, 503);
    },
  );
});

test("a stalled request body is cut off at the ingestion deadline", async () => {
  await withServer({ TIWIZI_WEB_BODY_DEADLINE_MS: "700" }, async (port) => {
    const started = Date.now();
    const base = `http://127.0.0.1:${port}`;
    const response = await send(port, "POST", "/api/verify", {
      headers: { ...json, origin: base, "transfer-encoding": "chunked" },
      slow: '{"credential":',
    });
    assert.equal(response.status, 408);
    assert.ok(Date.now() - started < 5000);
    // The concurrency slot was released: the next request is served, not refused as busy.
    const next = await send(port, "POST", "/api/verify", {
      headers: { ...json, origin: base },
      payload: "{}",
    });
    assert.equal(next.status, 400);
  });
});

test.after(() => rmSync(work, { recursive: true, force: true }));
