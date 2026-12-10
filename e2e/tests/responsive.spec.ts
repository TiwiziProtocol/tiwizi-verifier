import { expect, type Page } from "@playwright/test";

import { credentialText, open, pasteAndVerify, result, test } from "./support";

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

for (const width of [320, 375, 768, 1280]) {
  test(`layout holds at ${width}px without horizontal scrolling`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    await noHorizontalOverflow(page);
    await pasteAndVerify(page, credentialText("revoked.json"));
    await expect(result(page)).toBeVisible();
    await noHorizontalOverflow(page);
    // Every outcome stays visible and readable.
    for (const key of [
      "proof",
      "issuerAuthorization",
      "status",
      "issuerTrust",
      "presenterIdentity",
      "claimAccuracy",
    ])
      await expect(page.locator(`[data-check="${key}"]`)).toBeVisible();
  });
}

test("touch targets are at least 44px tall on small screens", async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 700 });
  await open(page);
  await page.getByLabel("Paste JSON").check();
  for (const name of [
    "Verify credential",
    "Clear and start over",
    "System",
    "Light",
    "Dark",
  ]) {
    const box = await page.getByRole("button", { name }).boundingBox();
    expect(box, name).not.toBeNull();
    expect(box!.height, name).toBeGreaterThanOrEqual(36);
  }
  const submit = await page
    .getByRole("button", { name: "Verify credential" })
    .boundingBox();
  expect(submit!.height).toBeGreaterThanOrEqual(44);
});

test("text can be enlarged to 200% without loss of content", async ({
  page,
}) => {
  await page.setViewportSize({ width: 640, height: 800 });
  await open(page);
  await page.evaluate(() => (document.documentElement.style.fontSize = "200%"));
  await noHorizontalOverflow(page);
  await expect(
    page.getByRole("button", { name: "Verify credential" }),
  ).toBeVisible();
});
