import { defineConfig, devices } from "@playwright/test";

// Real-browser acceptance. Every test talks to real processes started by e2e/run.mjs (HTTPS issuer
// fixture, verifier API, web verifier). Nothing in e2e/tests mocks a network response.
export default defineConfig({
  testDir: "e2e/tests",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [["list"], ["json", { outputFile: "test-results/report.json" }]],
  outputDir: "test-results",
  use: {
    trace: "off",
    video: "off",
    screenshot: "off",
    launchOptions: {
      // The acceptance harness runs as root inside a disposable network namespace/container,
      // where Chromium's sandbox cannot start. Test infrastructure only; never used by the product.
      args: ["--no-sandbox", "--disable-dev-shm-usage"],
    },
  },
  projects: [
    {
      name: "desktop",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1280, height: 800 },
      },
    },
    {
      name: "mobile",
      use: { ...devices["Pixel 7"] },
      testMatch: /(responsive|a11y|screenshots)\.spec\.ts/,
    },
  ],
});
