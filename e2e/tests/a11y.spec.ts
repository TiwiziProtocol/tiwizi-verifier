import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

import { credentialText, open, pasteAndVerify, result, test } from "./support";

async function axe(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    results.violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`,
    ),
  ).toEqual([]);
}

for (const scheme of ["light", "dark"] as const) {
  test.describe(`accessibility (${scheme})`, () => {
    test.use({ colorScheme: scheme });

    test("idle page has no axe violations", async ({ page }) => {
      await open(page);
      await axe(page);
    });
    test("result and error states have no axe violations", async ({ page }) => {
      await open(page);
      await pasteAndVerify(page, credentialText("revoked.json"));
      await expect(result(page)).toBeVisible();
      await axe(page);
      await page.getByRole("button", { name: "Clear and start over" }).click();
      await page.getByLabel("Paste JSON").check();
      await page.getByLabel("Credential JSON").fill("{ broken");
      await page.getByRole("button", { name: "Verify credential" }).click();
      await expect(page.getByTestId("problem")).toBeVisible();
      await axe(page);
    });
  });
}

test("keyboard only: complete a verification and use every control", async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== "chromium");
  await open(page);
  const active = () =>
    page.evaluate(
      () =>
        document.activeElement?.textContent?.trim() ||
        document.activeElement?.getAttribute("aria-label") ||
        document.activeElement?.tagName,
    );

  // The first Tab stop is the skip link, and it works.
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Skip to content" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator("main")).toBeFocused();

  // Radio groups follow native semantics: Tab enters the group on the checked option and the arrow
  // keys move within it.
  for (let i = 0; i < 12; i++) {
    if (
      await page
        .getByLabel("Upload a file")
        .evaluate((el) => el === document.activeElement)
    )
      break;
    await page.keyboard.press("Tab");
  }
  await expect(page.getByLabel("Upload a file")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByLabel("Paste JSON")).toBeChecked();
  await expect(page.getByLabel("Paste JSON")).toBeFocused();

  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Credential JSON")).toBeFocused();
  await page.keyboard.insertText(credentialText("active.json"));
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("button", { name: "Verify credential" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");

  // Focus moves to the result so screen-reader and keyboard users land on it.
  await expect(result(page)).toBeFocused();
  expect(await active()).toContain("Verification result");

  // Focus indicators are visible.
  await page.keyboard.press("Tab");
  const outline = await page.evaluate(() => {
    const style = getComputedStyle(document.activeElement!);
    return { style: style.outlineStyle, width: parseFloat(style.outlineWidth) };
  });
  expect(outline.style).not.toBe("none");
  expect(outline.width).toBeGreaterThanOrEqual(2);

  // Theme control works from the keyboard and is exposed as a pressed state.
  await page.getByRole("button", { name: "Dark" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Dark" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  // Start over by keyboard.
  await page.getByRole("button", { name: "Clear and start over" }).focus();
  await page.keyboard.press("Enter");
  await expect(result(page)).toHaveCount(0);
});

test("document structure: language, direction, landmarks, headings", async ({
  page,
}) => {
  await open(page);
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("html")).toHaveAttribute("dir", "ltr");
  await expect(page.getByRole("banner")).toBeVisible();
  await expect(page.getByRole("main")).toBeVisible();
  await expect(page.getByRole("contentinfo")).toBeVisible();
  await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
  await expect(page.locator('[lang="zgh"]')).toHaveText("ⵜⵉⵡⵉⵣⵉ");
  await expect(page.getByText("Tiwizi Protocol").first()).toBeVisible();
});
