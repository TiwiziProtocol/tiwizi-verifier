// Browser acceptance orchestrator. Starts REAL processes and then runs Playwright against them:
//   - an independent HTTPS issuer fixture (serves issuer documents and status lists, records requests)
//   - the real Tiwizi verifier API (unprivileged UID, verifier-only configuration, no issuer keys)
//   - the real web verifier (Next.js standalone build), one process per server-side configuration
// It must run as root inside an isolated network namespace where tiwizi.example.org resolves to
// 11.0.0.1 and offline.example.org is unreachable (see run-in-netns.sh / run-in-docker.sh).
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  chownSync,
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
// The verifier API, the independent HTTPS issuer fixture and the synthetic issuer helper come from
// TiwiziProtocol/tiwizi-server: the verified source snapshot vendored in vendor/tiwizi-server, extracted
// and built by scripts/prepare-server.sh (default .server/), or another checkout via TIWIZI_SERVER_ROOT.
const repoRoot = resolve(process.env.TIWIZI_SERVER_ROOT || join(webRoot, ".server"));
const unprivileged = { uid: 65534, gid: 65534 };

for (const name of ["TIWIZI_TLS_CERT", "TIWIZI_TLS_KEY", "TIWIZI_CA_CERT"])
  if (!process.env[name]) throw new Error(`${name} is required`);
if (process.platform !== "linux" || process.getuid?.() !== 0)
  throw new Error(
    "The browser acceptance run requires Linux, root, and an isolated network",
  );
if (!existsSync(join(webRoot, ".next/standalone/server.js")))
  throw new Error("Build the web verifier first (npm run build)");
if (!existsSync(join(repoRoot, "packages/api/dist/index.js")))
  throw new Error(
    "Prepare the server runtime first (bash scripts/prepare-server.sh, or set TIWIZI_SERVER_ROOT to a built tiwizi-server checkout)",
  );

const { createSyntheticIssuer } = await import(
  pathToFileURL(
    join(repoRoot, "packages/api/tests/helpers/synthetic-issuer.mjs"),
  ).href
);

const ORIGIN = "https://tiwizi.example.org";
const ISSUER = `${ORIGIN}/issuer`;
const STATUS = `${ORIGIN}/status/1`;
const STATUS_STALE = `${ORIGIN}/status/stale`;
const STATUS_ROLLBACK = `${ORIGIN}/status/rollback`;
const OFFLINE_ISSUER = "https://offline.example.org/issuer";
const OFFLINE_STATUS = "https://offline.example.org/status/1";
const OTHER_ISSUER = "https://other.example.org/issuer";

const tokens = {
  main: "synthetic-web-token-tenant-a-0001",
  offline: "synthetic-web-token-offline-0002",
};
const sha256 = (value) => createHash("sha256").update(value).digest("hex");

const work = mkdtempSync(join(tmpdir(), "web-verifier-e2e-"));
chmodSync(work, 0o755);
const dirs = Object.fromEntries(
  [
    "fixture",
    "credentials",
    "logs",
    "verifier",
    "verifier-fragile",
    "issuer-private",
  ].map((name) => {
    const dir = join(work, name);
    mkdirSync(dir, { mode: name === "issuer-private" ? 0o700 : 0o755 });
    return [name, dir];
  }),
);
chmodSync(dirs.verifier, 0o700);
chmodSync(dirs["verifier-fragile"], 0o700);

const processes = [];
function start(label, command, args, options = {}) {
  const log = join(dirs.logs, `${label}.log`);
  writeFileSync(log, "");
  const child = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    ...options,
  });
  const record = {
    label,
    pid: child.pid,
    uid: options.uid ?? 0,
    stdout: "",
    exitCode: null,
  };
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (chunk) => {
      appendFileSync(log, chunk);
      record.stdout += chunk;
    });
  child.on("close", (code, signal) => (record.exitCode = code ?? signal));
  processes.push({ child, record });
  return { child, record };
}
async function until(predicate, label, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = predicate();
    if (found) return found;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`timeout waiting for ${label}`);
}
const listeningPort = (record) => () => {
  for (const line of record.stdout.split("\n")) {
    try {
      const message = JSON.parse(line);
      if (message.event === "LISTENING") return message.port;
    } catch {
      // not JSON
    }
  }
  return null;
};

