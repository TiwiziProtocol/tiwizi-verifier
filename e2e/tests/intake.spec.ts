import { expect } from "@playwright/test";

import {
  credentialFile,
  credentialText,
  failure,
  manifest,
  open,
  uploadAndVerify,
  test,
} from "./support";

test.describe("intake validation", () => {
  test.beforeEach(async ({ page }) => open(page));

  for (const [file, message] of [
    ["malformed.json", "not valid JSON"],
    ["not-a-credential.json", "@context"],
    ["array.json", "single JSON object"],
    ["oversized.json", "64 KiB"],
    ["wrong-extension.txt", ".json or .jsonld"],
    ["empty.json", "Provide a credential"],
  ] as const) {
    test(`${file} is refused locally and nothing is sent`, async ({ page }) => {
      const sent: string[] = [];
      page.on("request", (request) => {
        if (request.url().includes("/api/verify")) sent.push(request.url());
      });
      await page
        .getByLabel(/Credential file/)
        .setInputFiles(credentialFile(file));
      if (file === "empty.json") {
        await expect(
          page.getByRole("button", { name: "Verify credential" }),
        ).toBeDisabled();
        return;
      }
      await expect(page.getByTestId("problem")).toContainText(message);
      await page
        .getByRole("button", { name: "Verify credential" })
        .click({ force: true })
        .catch(() => {});
      expect(sent).toEqual([]);
      await expect(page.getByTestId("result")).toHaveCount(0);
    });
  }

  test("pasted malformed and oversized JSON are refused with a message", async ({
    page,
  }) => {
    await page.getByLabel("Paste JSON").check();
    await page.getByLabel("Credential JSON").fill("{ broken");
    await page.getByRole("button", { name: "Verify credential" }).click();
    await expect(page.getByTestId("problem")).toContainText("not valid JSON");
    await page
      .getByLabel("Credential JSON")
      .fill(credentialText("oversized.json"));
    await page.getByRole("button", { name: "Verify credential" }).click();
    await expect(page.getByTestId("problem")).toContainText("64 KiB");
  });

  test("nothing is uploaded until Verify is selected", async ({ page }) => {
    const sent: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "POST") sent.push(request.url());
    });
    await page
      .getByLabel(/Credential file/)
      .setInputFiles(credentialFile("active.json"));
    await expect(
      page.getByRole("button", { name: "Verify credential" }),
    ).toBeEnabled();
    await page.waitForTimeout(500);
    expect(sent).toEqual([]);
    await uploadAndVerify(page, "active.json");
    await expect(page.getByTestId("result")).toBeVisible();
    expect(sent.length).toBe(1);
  });
});

test.describe("server endpoint hardening (direct requests)", () => {
  const base = () => manifest.instances.main!.url;
  const same = () => ({ origin: base(), "sec-fetch-site": "same-origin" });
  const body = () => ({
    credential: JSON.parse(credentialText("active.json")),
  });

  test("accepts the exact contract", async ({ request }) => {
    const response = await request.post(`${base()}/api/verify`, {
      headers: same(),
      data: body(),
    });
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toBe("no-store");
    expect(Object.keys((await response.json()) as object).sort()).toEqual([
      "requestId",
      "result",
    ]);
  });
  test("rejects cross-origin and missing-origin requests", async ({
    request,
  }) => {
    const cases: Record<string, string>[] = [
      { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      { origin: "https://evil.example" },
      {},
    ];
    for (const headers of cases) {
      const response = await request.post(`${base()}/api/verify`, {
        headers,
        data: body(),
      });
      expect(response.status()).toBe(403);
    }
  });
  test("rejects caller-supplied endpoints, policies and extra fields", async ({
    request,
  }) => {
    for (const extra of [
      { verifierUrl: "http://127.0.0.1:1" },
      { policyId: "other" },
      { token: "x" },
      { allowedUrls: ["https://evil.example"] },
    ]) {
      const response = await request.post(`${base()}/api/verify`, {
        headers: same(),
        data: { ...body(), ...extra },
      });
      expect(response.status()).toBe(400);
    }
  });
  test("rejects wrong media type, oversize bodies and wrong methods", async ({
    request,
  }) => {
    expect(
      (
        await request.post(`${base()}/api/verify`, {
          headers: { ...same(), "content-type": "text/plain" },
          data: "x",
        })
      ).status(),
    ).toBe(415);
    const big = {
      credential: { ...body().credential, padding: "x".repeat(200_000) },
    };
    expect(
      (
        await request.post(`${base()}/api/verify`, {
          headers: same(),
          data: big,
        })
      ).status(),
    ).toBe(413);
    expect((await request.get(`${base()}/api/verify`)).status()).toBe(405);
  });
  test("health is open; readiness reflects the verifier dependency", async ({
    request,
  }) => {
    expect((await request.get(`${base()}/api/health`)).status()).toBe(200);
    expect((await request.get(`${base()}/api/ready`)).status()).toBe(200);
    expect(
      (await request.get(`${manifest.instances.dead!.url}/api/ready`)).status(),
    ).toBe(503);
  });
});

void failure;
