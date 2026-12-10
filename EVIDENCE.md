# Engineering evidence — tiwizi-verifier

Share of the **507** internal engineering test executions recorded at the accepted source commit
(`d174bb5`):

| Suite                                  | Command / CI job                                  | Executions |
| -------------------------------------- | ------------------------------------------------- | ---------: |
| Unit tests                             | `npm run test:unit` (`web-verifier`)              |         70 |
| Real-process hardening (production build) | `npm run test:hardening` (`web-verifier`)      |          5 |
| Real-browser acceptance                | `e2e/run-acceptance.sh` in a namespace (`web-verifier`) |   61 |
| **Total here**                         |                                                   |    **136** |

Separately (as before, not part of the 507): the web image check and the **31-check** integrated web
quickstart (`web-verifier-deployment` job), which runs the `tiwizi-server` reference deployment from the
vendored snapshot with this repository's web verifier image.

## Changes made for the split

| File                                   | Change                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `e2e/run.mjs`                          | The server root is `TIWIZI_SERVER_ROOT` or `.server/` (the verified tiwizi-server snapshot) instead of the monorepo root; one error message updated |
| `e2e/run-acceptance.sh`, `e2e/run-in-docker.sh`, `e2e/in-container.sh` | Paths for the standalone layout (`/repo/e2e` instead of `/repo/web/verifier/e2e`) |
| `eslint.config.mjs`, `.gitignore`, `.dockerignore` | Ignore `.server/` and `vendor/`                                            |
| `scripts/prepare-server.sh`, `scripts/extract-snapshot.mjs`, `scripts/verify-vendor.mjs` | New: verified server snapshot handling |
| `docs/WEB_VERIFIER.md`, `docs/WEB_VERIFIER_SECURITY.md` | Paths and links for the new layout                                      |

No test assertion was changed and nothing was replaced by a mock: the acceptance suite still drives a
real browser against real verifier, issuer-fixture and web-verifier processes.

Limits: synthetic data only; Node 24 only; no independent security audit or penetration test.