async function main() {
  // ---- Issuer side (root only): signing keys never leave this process.
  const issuerSide = await createSyntheticIssuer(ISSUER);
  const offlineSide = await createSyntheticIssuer(OFFLINE_ISSUER);
  const otherSide = await createSyntheticIssuer(OTHER_ISSUER);
  writeFileSync(
    join(dirs["issuer-private"], "signing-key.json"),
    JSON.stringify({ note: "synthetic issuer private material" }),
    { mode: 0o600 },
  );

  const now = Date.now();
  const statusDocs = {
    "status-1.json": await issuerSide.signStatusList({
      id: STATUS,
      revoked: [7],
      validFrom: new Date(now - 60_000).toISOString(),
    }),
    "status-stale.json": await issuerSide.signStatusList({
      id: STATUS_STALE,
      validFrom: new Date(now - 2 * 3_600_000).toISOString(),
      validUntil: new Date(now + 3_600_000).toISOString(),
    }),
    // The test publishes "new" then "old" under /status/rollback to demonstrate rollback rejection.
    "rollback-new.json": await issuerSide.signStatusList({
      id: STATUS_ROLLBACK,
      validFrom: new Date(now - 30_000).toISOString(),
    }),
    "rollback-old.json": await issuerSide.signStatusList({
      id: STATUS_ROLLBACK,
      validFrom: new Date(now - 120_000).toISOString(),
    }),
    "controller.json": issuerSide.controller,
  };
  for (const [file, document] of Object.entries(statusDocs))
    writeFileSync(join(dirs.fixture, file), JSON.stringify(document));
  copyFileSync(
    join(dirs.fixture, "rollback-old.json"),
    join(dirs.fixture, "rollback-live.json"),
  );
  writeFileSync(
    join(dirs.fixture, "routes.json"),
    JSON.stringify({
      "/issuer": { file: "controller.json" },
      "/status/1": { file: "status-1.json" },
      "/status/stale": { file: "status-stale.json" },
      "/status/rollback": { file: "rollback-live.json" },
    }),
  );

  // ---- Synthetic credentials, written as files exactly as a user would hold them.
  const issued = {
    active: await issuerSide.issueCredential({
      statusListCredential: STATUS,
      statusListIndex: "0",
    }),
    revoked: await issuerSide.issueCredential({
      statusListCredential: STATUS,
      statusListIndex: "7",
    }),
    rogue: await issuerSide.issueCredential({
      statusListCredential: STATUS,
      statusListIndex: "1",
      signWith: "rogue",
    }),
    stale: await issuerSide.issueCredential({
      statusListCredential: STATUS_STALE,
    }),
    rollback: await issuerSide.issueCredential({
      statusListCredential: STATUS_ROLLBACK,
    }),
    untrusted: await otherSide.issueCredential({
      statusListCredential: `${OTHER_ISSUER}/status`,
    }),
    offline: await offlineSide.issueCredential({
      statusListCredential: OFFLINE_STATUS,
    }),
  };
  issued.tampered = structuredClone(issued.active);
  issued.tampered.credentialSubject.contribution.role = "Synthetic coordinator";
  const write = (name, value) =>
    writeFileSync(
      join(dirs.credentials, name),
      typeof value === "string" ? value : JSON.stringify(value, null, 2),
    );
  write("active.json", issued.active);
  write("active.jsonld", issued.active);
  write("revoked.json", issued.revoked);
  write("tampered.json", issued.tampered);
  write("untrusted-issuer.json", issued.untrusted);
  write("rogue-key.json", issued.rogue);
  write("stale-status.json", issued.stale);
  write("rolled-back-status.json", issued.rollback);
  write("offline-issuer.json", issued.offline);
  write("malformed.json", '{"not": valid json');
  write("not-a-credential.json", { hello: "world" });
  write("array.json", [issued.active]);
  write("oversized.json", { ...issued.active, padding: "x".repeat(70_000) });
  write("wrong-extension.txt", issued.active);
  write("empty.json", "");

  // ---- Verifier side (unprivileged UID): public key history, CA bundle, rollback storage only.
  const runtime = join(work, "runtime");
  mkdirSync(runtime);
  // `cp -R` keeps the workspace symlinks in node_modules relative; Node's cpSync would rewrite them
  // to absolute paths inside the original checkout, which the unprivileged user cannot traverse.
  for (const name of ["packages", "node_modules"])
    execFileSync("cp", ["-R", join(repoRoot, name), join(runtime, name)]);
  execFileSync("chmod", ["-R", "a+rX", runtime]);
  const apiBin = join(runtime, "packages/api/bin/tiwizi-api.js");

  const writeVerifierSide = async (dir) => {
    await issuerSide.writeTrustedHistory(
      join(dir, "tenant-a-history.sqlite"),
      "tenant-a",
    );
    await offlineSide.writeTrustedHistory(
      join(dir, "tenant-offline-history.sqlite"),
      "tenant-offline",
    );
    copyFileSync(process.env.TIWIZI_CA_CERT, join(dir, "trusted-ca.pem"));
    const tenant = (tenantId, issuer, urls) => ({
      tenantId,
      policyId: `${tenantId}-policy`,
      issuers: [
        {
          issuer,
          historyPath: join(dir, `${tenantId}-history.sqlite`),
          allowedUrls: urls,
        },
      ],
      allowedOrigins: [...new Set(urls.map((url) => new URL(url).origin))],
      trustedCertificateAuthoritiesPath: join(dir, "trusted-ca.pem"),
      rollbackDirectory: join(dir, "rollback"),
      maxStatusAgeMs: 600_000,
      connectTimeoutMs: 2000,
      responseTimeoutMs: 3000,
      dnsTimeoutMs: 2000,
    });
    const key = (id, tenantId) => ({
      id,
      sha256: sha256(tokens[id]),
      tenantId,
      principalId: `${id}-web-verifier`,
      permissions: ["credentials:verify"],
    });
    const config = {
      version: 1,
      role: "verifier",
      listen: { host: "127.0.0.1", port: 0 },
      requestTimeoutMs: 15_000,
      verifyRateLimitPerMinute: 1000,
      apiKeys: [key("main", "tenant-a"), key("offline", "tenant-offline")],
      verifier: {
        tenants: [
          tenant("tenant-a", ISSUER, [
            ISSUER,
            STATUS,
            STATUS_STALE,
            STATUS_ROLLBACK,
          ]),
          tenant("tenant-offline", OFFLINE_ISSUER, [
            OFFLINE_ISSUER,
            OFFLINE_STATUS,
          ]),
        ],
      },
    };
    const configPath = join(dir, "verifier-config.json");
    writeFileSync(configPath, JSON.stringify(config, null, 2));
    execFileSync("chown", [
      "-R",
      `${unprivileged.uid}:${unprivileged.gid}`,
      dir,
    ]);
    return configPath;
  };
  const mainConfig = await writeVerifierSide(dirs.verifier);
  const fragileConfig = await writeVerifierSide(dirs["verifier-fragile"]);

  // ---- Independent HTTPS issuer.
  const fixture = start(
    "https-issuer-fixture",
    process.execPath,
    [join(repoRoot, "tests/fixtures/api-https-issuer.mjs")],
    {
      env: {
        PATH: process.env.PATH,
        TIWIZI_FIXTURE_DIR: dirs.fixture,
        TIWIZI_TLS_CERT: process.env.TIWIZI_TLS_CERT,
        TIWIZI_TLS_KEY: process.env.TIWIZI_TLS_KEY,
      },
    },
  );
  await until(
    () => fixture.record.stdout.includes("API_HTTPS_FIXTURE_READY"),
    "https fixture",
  );

  // ---- Real verifier API processes (verifier-only role; they can read no issuer private data).
  const startApi = async (label, configPath, cwd) => {
    const api = start(
      label,
      process.execPath,
      [apiBin, "--config", configPath],
      {
        cwd,
        ...unprivileged,
        env: { PATH: process.env.PATH },
      },
    );
    const port = await until(listeningPort(api.record), label);
    return { ...api, port };
  };
  const api = await startApi("verifier-api", mainConfig, dirs.verifier);
  const fragile = await startApi(
    "verifier-api-fragile",
    fragileConfig,
    dirs["verifier-fragile"],
  );

  // ---- Real web verifier processes: identical build, different server-side configuration.
  const webDir = join(work, "web");
  cpSync(join(webRoot, ".next/standalone"), webDir, { recursive: true });
  cpSync(join(webRoot, ".next/static"), join(webDir, ".next/static"), {
    recursive: true,
  });
  copyFileSync(
    join(webRoot, "server-entry.mjs"),
    join(webDir, "server-entry.mjs"),
  );
  execFileSync("chmod", ["-R", "a+rX", webDir]);
  const deadPort = 9; // discard port: nothing listens
  const gate = { user: "operator", password: "synthetic-gate-passphrase" };
  const instancesSpec = {
    main: { api: api.port, token: tokens.main },
    offline: { api: api.port, token: tokens.offline },
    wrongtoken: { api: api.port, token: "synthetic-web-token-WRONG-0003" },
    dead: { api: deadPort, token: tokens.main },
    fragile: { api: fragile.port, token: tokens.main },
    limited: {
      api: api.port,
      token: tokens.main,
      extra: { TIWIZI_WEB_RATE_LIMIT_PER_MINUTE: "3" },
    },
    gated: {
      api: api.port,
      token: tokens.main,
      extra: {
        TIWIZI_WEB_ACCESS_SHA256: sha256(`${gate.user}:${gate.password}`),
      },
    },
  };
  const instances = {};
  let nextPort = 4100;
  for (const [name, spec] of Object.entries(instancesSpec)) {
    const port = nextPort++;
    const proc = start(
      `web-${name}`,
      process.execPath,
      [join(webDir, "server-entry.mjs")],
      {
        cwd: webDir,
        ...unprivileged,
        env: {
          PATH: process.env.PATH,
          NODE_ENV: "production",
          PORT: String(port),
          HOSTNAME: "127.0.0.1",
          NEXT_TELEMETRY_DISABLED: "1",
          TIWIZI_VERIFIER_API_URL: `http://127.0.0.1:${spec.api}`,
          TIWIZI_VERIFIER_API_TOKEN: spec.token,
          // Shared instances serve many tests per minute; "limited" overrides this on purpose.
          TIWIZI_WEB_RATE_LIMIT_PER_MINUTE: "1000",
          ...spec.extra,
        },
      },
    );
    await until(
      () => /Ready in|Local:|started server/i.test(proc.record.stdout),
      `web-${name}`,
    );
    instances[name] = { url: `http://127.0.0.1:${port}`, pid: proc.record.pid };
  }
  instances.gated.credentials = gate;
  instances.fragile.apiPid = fragile.record.pid;

  const manifest = {
    work,
    instances,
    dirs,
    tokens: [
      ...new Set([...Object.values(tokens), "synthetic-web-token-WRONG-0003"]),
    ],
    gatePassword: gate.password,
    credentialIds: Object.fromEntries(
      Object.entries(issued).map(([name, credential]) => [
        name,
        {
          id: credential.id,
          subject: credential.credentialSubject.id,
          proof: credential.proof.proofValue,
        },
      ]),
    ),
    processes: processes.map(({ record }) => ({
      label: record.label,
      pid: record.pid,
      uid: record.uid,
    })),
  };
  const manifestPath = join(work, "manifest.json");
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));
  chownSync(manifestPath, 0, 0);
  console.log(
    JSON.stringify({
      event: "ACCEPTANCE_ENVIRONMENT_READY",
      manifestPath,
      processes: manifest.processes,
    }),
  );

  const playwright = spawn(
    process.execPath,
    [
      join(webRoot, "node_modules/@playwright/test/cli.js"),
      "test",
      ...process.argv.slice(2),
    ],
    {
      cwd: webRoot,
      stdio: "inherit",
      env: {
        ...process.env,
        E2E_MANIFEST: manifestPath,
        CI: process.env.CI ?? "1",
      },
    },
  );
  return new Promise((resolveExit) =>
    playwright.on("close", (code) => resolveExit(code ?? 1)),
  );
}

