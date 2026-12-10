// Verifies that server-side secrets and server-only identifiers cannot appear in anything the
// browser can download. Run after `next build` with canary secrets present in the build
// environment:
//   TIWIZI_VERIFIER_API_TOKEN=<canary> TIWIZI_WEB_ACCESS_SHA256=<canary> npm run build
//   TIWIZI_VERIFIER_API_TOKEN=<canary> TIWIZI_WEB_ACCESS_SHA256=<canary> npm run check:bundles
// The canaries must be set so the scan can prove their absence; the script fails if they are not.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const canaries = [
  process.env.TIWIZI_VERIFIER_API_TOKEN,
  process.env.TIWIZI_WEB_ACCESS_SHA256,
].filter(Boolean);
if (canaries.length !== 2) {
  console.error("check-bundles: set both canary environment variables");
  process.exit(2);
}
// Names and symbols that exist only in server code.
const forbidden = [
  "TIWIZI_VERIFIER_API_TOKEN",
  "TIWIZI_WEB_ACCESS_SHA256",
  "TIWIZI_VERIFIER_API_URL",
  "verifierToken",
  "accessCredentialSha256",
  "credentials:verify",
  "/v1/credentials/verify",
  "timingSafeEqual",
];

const walk = (dir) =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });

// Everything under .next/static is served to browsers; prerendered HTML is too.
const served = [
  ...walk(join(root, ".next", "static")),
  ...walk(join(root, ".next", "server", "app")).filter((f) =>
    f.endsWith(".html"),
  ),
];
const scripts = served.filter((f) => f.endsWith(".js"));
if (scripts.length === 0) {
  console.error("check-bundles: no browser bundles found; run `next build`");
  process.exit(2);
}

const problems = [];
for (const file of served) {
  const text = readFileSync(file, "utf8");
  for (const needle of [...canaries, ...forbidden])
    if (text.includes(needle))
      problems.push(
        `${file.slice(root.length + 1)} contains ${
          canaries.includes(needle) ? "a canary secret" : JSON.stringify(needle)
        }`,
      );
}
if (problems.length) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log(
  `check-bundles: ${served.length} browser-served files (${scripts.length} scripts) contain no server secrets or server-only identifiers`,
);
