// Runs last (alphabetical): inspects everything the earlier real runs left behind.
import { expect } from "@playwright/test";

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  credentialText,
  manifest,
  open,
  pasteAndVerify,
  result,
  test,
} from "./support";

test("no persistence, no URL leakage, no third parties, no-store", async ({
  page,
  context,
}) => {
  const requests: { url: string; method: string; body: string | null }[] = [];
  page.on("request", (r) =>
    requests.push({ url: r.url(), method: r.method(), body: r.postData() }),
  );
  const consoleProblems: string[] = [];
  page.on("console", (m) => {
    if (["error", "warning"].includes(m.type())) consoleProblems.push(m.text());
  });
  page.on("pageerror", (e) => consoleProblems.push(e.message));

  const origin = new URL(manifest.instances.main!.url).origin;
  const documentResponse = await page.goto(origin);
  expect(documentResponse?.headers()["cache-control"]).toBe("no-store");
  await page.waitForLoadState("networkidle");
  await pasteAndVerify(page, credentialText("active.json"));
  await expect(result(page)).toBeVisible();

  const ids = manifest.credentialIds.active!;
  // 1. Nothing in browser storage.
  const storage = await page.evaluate(async () => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
    cookie: document.cookie,
    idb: "databases" in indexedDB ? (await indexedDB.databases()).length : 0,
    caches: "caches" in window ? (await caches.keys()).length : 0,
    workers: (await navigator.serviceWorker?.getRegistrations?.())?.length ?? 0,
  }));
  expect(storage).toEqual({
    local: [],
    session: [],
    cookie: "",
    idb: 0,
    caches: 0,
    workers: 0,
  });
  expect(await context.cookies()).toEqual([]);

  // 2. Nothing in the URL or history.
  expect(page.url()).toBe(`${origin}/`);
  expect(page.url()).not.toContain(ids.id);

  // 3. Only same-origin requests; the credential only goes to /api/verify, in a POST body.
  for (const r of requests) expect(new URL(r.url).origin, r.url).toBe(origin);
  for (const r of requests) {
    if (!r.url.endsWith("/api/verify")) {
      expect(r.url).not.toContain(ids.id);
      expect(r.body ?? "").not.toContain(ids.id);
    }
  }
  expect(
    requests.filter((r) => r.url.endsWith("/api/verify")).map((r) => r.method),
  ).toEqual(["POST"]);

  // 4. The API response is no-store and carries no secrets; the page and its scripts hold no token.
  const apiResponse = await context.request.post(`${origin}/api/verify`, {
    headers: { origin, "sec-fetch-site": "same-origin" },
    data: { credential: JSON.parse(credentialText("active.json")) },
  });
  expect(apiResponse.headers()["cache-control"]).toBe("no-store");
  const surfaces = [await page.content(), await apiResponse.text()];
  for (const src of await page
    .locator("script[src]")
    .evaluateAll((s) => s.map((x) => (x as HTMLScriptElement).src)))
    surfaces.push(await (await context.request.get(src)).text());
  for (const token of manifest.tokens)
    for (const surface of surfaces) expect(surface).not.toContain(token);
  const headers = JSON.stringify(apiResponse.headers());
  for (const token of manifest.tokens) expect(headers).not.toContain(token);

  // 5. CSP is enforced with no violations or console problems.
  expect(documentResponse?.headers()["content-security-policy"]).toContain(
    "default-src 'none'",
  );
  expect(consoleProblems).toEqual([]);

  // 6. A reload forgets everything.
  await page.reload();
  await expect(result(page)).toHaveCount(0);
  await page.getByLabel("Paste JSON").check();
  await expect(page.getByLabel("Credential JSON")).toHaveValue("");
  void open;
});

test("no process log contains credential content, identifiers, proofs or tokens", async () => {
  const secrets: string[] = [...manifest.tokens, manifest.gatePassword];
  for (const entry of Object.values(manifest.credentialIds))
    secrets.push(entry.id, entry.subject, entry.proof);
  const logDir = manifest.dirs.logs;
  const files = readdirSync(logDir);
  expect(files.length).toBeGreaterThan(5);
  for (const file of files) {
    const text = readFileSync(join(logDir, file), "utf8");
    for (const secret of secrets)
      expect(text, `${file} leaked a secret`).not.toContain(secret);
  }
  // The independent issuer saw only GETs for public documents: never a credential.
  const requests = readFileSync(
    join(manifest.dirs.fixture, "requests.jsonl"),
    "utf8",
  )
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  expect(requests.length).toBeGreaterThan(0);
  for (const r of requests) {
    expect(r.method).toBe("GET");
    expect(r.bodyBytes).toBe(0);
    expect(JSON.stringify(r)).not.toContain("urn:uuid");
    expect(String(r.headers.authorization ?? "")).toBe("");
  }
  // The web processes log fixed event names only.
  const webLogs = files.filter((f) => f.startsWith("web-"));
  expect(webLogs.length).toBe(7);
  const verifyLines = webLogs.flatMap((f) =>
    readFileSync(join(logDir, f), "utf8")
      .split("\n")
      .filter((l) => l.includes('"event":"VERIFY"')),
  );
  expect(verifyLines.length).toBeGreaterThan(10);
  for (const line of verifyLines)
    expect(Object.keys(JSON.parse(line)).sort()).toEqual([
      "event",
      "ms",
      "outcome",
      "requestId",
    ]);
});
