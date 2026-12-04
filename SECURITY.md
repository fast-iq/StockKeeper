# Security Policy

## Reporting a Vulnerability

If you found a security issue in StockKeeper, please report it privately —
do not open a public issue.

- GitHub private vulnerability report:
  <https://github.com/fast-iq/StockKeeper/security/advisories/new>
- E-mail: fire-burn@yandex.ru (PGP available on request)

We aim to acknowledge reports within 7 days and to ship a fix or a written
assessment within 30 days.

## Scope

- The web application (`artifacts/inventory-app`), the API server
  (`artifacts/api-server`), and the deployment tooling (`deploy/`).
- Authentication/session handling, data-transfer (import/export), the
  source-search proxy (SSRF surface) and the Android wrapper (Capacitor).

## Out of scope

- The mockup sandbox (`artifacts/mockup-sandbox`) — design-time tool, never
  deployed.
- Findings that require physical access to a victim's already-unlocked
  device.

## Known hardening baseline

Server-side guards (SSRF guard with per-hop re-validation, owner-scoped
queries, session regeneration, strict CSP/ZAP-clean headers) are tracked as
invariants in [AGENTS.md](./AGENTS.md); CI gates include CodeQL, gitleaks,
OpenSSF Scorecard and Trivy image scanning with a CRITICAL/HIGH publish
block.
