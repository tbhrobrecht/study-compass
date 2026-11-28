# Backend milestone delivery

This is the original implementation record. The user subsequently committed/pushed it as `1d612c6`. See [production readiness](production-readiness.md) for the current audit, additional fixes, fourth migration, release gates and manual hosted status.

Implemented locally on `feature/backend-auth-sync`, based on main at `a2b24d8c4450f1eb80ff819810e4ba0dea24df85`. No commit, push, merge or deployment was performed. The live GitHub Pages release is unchanged. The isolated local Supabase stack was used for real integration tests; no personal CSV material was uploaded.

## Delivered behaviour

1. **Functionality:** optional email accounts, account settings, persistent login, verification requests, password reset/update, logout and account deletion; sync covers subjects, lectures, decks, cards, MCQs, bookmarks, active/completed sessions, attempts, recall ratings and preferences. Progress and exam summaries derive from history. Guest practice and CSV import remain available without cloud configuration.
2. **Database:** three ordered PostgreSQL migrations define eight domain tables plus session/item membership and idempotency receipts. Owner-scoped primary/foreign keys, canonical item uniqueness, sequence indexes, RLS, server versions and strict payload/score validation protect integrity. Account deletion cascades cloud data.
3. **Authentication:** Supabase Auth handles password verification and email links, using persisted SDK sessions and PKCE. Cached account data opens without waiting for a successful network validation. Invalidated sessions return to guest mode. Logout immediately clears local tokens and revokes the old storage scope, including other tabs.
4. **Sync:** IndexedDB remains primary. Library writes and durable outbox operations commit together. Ordered uploads, version checks, idempotency receipts, staged incremental downloads, retry backoff and leases handle concurrency and interruption. Conflicts expose both versions; independent attempts survive concurrent study. Acknowledgements cannot discard newer local edits.
5. **Migration/recovery:** first download precedes an explicit guest merge preview. Canonical duplicate items and original attempt IDs prevent duplicate progress. Conflicting immutable content/history can be copied with rewritten references; repeated copied restores recognise existing copies. The original guest database is retained privately for its account, while subsequent guest mode uses a fresh database. A migration is marked cloud-confirmed only after successful sync with no pending work or conflicts. Authenticated backup restore uses the same reviewed merge.
6. **Security:** ownership comes exclusively from `auth.uid()`. Browser roles cannot directly write domain tables. Cross-owner references and anonymous access are rejected. Only public keys enter Vite. The deletion function validates the bearer token and current password before using its server-only administrative credential. React renders imported text without untrusted HTML. Offline caches and tokens are not encrypted against browser-profile access.

## Validation

Automated checks exercise the original study/CSV/backup workflows and the new account boundaries. The local database suite uses real Supabase Auth, PostgREST, PostgreSQL/RLS and the Edge Function with disposable users. Browser account workflows use isolated contexts and the local Mailpit mailbox; test artifacts contain no real user credentials and stay ignored.

| Check | Verified result |
| --- | --- |
| TypeScript and ESLint | Passed |
| Unit tests | 81 passed; real integration tests are opt-in |
| Real Supabase integration | 4 passed |
| Existing browser regression suite | 21 passed across mobile Chromium, desktop Chromium and WebKit |
| Full account browser workflow, backup restore, cross-tab logout and password recovery | 3 passed across the same browsers |
| Combined final browser acceptance run | 24 passed, no skips |
| Production build / PWA precache | Passed |
| Production dependency audit | 0 known vulnerabilities |
| Built-artifact credential scan | No privileged Supabase credentials found |

The account workflow covers registration, initial download, explicit guest merge, second-device login/progress, offline replay, persistent sessions and account isolation. It also verifies authenticated backup restoration, cross-tab logout, the actual locally captured password-reset link and successful sign-in with the changed password. These assertions passed on all three browsers. See the latest ignored Playwright report for execution details.

## Remaining release work and limits

7. **Hosted setup:** create/select your Supabase project, apply migrations, configure email confirmation/SMTP and exact Auth redirects, deploy the deletion function, and set the two public GitHub Actions variables. Instructions and Windows commands are in [Accounts and cloud synchronisation](accounts-and-sync.md). No hosted account credentials were available or required for local implementation.
8. **Release limits:** hosted verification-email delivery and physical iPhone/Home Screen acceptance still require your environment. The locally captured reset email is not proof of external email delivery. Complex immutable ID collisions already referenced by synced sessions stop safely for backup-assisted recovery. Very large libraries still load into memory. Other devices and sealed original guest recovery copies cannot be remotely erased through account deletion.
9. **Native readiness:** ports remain independent of the presentation. Future iOS packaging needs native callback/PKCE routing, secure token persistence, database adapter validation, a Mac build and a physical-device run. None of those native checks was claimed or attempted on Windows.
10. **Next milestone:** configure and validate the hosted backend with disposable accounts, review this branch, then publish only when separately authorised. Once real cross-device recovery is proven, add spaced repetition using the existing append-only recall history.