let status = 1;
try {
  status = await main();
} catch (error) {
  console.error(
    `E2E_SETUP_FAILED: ${error instanceof Error ? error.message : String(error)}`,
  );
  // Setup diagnostics: process output is synthetic-only (fixed event names, no credential data).
  for (const { record } of processes)
    console.error(
      `--- ${record.label} (pid ${record.pid}, exit ${record.exitCode}) ---\n${record.stdout.slice(-2000)}`,
    );
} finally {
  for (const { child, record } of processes) {
    if (record.exitCode === null) child.kill("SIGTERM");
  }
  await new Promise((r) => setTimeout(r, 1000));
  // Every process must stop cleanly on SIGTERM (graceful shutdown is part of acceptance).
  const unclean = processes.filter(({ record }) => record.exitCode !== 0);
  if (unclean.length > 0) {
    console.error(
      `E2E_UNCLEAN_SHUTDOWN: ${unclean.map(({ record }) => `${record.label}=${record.exitCode}`).join(", ")}`,
    );
    if (status === 0) status = 1;
  }
  // Evidence of clean shutdown / unexpected exits, for the assurance report.
  console.log(
    JSON.stringify({
      event: "ACCEPTANCE_PROCESS_SUMMARY",
      processes: processes.map(({ record }) => ({
        label: record.label,
        pid: record.pid,
        uid: record.uid,
        exitCode: record.exitCode,
      })),
    }),
  );
}
process.exit(status);
