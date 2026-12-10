// Captures documentation screenshots from the REAL application against REAL verification results.
import { expect } from "@playwright/test";

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  credentialFile,
  credentialText,
  failure,
  open,
  pasteAndVerify,
  result,
  uploadAndVerify,
  test,
} from "./support";

const dir = process.env.E2E_SCREENSHOT_DIR;

for (const scheme of ["light", "dark"] as const) {
  test(`screenshots (${scheme})`, async ({ page, browser }, info) => {
    test.skip(!dir, "E2E_SCREENSHOT_DIR not set");
    mkdirSync(dir!, { recursive: true });
    const name = (state: string) =>
      join(dir!, `${info.project.name}-${scheme}-${state}.png`);
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    await page.screenshot({ path: name("start"), fullPage: true });

    await page
      .getByLabel(/Credential file/)
      .setInputFiles(credentialFile("active.json"));
    await page.getByRole("button", { name: "Verify credential" }).click();
    await expect(result(page)).toBeVisible();
    await page.screenshot({ path: name("result-active"), fullPage: true });

    await page.getByRole("button", { name: "Clear and start over" }).click();
    await pasteAndVerify(page, credentialText("revoked.json"));
    await expect(result(page)).toBeVisible();
    await page.screenshot({ path: name("result-revoked"), fullPage: true });

    await page.getByRole("button", { name: "Clear and start over" }).click();
    await page.getByLabel("Paste JSON").check();
    await page.getByLabel("Credential JSON").fill("{ broken");
    await page.getByRole("button", { name: "Verify credential" }).click();
    await expect(page.getByTestId("problem")).toBeVisible();
    await page.screenshot({ path: name("invalid-input"), fullPage: true });

    // Real unavailable-service state: this instance's verifier endpoint has no listener.
    const page2 = await browser.newPage({
      colorScheme: scheme,
      viewport: page.viewportSize()!,
    });
    await open(page2, "dead");
    await uploadAndVerify(page2, "active.json");
    await expect(failure(page2)).toBeVisible();
    await page2.screenshot({
      path: name("service-unavailable"),
      fullPage: true,
    });
    await page2.close();
  });
}
