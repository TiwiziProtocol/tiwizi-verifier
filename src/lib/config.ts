// Server-controlled configuration. Everything comes from the operator's environment (or a mounted
// secret file); no request parameter, header or body field can change the verifier endpoint, token
// or any limit. This module is server-only: it is never imported by client components.
import { readFileSync } from "node:fs";
import { parseAccessGate } from "./access-gate";

type Env = Readonly<Record<string, string | undefined>>;

export interface WebConfig {
  readonly verifierBaseUrl: string;
  readonly verifierToken: string;
  readonly upstreamTimeoutMs: number;
  readonly bodyDeadlineMs: number;
  readonly rateLimitPerMinute: number;
  readonly maxConcurrent: number;
  readonly trustedProxyHops: number;
  readonly allowedOrigins: readonly string[];
  readonly accessCredentialSha256: string | null;
}

export class ConfigError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function integer(
  env: Env,
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = env[name];
  if (raw === undefined || raw === "") return fallback;
  if (!/^\d{1,9}$/.test(raw)) throw new ConfigError(`INVALID_${name}`);
  const value = Number(raw);
  if (value < min || value > max) throw new ConfigError(`INVALID_${name}`);
  return value;
}

function secret(env: Env, name: string): string {
  const direct = env[name];
  const file = env[`${name}_FILE`];
  if (direct && file) throw new ConfigError(`AMBIGUOUS_${name}`);
  let value = direct;
  if (file) {
    try {
      value = readFileSync(file, "utf8").replace(/\r?\n$/, "");
    } catch {
      throw new ConfigError(`UNREADABLE_${name}_FILE`);
    }
  }
  if (!value) throw new ConfigError(`MISSING_${name}`);
  // Printable, no whitespace: a bearer token must never smuggle header syntax.
  if (!/^[\x21-\x7e]{16,512}$/.test(value))
    throw new ConfigError(`INVALID_${name}`);
  return value;
}

export function parseConfig(env: Env): WebConfig {
  const rawUrl = env.TIWIZI_VERIFIER_API_URL;
  if (!rawUrl) throw new ConfigError("MISSING_TIWIZI_VERIFIER_API_URL");
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new ConfigError("INVALID_TIWIZI_VERIFIER_API_URL");
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== "/" && url.pathname !== "")
  )
    throw new ConfigError("INVALID_TIWIZI_VERIFIER_API_URL");

  const origins = (env.TIWIZI_WEB_ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      let origin: URL;
      try {
        origin = new URL(value);
      } catch {
        throw new ConfigError("INVALID_TIWIZI_WEB_ALLOWED_ORIGINS");
      }
      if (origin.origin !== value)
        throw new ConfigError("INVALID_TIWIZI_WEB_ALLOWED_ORIGINS");
      return origin.origin;
    });

  const gate = parseAccessGate(env.TIWIZI_WEB_ACCESS_SHA256);
  if (gate.mode === "invalid")
    throw new ConfigError("INVALID_TIWIZI_WEB_ACCESS_SHA256");

  // Forwarded headers are attacker-controlled unless a trusted proxy overwrites them. Behind a
  // proxy the operator must therefore name the exact public origin(s); the Host and
  // X-Forwarded-Host headers are never used to decide what "same origin" means in that mode.
  const trustedProxyHops = integer(
    env,
    "TIWIZI_WEB_TRUSTED_PROXY_HOPS",
    0,
    0,
    8,
  );
  if (trustedProxyHops > 0 && origins.length === 0)
    throw new ConfigError("TRUSTED_PROXY_REQUIRES_ALLOWED_ORIGINS");

  return {
    verifierBaseUrl: url.origin,
    verifierToken: secret(env, "TIWIZI_VERIFIER_API_TOKEN"),
    upstreamTimeoutMs: integer(
      env,
      "TIWIZI_WEB_UPSTREAM_TIMEOUT_MS",
      20_000,
      1000,
      60_000,
    ),
    bodyDeadlineMs: integer(
      env,
      "TIWIZI_WEB_BODY_DEADLINE_MS",
      10_000,
      500,
      60_000,
    ),
    rateLimitPerMinute: integer(
      env,
      "TIWIZI_WEB_RATE_LIMIT_PER_MINUTE",
      30,
      1,
      10_000,
    ),
    maxConcurrent: integer(env, "TIWIZI_WEB_MAX_CONCURRENT", 8, 1, 256),
    trustedProxyHops,
    allowedOrigins: origins,
    accessCredentialSha256: gate.mode === "on" ? gate.sha256 : null,
  };
}

let cached: WebConfig | undefined;
/** Parsed once per process. Throws ConfigError (a fixed code, never a value) when invalid. */
export function getConfig(): WebConfig {
  cached ??= parseConfig(process.env);
  return cached;
}
