# Tiwizi Protocol — Web Verifier

Open standards and infrastructure for verifiable volunteering and human contributions. ⵜⵉⵡⵉⵣⵉ — Founded in Morocco. Built for the world.

> **Status: v0.1.0-alpha.1 — Public Developer Preview (experimental).** Not suitable for production
> credentials, real personal data, regulated deployments or operational reliance. No independent security
> audit, legal production approval or independent interoperability verification has been completed. Use
> synthetic data and keys only.
>
> **Licence:** Apache-2.0. Copyright 2026 Jawad Benhammou. Path-level SPDX identifiers are in `REUSE.toml`;
> third-party material keeps its own licence (`THIRD_PARTY_NOTICES.md`). The licences grant no rights in
> the Tiwizi Protocol names or logos.

**Where this fits.** A browser front end for the verification API of tiwizi-server. Its tests run real server processes from a verified source snapshot of tiwizi-server. Repository directory: [TiwiziProtocol](https://github.com/TiwiziProtocol).

A browser client (Next.js) of the Tiwizi verification API. A person drops a credential file; the server
side of this app forwards it to a configured **verifier API** (from `tiwizi-server`) with a
verifier-scoped token and shows the independent outcomes — proof, issuer authorization, status, issuer
trust — never a single universal "verified" flag. The app holds no keys and no trust policy, and imports
no SDK or server code: it depends only on the server's documented HTTP API.

Documentation: [`docs/WEB_VERIFIER.md`](docs/WEB_VERIFIER.md) (configuration, deployment) and
[`docs/WEB_VERIFIER_SECURITY.md`](docs/WEB_VERIFIER_SECURITY.md) (controls and their tests).

## Build and test

```bash
npm ci --ignore-scripts
npm run typecheck && npm run lint
npm run test:unit          # 70 unit tests
npm run build              # production build
npm run check:bundles      # server secrets never reach browser-served files
npm run test:hardening     # 5 real-process hardening checks against the production build
npm audit --omit=dev --audit-level=high
```

## Acceptance against the real server

The browser acceptance suite (61 tests) and the integrated web quickstart (31 checks) run real
`tiwizi-server` processes. They use a **verified source snapshot** of `tiwizi-server` vendored in
[`vendor/tiwizi-server/`](vendor/tiwizi-server/): `PROVENANCE.json` pins the server commit, its git tree
and the archive digest. `scripts/prepare-server.sh` checks the digest, extracts the archive, proves the
files hash to the pinned git tree, verifies the server's own vendored SDK tarballs, then installs and
builds it in `.server/`:

```bash
bash scripts/prepare-server.sh
./e2e/run-in-docker.sh                                   # 61 real-browser tests, isolated network
TIWIZI_WEB_VERIFIER_CONTEXT="$PWD" WEB=1 bash .server/deploy/quickstart.sh   # 31 checks (24 + 7 web)
```

Set `TIWIZI_SERVER_ROOT` to use another built `tiwizi-server` checkout instead of the snapshot.

Evidence and counts: [`EVIDENCE.md`](EVIDENCE.md).

## Provenance

Migrated as a clean snapshot (no development history) from the private Tiwizi development repository at
the accepted commit `d174bb56089ff102783b912cf54e697c0190cf6a` (`web/verifier/` there; screenshots from
`docs/web-verifier/`). Application source (`src/`), unit tests and Dockerfile are unchanged.

## Known limitations

- Not deployed anywhere; run it locally.
- Verification results depend entirely on the server's trust and status configuration.
- Accessibility is checked with axe in automated tests only; no manual accessibility audit.

The project-wide list is in [KNOWN_LIMITATIONS.md](https://github.com/TiwiziProtocol/governance/blob/main/KNOWN_LIMITATIONS.md).

## Contributing

Contributions to software are made under the Developer Certificate of Origin 1.1 (`git commit -s`). External
pull requests are not accepted yet, until a Code of Conduct contact is designated and the specification patent
commitment is approved; issues and discussions are welcome. See [`CONTRIBUTING.md`](CONTRIBUTING.md) and the [governance repository](https://github.com/TiwiziProtocol/governance).

## Security

Report vulnerabilities privately through GitHub private vulnerability reporting (the repository's
**Security** tab), never in a public issue. See [`SECURITY.md`](SECURITY.md).

## Licence

Apache-2.0. Copyright 2026 Jawad Benhammou. See [`LICENSE`](LICENSE), [`NOTICE`](NOTICE)
and [`REUSE.toml`](REUSE.toml) for path-level SPDX identifiers. Third-party material keeps its own licence:
[`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md). Names and logos are covered by the
[trademark policy](https://github.com/TiwiziProtocol/governance/blob/main/policies/TRADEMARK_POLICY.md), not by these licences.
