import { expect, test as base, type Page } from "@playwright/test";
import { copyFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";

export interface Manifest {
  work: string;
  instances: Record<
    string,
    {
      url: string;
      pid: number;
      apiPid?: number;
      credentials?: { user: string; password: string };
    }
  >;
  dirs: Record<
    "fixture" | "credentials" | "logs" | "verifier" | "issuer-private",
    string
  >;
  tokens: string[];
  gatePassword: string;
  credentialIds: Record<string, { id: string; subject: string; proof: string }>;
}

export const manifest: Manifest = JSON.parse(
  readFileSync(process.env.E2E_MANIFEST ?? "", "utf8"),
);
export const credentialFile = (name: string) =>
  join(manifest.dirs.credentials, name);
export const credentialText = (name: string) =>
  readFileSync(credentialFile(name), "utf8");

export function fixtureRequestCount(): number {
  const file = join(manifest.dirs.fixture, "requests.jsonl");
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8").split("\n").filter(Boolean).length;
}
export function publishStatus(from: string, to: string) {
  copyFileSync(
    join(manifest.dirs.fixture, from),
    join(manifest.dirs.fixture, to),
  );
}

export async function open(page: Page, instance = "main") {
  const response = await page.goto(manifest.instances[instance]!.url);
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { level: 1, name: "Credential verifier" }),
  ).toBeVisible();
  // Hydration: the submit button only reacts once React is attached; wait for the file input to be live.
  await page.waitForLoadState("networkidle");
}

export async function uploadAndVerify(page: Page, name: string) {
  await page.getByLabel(/Credential file/).setInputFiles(credentialFile(name));
  await page.getByRole("button", { name: "Verify credential" }).click();
}

export async function pasteAndVerify(page: Page, text: string) {
  await page.getByLabel("Paste JSON").check();
  await page.getByLabel("Credential JSON").fill(text);
  await page.getByRole("button", { name: "Verify credential" }).click();
}

export const result = (page: Page) => page.getByTestId("result");
export const outcome = (page: Page, key: string) =>
  page.locator(`[data-check="${key}"]`);
export async function outcomeState(page: Page, key: string): Promise<string> {
  return (await outcome(page, key).getAttribute("data-state")) ?? "";
}
export async function issueCodes(page: Page): Promise<string[]> {
  return page
    .locator('[data-testid="issues"] li')
    .evaluateAll((items) =>
      items.map((i) => i.getAttribute("data-code") ?? ""),
    );
}
export const failure = (page: Page) => page.getByTestId("failure");

/**
 * `test` with an automatic diagnostics fixture: when a test fails it prints the API statuses seen and
 * the visible page text (synthetic UI text only), so CI failures are explainable from the log alone.
 */
export const test = base.extend<{ diagnostics: void }>({
  diagnostics: [
    async ({ page }, use, testInfo) => {
      const responses: string[] = [];
      page.on("response", (response) => {
        if (response.url().includes("/api/"))
          responses.push(
            `${response.status()} ${new URL(response.url()).pathname}`,
          );
      });
      await use();
      if (testInfo.status !== testInfo.expectedStatus) {
        const text = await page
          .locator("body")
          .innerText()
          .catch(() => "(page unavailable)");
        console.log(
          `DIAGNOSTICS [${testInfo.project.name}] ${testInfo.title}\n  api: ${responses.join(", ") || "(none)"}\n  url: ${page.url()}\n  text: ${text.replace(/\s+/g, " ").slice(0, 900)}`,
        );
      }
    },
    { auto: true },
  ],
});
