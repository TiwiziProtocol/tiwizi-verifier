# Web Verifier — security notes

Scope: the web verifier v0.1 (`tiwizi-verifier`), private synthetic preview. These are the controls implemented and tested,
not a certification. No compliance, audit or production-readiness claim is made; independent security
review remains a blocked gate.

## Assets and boundaries

| Asset                                     | Where it lives                                    | Exposure                                        |
| ----------------------------------------- | ------------------------------------------------- | ----------------------------------------------- |
| Verifier API token (`credentials:verify`) | Server env or mounted file only                   | Never in responses, bundles, logs or HTML       |
| Submitted credential                      | Browser memory → web server memory → verifier API | Not stored; not logged; not in URLs             |
| Trust policy, key history, rollback store | Verifier API only                                 | Not readable, selectable or overridable by user |
| Issuer signing keys / admin credentials   | Issuer only                                       | Not present in the web image, volumes or env    |

## Controls

**No caller control over the verifier.** The browser may send exactly `{ "credential": object }`. Any other field, a different
verifier URL, policy, token or CA is rejected (`400`) or ignored; endpoint and token come only from operator configuration, which is
validated strictly (origin-only HTTP(S) URL, printable bounded token, no credentials in the URL).

**Server-side token.** The token is read from the environment or a mounted file on the server and attached to the upstream request.
Tests assert it is absent from the HTML, every script bundle, API responses and headers, and all process logs.

**Abuse protection.** Same-origin enforcement on `POST /api/verify` (`Sec-Fetch-Site` and `Origin` must match the host or an
operator-allowed origin) blocks cross-site use of the token; JSON-only media type; streaming body limit of 66,560 bytes (credential
≤ 65,536); structural schema check; fixed-window rate limit (default 30/min, keyed globally unless trusted proxy hops are
configured); concurrency gate (default 8); upstream timeout (default 20 s); upstream response size cap; redirects are never followed.
An optional HTTP Basic gate (`TIWIZI_WEB_ACCESS_SHA256`, constant-time compare of a digest) protects deployments that must not be
open to anyone who can reach the port. Basic auth is a minimal control; for real deployments prefer a reverse proxy or SSO in front.

**Strict result handling.** The upstream `200` body must match the documented contract exactly. Unknown fields, unknown enum values or
a claim that presenter identity or contribution accuracy was checked produce `UNEXPECTED_RESPONSE`. No upstream error text is relayed:
non-2xx answers map to a fixed code and a fixed message (`SERVICE_UNAVAILABLE`, `TIMEOUT`, `RATE_LIMITED`, …). Displayed strings are
React-escaped text, stripped of control, zero-width and bidi-override characters, and length-bounded.

**Headers.** Every response: `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
`Referrer-Policy: no-referrer`, `Cross-Origin-Opener-Policy`/`Resource-Policy: same-origin`, a restrictive `Permissions-Policy`, and a
per-request-nonce CSP (`default-src 'none'`; scripts only `'self'` + nonce + `strict-dynamic`; `connect-src 'self'`; `frame-ancestors 'none'`;
`form-action 'self'`; `base-uri 'none'`). Acceptance asserts the page runs with zero console/CSP errors.

**Privacy.** No cookies, `localStorage`, `sessionStorage`, IndexedDB, Cache Storage or service workers; the URL never carries data; a reload
forgets everything; the only network traffic is same-origin. The credential reaches the web server only in a POST body. Server logs contain
fixed fields only (`event`, `requestId`, `outcome`, `ms`) and acceptance asserts no process log (web, verifier API, issuer fixture) contains a
credential ID, subject ID, proof value or token. The independent issuer fixture is asserted to have received only unauthenticated GETs of public
documents. The theme override is intentionally kept in memory to avoid any browser storage.

**Container.** Non-root UID 10002, read-only root filesystem, all capabilities dropped, `no-new-privileges`, tmpfs `/tmp`, init process,
signal handling for prompt shutdown, base image pinned by digest, `npm ci` from lockfile with scripts disabled. The image holds no token, key,
credential or issuer code (checked by `scripts/image-check.sh`). In Compose the web service gets its own volume with only the verifier token and
public CA, and the acceptance check fails if any issuer volume is mounted.

## Residual risks and non-goals

- A malicious or compromised web server could read credentials it processes (as could the verifier API); the disclosure on the page says so. Operate the server you trust.
- Anyone who can reach an **ungated** deployment can use the verifier token's `credentials:verify` permission through this app (rate-limited). Gate it, or keep it on a private network.
- In-memory limits do not coordinate across multiple instances; a shared limiter is future work.
- Basic-auth credentials travel in headers: use TLS in front. The app itself serves plain HTTP; TLS termination is the operator's.
- The browser tab could be inspected by software on the user's device; the page cannot defend that.
- Dependency hygiene: `npm audit --omit=dev` is run in CI (0 high or critical required); Next.js and React are third-party code under their own licenses.
- Not covered: DoS at network scale, WAF, authentication of end users, audit logging, penetration testing, accessibility review by assistive-technology users, localization other than English.

## Hardening added for the Developer Preview preparation (2026-12-09)

Closes the remaining source-inspection findings; each has regression tests in `unit/hardening.test.ts` (unit tests 46 to 70). This is still not an audit.

| Finding                                       | Control                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origin matching ignored scheme                | Configured deployments accept only an exact `Origin` match (scheme, host, port); unconfigured mode also requires the received scheme. Host and `X-Forwarded-Host` never satisfy a configured deployment                                                                                                                                                                         |
| Trusted-proxy assumptions implicit            | `TIWIZI_WEB_TRUSTED_PROXY_HOPS` > 0 requires `TIWIZI_WEB_ALLOWED_ORIGINS` (`TRUSTED_PROXY_REQUIRES_ALLOWED_ORIGINS`); assumptions documented in `WEB_VERIFIER.md`                                                                                                                                                                                                               |
| No body ingestion deadline                    | `TIWIZI_WEB_BODY_DEADLINE_MS` (default 10 s), total, `408 REQUEST_TIMEOUT`. Enforced twice: by the route handler, and by Node's `requestTimeout` set in `server-entry.mjs` — Next.js can buffer a body before the handler runs, so the handler deadline alone never fired in the production server (found and fixed by `npm run test:hardening`; the Node 408 has no JSON body) |
| Blocked reads not interruptible               | Every read races the deadline and the request signal; the source is cancelled and the concurrency slot released in `finally`                                                                                                                                                                                                                                                    |
| Access gate failed open on a malformed digest | Invalid value: configuration error and `503` from the proxy for all but the probes                                                                                                                                                                                                                                                                                              |
| Server credentials in browser bundles         | `npm run check:bundles` canary scan of browser-served files, plus import-graph unit tests; `next.config.ts` exposes no `env`                                                                                                                                                                                                                                                    |
