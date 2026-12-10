import { expect } from "@playwright/test";

import {
  credentialFile,
  failure,
  manifest,
  open,
  pasteAndVerify,
  credentialText,
  result,
  uploadAndVerify,
  test,
} from "./support";

test.describe("dependency and service failures", () => {
  test("verifier unreachable: unavailable state, never a result", async ({
    page,
  }) => {
    await open(page, "dead");
    await uploadAndVerify(page, "active.json");
    await expect(failure(page)).toBeVisible();
    await expect(failure(page)).toHaveAttribute(
      "data-code",
      "SERVICE_UNAVAILABLE",
    );
    await expect(failure(page)).toContainText("currently unavailable");
    await expect(failure(page)).toContainText("not processed");
    await expect(result(page)).toHaveCount(0);
    const text = await page.locator("body").innerText();
    expect(text).not.toMatch(/ECONNREFUSED|127\.0\.0\.1|fetch failed/);
  });

  test("verifier stopped after use: becomes unavailable (real process killed)", async ({
    page,
  }) => {
    await open(page, "fragile");
    await uploadAndVerify(page, "active.json");
    await expect(result(page)).toBeVisible();
    process.kill(manifest.instances.fragile!.apiPid!, "SIGTERM");
    await page.waitForTimeout(1000);
    await page.getByRole("button", { name: "Verify again" }).click();
    await expect(failure(page)).toBeVisible();
    await expect(failure(page)).toHaveAttribute(
      "data-code",
      "SERVICE_UNAVAILABLE",
    );
    await expect(result(page)).toHaveCount(0);
  });

  test("wrong server-side token: misconfiguration message with no secret or upstream text", async ({
    page,
  }) => {
    await open(page, "wrongtoken");
    await uploadAndVerify(page, "active.json");
    await expect(failure(page)).toHaveAttribute(
      "data-code",
      "SERVICE_MISCONFIGURED",
    );
    await expect(failure(page)).toContainText("not configured correctly");
    const text = await page.content();
    for (const token of manifest.tokens) expect(text).not.toContain(token);
    expect(text).not.toMatch(/UNAUTHORIZED|Bearer/);
  });

  test("browser offline: network error state", async ({ page, context }) => {
    await open(page);
    await page
      .getByLabel(/Credential file/)
      .setInputFiles(credentialFile("active.json"));
    await context.setOffline(true);
    await page.getByRole("button", { name: "Verify credential" }).click();
    await expect(failure(page)).toHaveAttribute("data-code", "NETWORK");
    await context.setOffline(false);
    await expect(result(page)).toHaveCount(0);
  });

  test("loading state is announced and can be cancelled", async ({ page }) => {
    await open(page);
    await page.route("**/api/verify", async (route) => {
      // Delay only: the real server still produces the real response (nothing is fabricated).
      await new Promise((r) => setTimeout(r, 1500));
      await route.continue();
    });
    await page
      .getByLabel(/Credential file/)
      .setInputFiles(credentialFile("active.json"));
    await page.getByRole("button", { name: "Verify credential" }).click();
    await expect(
      page.getByRole("button", { name: "Verifying…" }),
    ).toBeDisabled();
    await expect(page.locator(".status-line")).toContainText("Verifying");
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(failure(page)).toHaveAttribute("data-code", "CANCELLED");
    await expect(result(page)).toHaveCount(0);
  });

  test("rate limit: the server-side limiter protects the verifier token", async ({
    page,
  }) => {
    await open(page, "limited");
    await page.getByLabel("Paste JSON").check();
    await page
      .getByLabel("Credential JSON")
      .fill(credentialText("active.json"));
    for (let i = 0; i < 3; i++) {
      await page.getByRole("button", { name: "Verify credential" }).click();
      await expect(result(page)).toBeVisible();
    }
    await page.getByRole("button", { name: "Verify again" }).click();
    await expect(failure(page)).toHaveAttribute("data-code", "RATE_LIMITED");
    await expect(failure(page)).toContainText("retry in about");
    await expect(result(page)).toHaveCount(0);
  });

  test("access gate: unauthenticated requests are refused, valid credentials work", async ({
    browser,
    request,
  }) => {
    const gated = manifest.instances.gated!;
    expect((await request.get(gated.url)).status()).toBe(401);
    expect(
      (
        await request.post(`${gated.url}/api/verify`, {
          headers: { origin: gated.url },
          data: {},
        })
      ).status(),
    ).toBe(401);
    expect((await request.get(`${gated.url}/api/health`)).status()).toBe(200);
    const context = await browser.newContext({
      httpCredentials: {
        username: gated.credentials!.user,
        password: gated.credentials!.password,
      },
    });
    const page = await context.newPage();
    await open(page, "gated");
    await pasteAndVerify(page, credentialText("active.json"));
    await expect(result(page)).toBeVisible();
    await context.close();
  });
});
