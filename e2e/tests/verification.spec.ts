// Real credentials, real verifier API, real HTTPS issuer. Each outcome is asserted independently.
import { expect } from "@playwright/test";

import {
  fixtureRequestCount,
  issueCodes,
  manifest,
  credentialText,
  open,
  outcome,
  outcomeState,
  pasteAndVerify,
  publishStatus,
  result,
  uploadAndVerify,
  test,
} from "./support";

test.describe("verification outcomes", () => {
  test.beforeEach(async ({ page }) => open(page));

  test("authentic active credential (file upload)", async ({ page }) => {
    await uploadAndVerify(page, "active.json");
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "proof")).toBe("valid");
    expect(await outcomeState(page, "issuerAuthorization")).toBe("valid");
    expect(await outcomeState(page, "status")).toBe("active");
    expect(await outcomeState(page, "issuerTrust")).toBe("trusted");
    expect(await outcomeState(page, "presenterIdentity")).toBe("not_checked");
    expect(await outcomeState(page, "claimAccuracy")).toBe("not_checked");
    await expect(page.getByTestId("no-issues")).toBeVisible();
    await expect(result(page).locator("time")).toHaveAttribute(
      "datetime",
      /^\d{4}-\d\d-\d\dT/,
    );
    await expect(result(page)).toContainText("tenant-a-policy");
    await expect(result(page)).toContainText(
      "do not confirm that the described contribution is accurate",
    );
    // No universal verdict anywhere in the result.
    const text = (await result(page).innerText()).toLowerCase();
    for (const banned of [
      "verified",
      "authentic",
      "genuine",
      "certified",
      "approved",
    ])
      expect(text, `result must not say "${banned}"`).not.toContain(banned);
    // What was submitted is shown as a claim, not as a verified fact.
    await result(page).getByText("Credential as submitted").click();
    await expect(result(page)).toContainText(manifest.credentialIds.active!.id);
  });

  test("authentic active credential (.jsonld upload)", async ({ page }) => {
    await uploadAndVerify(page, "active.jsonld");
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "status")).toBe("active");
  });

  test("authentic active credential (pasted JSON)", async ({ page }) => {
    await pasteAndVerify(page, credentialText("active.json"));
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "proof")).toBe("valid");
    expect(await outcomeState(page, "status")).toBe("active");
  });

  test("revoked credential keeps a valid proof but reports revoked", async ({
    page,
  }) => {
    await uploadAndVerify(page, "revoked.json");
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "proof")).toBe("valid");
    expect(await outcomeState(page, "status")).toBe("revoked");
    await expect(outcome(page, "status")).toContainText("Revoked");
    expect(await outcomeState(page, "issuerTrust")).toBe("trusted");
  });

  test("tampered credential does not verify", async ({ page }) => {
    await uploadAndVerify(page, "tampered.json");
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "proof")).not.toBe("valid");
    expect(await issueCodes(page)).toContain("PROOF_INVALID");
    await expect(outcome(page, "proof")).toContainText("Unknown");
  });

  test("untrusted issuer is untrusted and triggers no network requests", async ({
    page,
  }) => {
    const before = fixtureRequestCount();
    await uploadAndVerify(page, "untrusted-issuer.json");
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "issuerTrust")).toBe("untrusted");
    expect(await issueCodes(page)).toContain("ISSUER_NOT_TRUSTED");
    expect(await outcomeState(page, "status")).not.toBe("active");
    expect(fixtureRequestCount()).toBe(before);
  });

  test("key not active in the trusted history is rejected", async ({
    page,
  }) => {
    await uploadAndVerify(page, "rogue-key.json");
    await expect(result(page)).toBeVisible();
    expect(await issueCodes(page)).toContain("KEY_NOT_ACTIVE");
    expect(await outcomeState(page, "issuerAuthorization")).not.toBe("valid");
  });

  test("stale status list yields unknown status, never active", async ({
    page,
  }) => {
    await uploadAndVerify(page, "stale-status.json");
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "status")).toBe("unknown");
    expect(await issueCodes(page)).toContain("STATUS_STALE");
  });

  test("rolled-back status list is rejected after a newer one was observed", async ({
    page,
  }) => {
    // First the issuer publishes the newer list and the verifier records it.
    publishStatus("rollback-new.json", "rollback-live.json");
    await uploadAndVerify(page, "rolled-back-status.json");
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "status")).toBe("active");
    // Then an older (still validly signed) list is served: it must not be accepted.
    publishStatus("rollback-old.json", "rollback-live.json");
    await page.getByRole("button", { name: "Verify again" }).click();
    await expect(page.getByTestId("issues")).toBeVisible();
    expect(await outcomeState(page, "status")).toBe("unknown");
    expect(await issueCodes(page)).toContain("STATUS_ROLLBACK");
  });

  test("issuer that is unreachable is reported as a dependency problem, not a pass", async ({
    page,
  }) => {
    await open(page, "offline");
    await uploadAndVerify(page, "offline-issuer.json");
    await expect(result(page)).toBeVisible();
    expect(await outcomeState(page, "proof")).not.toBe("valid");
    expect(await outcomeState(page, "status")).not.toBe("active");
    expect((await issueCodes(page)).length).toBeGreaterThan(0);
  });

  test("clear and start over removes the credential and the result", async ({
    page,
  }) => {
    await pasteAndVerify(page, credentialText("active.json"));
    await expect(result(page)).toBeVisible();
    await page.getByRole("button", { name: "Clear and start over" }).click();
    await expect(result(page)).toHaveCount(0);
    await expect(page.getByLabel("Credential JSON")).toHaveValue("");
    await expect(
      page.getByRole("button", { name: "Verify credential" }),
    ).toBeDisabled();
  });
});
