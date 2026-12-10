# Tiwizi Web Verifier v0.1

A small, independently deployable web application that lets a person check one Tiwizi Protocol
credential in a browser. It is a **client of the existing verification API** and nothing else: it
contains no cryptography, no issuer code, no key material and no trust decisions.

Status: experimental Developer Preview (v0.1.0-alpha.1), synthetic data only. No production deployment,
npm publication or compliance claim. The production-readiness gates are not met (see the
[release policy](https://github.com/TiwiziProtocol/governance/blob/main/policies/RELEASE_POLICY.md)).

## What it does

1. The user uploads a `.json` / `.jsonld` file (or pastes JSON). Input is bounded to 64 KiB and
   checked structurally in the browser (object, `@context`, `type` including `VerifiableCredential`,
   `issuer`, `credentialSubject`). The file is read locally; nothing is sent until **Verify credential**.
2. The browser sends `{ "credential": … }` to the web app's own `/api/verify`.
3. The web app's server validates the request again (origin, media type, size, schema, rate,
   concurrency) and forwards exactly that credential, with a **server-held** bearer token, to the
   verifier API configured by the operator.
4. The verifier API's answer is accepted only if it matches the documented contract exactly. The UI
   then shows six independent outcomes, the verifier's issues, the policy ID and the check time.

![Result, desktop](screenshots/desktop-light-result-active.png)

## Outcomes shown (never merged into one verdict)

| Outcome               | States                                  | Meaning                                                            |
| --------------------- | --------------------------------------- | ------------------------------------------------------------------ |
| Cryptographic proof   | valid · invalid · unknown · not checked | Data Integrity proof against the key the verifier resolved         |
| Issuer authorization  | valid · invalid · unknown · not checked | Key authorized by the issuer controller and active in the history  |
| Credential status     | active · revoked · unknown              | From a fresh, signed, non-rolled-back status list                  |
| Issuer trust (policy) | trusted · untrusted                     | Issuer is on this verifier's authorized-issuer list — nothing more |
| Presenter identity    | not checked                             | Never established by this system                                   |
| Contribution accuracy | not checked                             | Never established by this system                                   |

There is no "verified" badge. HTTP 200 is only an envelope: a response that does not match the
contract (extra/missing fields, unknown enum values, a "presenter checked" claim, …) is shown as
"No verification result", never as a pass. Failures to process (verifier down, timeout, rate limit,
misconfiguration) are a separate **"No verification result"** state with fixed, sanitized text.

## Architecture

```
Browser ──POST /api/verify {credential}──▶ Web Verifier (Next.js, server-side)
                                              │  Authorization: Bearer <server-held token>
                                              ▼
                                  Tiwizi verifier API  (existing, verifier-only role)
                                              │  HTTPS, trusted CAs, pinned key history, rollback store
                                              ▼
                                  Issuer documents and status lists (public)
```

- Source: this repository (own lockfile). It imports nothing from the SDK or server packages and talks
  to the server only through the documented HTTP API, so the cryptographic core is untouched and there is
  no duplicate cryptography.
- Everything that decides trust lives in the **verifier API's** configuration: authorized issuers,
  trusted key history, CA bundle, allowed URLs, freshness and rollback storage. The web app has no
  trust policy of its own and cannot be told one by a caller.

## Configuration (operator environment only)

| Variable                              | Required | Meaning                                                                                                                       |
| ------------------------------------- | -------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `TIWIZI_VERIFIER_API_URL`             | yes      | Origin of the verifier API (`http(s)://host:port`; no credentials, path or query)                                             |
| `TIWIZI_VERIFIER_API_TOKEN` / `_FILE` | yes      | Bearer token with only `credentials:verify`. Prefer `_FILE` (mounted secret). Never both                                      |
| `NODE_EXTRA_CA_CERTS`                 | if HTTPS | Path to the CA bundle that signs the verifier's TLS certificate                                                               |
| `TIWIZI_WEB_UPSTREAM_TIMEOUT_MS`      | no       | Default 20000                                                                                                                 |
| `TIWIZI_WEB_BODY_DEADLINE_MS`         | no       | Total deadline for receiving the request body. Default 10000, range 500–60000                                                 |
| `TIWIZI_WEB_RATE_LIMIT_PER_MINUTE`    | no       | Default 30 per client key (see below)                                                                                         |
| `TIWIZI_WEB_MAX_CONCURRENT`           | no       | Default 8 in-flight verifications                                                                                             |
| `TIWIZI_WEB_TRUSTED_PROXY_HOPS`       | no       | Default 0. Number of trusted reverse proxies for `X-Forwarded-For` rate-limit keys. **Requires `TIWIZI_WEB_ALLOWED_ORIGINS`** |
| `TIWIZI_WEB_ALLOWED_ORIGINS`          | no       | Comma-separated exact origins (scheme + host + port). When set, only these are accepted                                       |
| `TIWIZI_WEB_ACCESS_SHA256`            | no       | SHA-256 hex of `user:password`; enables an HTTP Basic access gate on everything but health                                    |

### Origin matching and reverse proxies

- **Configured** (`TIWIZI_WEB_ALLOWED_ORIGINS` set): the `Origin` header must equal one configured origin exactly, including scheme and port. `Host` and `X-Forwarded-Host` are never consulted. `http://verify.example.org` does not match a configured `https://verify.example.org`.
- **Unconfigured** (default, local use): the origin's scheme must equal the scheme the server received the request on and its host must equal `Host`. Behind TLS termination this refuses browser requests by design; configure the public origin instead.
- `X-Forwarded-Host` is never used to decide the origin. `TIWIZI_WEB_TRUSTED_PROXY_HOPS` greater than 0 without `TIWIZI_WEB_ALLOWED_ORIGINS` is a configuration error (`TRUSTED_PROXY_REQUIRES_ALLOWED_ORIGINS`).
- Trusted-proxy assumptions the operator must satisfy: the proxy terminates TLS, overwrites (not appends to) client-supplied `X-Forwarded-For`, sets `Host`, and is the only network path to the app. The rightmost `hops` entry of `X-Forwarded-For` is the rate-limit key; a missing entry falls back to the single global bucket.

### Body deadline, cancellation and access gate

- The request body must arrive completely within `TIWIZI_WEB_BODY_DEADLINE_MS` (a total deadline, not per chunk); otherwise `408 REQUEST_TIMEOUT` and the source stream is cancelled.
- A client disconnect or timeout interrupts a blocked body or upstream read immediately and releases the concurrency slot.
- The access gate fails closed: a set but invalid `TIWIZI_WEB_ACCESS_SHA256` (not 64 lowercase hex characters) makes every route except `/api/health` and `/api/ready` answer `503`, and `/api/ready` reports misconfiguration.
- `npm run check:bundles` (after `next build` with canary secrets in the environment) scans every browser-served file for the canaries and server-only identifiers; unit tests also check that no client component imports server modules.

Invalid configuration fails closed: `/api/ready` answers 503 and verification answers
`SERVICE_MISCONFIGURED`; logs carry a fixed code, never a value. With `TIWIZI_WEB_TRUSTED_PROXY_HOPS=0`
there is a single global rate-limit bucket, which protects the token even when client addresses are
unknown.

## Run it

Local, with real processes (needs Docker; reproduces the CI acceptance run):

```bash
bash scripts/prepare-server.sh            # verified tiwizi-server snapshot -> .server/ (installed, built)
npm ci --ignore-scripts && npm run build
./e2e/run-in-docker.sh                     # real browser, real verifier, real HTTPS issuer
```

Docker Compose reference (verifier-only infrastructure; uses the existing reference deployment):

```bash
# from the prepared server runtime; the web verifier image is built from this repository
TIWIZI_WEB_VERIFIER_CONTEXT="$PWD" WEB=1 bash .server/deploy/quickstart.sh   # 31 checks (KEEP=1 to leave it up)
TIWIZI_WEB_VERIFIER_CONTEXT="$PWD" docker compose -f .server/deploy/compose.yaml -p tiwizi-quickstart --profile web up -d --wait web-verifier
# open http://127.0.0.1:3000
```

The `web` profile adds one service, `web-verifier`: its own image (this repository's `Dockerfile`, Node 24
pinned by digest, `npm ci` from the lockfile, non-root UID 10002), read-only root filesystem, all
capabilities dropped, a health/readiness check on `/api/ready`, and a `web-config` volume holding
**only** the verifier-scoped token and the public CA certificate. It mounts no issuer volume, needs no
issuer administration credential and no signing key, and talks to the verifier over HTTPS. It binds to
loopback; put a TLS-terminating reverse proxy in front for anything beyond local use. A verifier-only
site can run the same image with its own `TIWIZI_VERIFIER_API_URL`; nothing requires a central Tiwizi
service.

## Trust policy

The words **Trusted** / **Untrusted** mean "on / not on the authorized-issuer list of the verifier this
deployment is configured to use" — nothing about the issuer's honesty, legal status or the truth of
any claim. To change who is trusted, change the verifier API's tenant policy and key history (see
[API_REFERENCE.md](https://github.com/TiwiziProtocol/tiwizi-server/blob/main/docs/API_REFERENCE.md) and [OPERATOR_GUIDE.md](https://github.com/TiwiziProtocol/tiwizi-server/blob/main/docs/OPERATOR_GUIDE.md)); the web app follows.
Untrusted issuers are answered without any network request to them. Existing HTTPS resolution
restrictions, status freshness and **rollback protection are enforced by the verifier API and are not
reimplemented or weakened here**; a rolled-back or stale status list appears as `unknown` with
`STATUS_ROLLBACK` / `STATUS_STALE`.

## Data processing

- The credential is processed in memory in three places: the browser tab, this web server, and the
  configured verifier API. The web app writes no files, databases, cookies, storage or logs containing
  it, and keeps nothing after the response.
- The verifier API keeps only per-policy status-list rollback observations (a digest and timestamp),
  not credentials. How the verifier's operator handles requests is outside this application; the UI
  states that the credential is sent to the configured verifier.
- Server logs hold only `{event, requestId, outcome, ms}`. No analytics, no third-party scripts, fonts
  or services; the page makes only same-origin requests.

Details: [WEB_VERIFIER_SECURITY.md](WEB_VERIFIER_SECURITY.md).

## Internationalization and brand

English only. All strings are in `src/i18n/en.ts`; to add French or Arabic add a typed catalog, register it
in `src/i18n/index.ts` and set `dir: "rtl"` for Arabic. Components use logical CSS properties and a
`lang`/`dir` on `<html>`, so no layout changes are expected. The brand is a text wordmark
("Tiwizi Protocol" and ⵜⵉⵡⵉⵣⵉ, tagged `lang="zgh"`) rendered with system fonts; a Tifinagh-capable system
font is needed to display it. Light/dark follows the system setting, with an in-memory override that is
deliberately not persisted.

## Limitations

- Single credential per check; no batch, no QR or URL resolution, no fetching of any URL.
- No presenter authentication, selective disclosure or claim checking (displayed as "not checked").
- One web instance keeps its rate-limit counters in memory (per process, not shared).
- The web app trusts whatever verifier endpoint the operator configures, over plain HTTP if configured
  so; use HTTPS and a CA bundle for anything but a loopback or private network.
- No server-rendered result pages, accounts, history or audit trail.
- Not independently security-reviewed, accessibility-audited by people, or load-tested.
