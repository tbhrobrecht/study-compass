# Production readiness audit

Date: 28 November 2026. Branch: `feature/backend-auth-sync`. Audit baseline: user-committed/pushed `1d612c6`. The user has explicitly authorised committing and pushing the reviewed hardening/configuration changes to this feature branch. Pages publication and a main merge require separate permission. The hosted Supabase setup was performed by the user; no personal CSV was added to source or public assets. The validation workflow for the release commit records its remote CI outcome; the results below describe preparation and user-operated acceptance.

## Security and reliability findings

| Finding | Resolution and evidence |
| --- | --- |
| Deletion could acquire a different account's token after an async switch | Bind the requested account before awaiting identity, then reject a mismatch. Regression verifies the request cannot target the switched account. Password mutations retain the same safeguard. |
| Late startup validation could invalidate a newer account/session | Validate the captured bearer token with a bounded request and check generation/token again before reacting. Deferred-response regression keeps the second account signed in. |
| Migration confirmation/last-success state used non-atomic reads | Commit state, pending/conflict checks and migration confirmations in one IndexedDB transaction. Never stamp complete while pending/conflicting work remains. |
| Canonical item remapping ignored bookmark removals without live rows | Remap durable tombstones as well as live bookmarks. Regression proves no orphan outbox operation remains under the discarded ID. |
| Children could upload before a conflicted/unacknowledged parent existed remotely | Only send operations whose referenced cloud records are known. Independently created attempts still upload against valid existing sessions despite a draft-state conflict. |
| A conflict button could act on an updated comparison the user had not reviewed | Pass the displayed remote version into the local resolution transaction and reject stale choices; server compare-and-swap remains authoritative. |
| An older sealed guest copy hid newly created guest work | Prefer the current nonempty guest library, then only that account's retained recovery sources. Regression merges later guest work while preserving the first sealed original. |
| Null RPC arguments bypassed page/batch validation | Added migration `20261128000400_production_hardening.sql`; real API tests reject null cursor, limit and batch values. Canonical duplicates also compare full identities after hash lookup. |
| Deletion input was buffered before checking size; configuration/errors were not bounded | Stream-limit to 4096 bytes, fail closed on missing server configuration, bound provider requests, reject unallowed origins and unauthenticated calls, and revoke the function's temporary reauthentication session. Real tests cover 401, 403, 413 and successful owner-only cascade deletion. |
| Cloud publication could silently build guest mode or a localhost backend | Pages requires an explicit cloud/guest mode. Cloud builds validate presence, HTTPS hosted origin, public key type and exact callback/base path; guest builds omit cloud configuration. Release tests reject four invalid cases. |
| Browser storage failures could leave a blank bootstrap or old account view | Bootstrap renders a non-destructive storage error; logout revokes the visible account before credential removal. Physical token removal still depends on working browser storage. |
| Backend checks were skipped by the ordinary CI environment | Added an isolated Docker Supabase CI job with fresh bootstrap, actual Auth/RLS/sync/deletion and account browser tests. Added production release-build checks. Remote results must be checked on the exact authorised release commit. |
| Generated release probes entered ESLint's source scan | Exclude ignored `local-data` and Supabase temporary artifacts, keeping actual source/scripts linted. The test-env helper refuses to overwrite a custom/hosted `.env.local`. |
| SDK session acquisition could wait forever before the HTTP timeout started | Bound session lookup, fetch and response parsing together. Regression tests cover a stalled SDK session, a late session result that must not send HTTP, and an unfinished response body. |
| Bulk sync gave stale counts and could keep displaying Syncing after a dependency-blocked cycle | Acknowledge batches of at most 50 operations, refresh counts per batch, report missing dependencies, and halve timed-out batches while preserving operation IDs. A committed-but-unacknowledged upload regression confirms replay cannot duplicate material. |
| Repeated full item-table reads made downloaded libraries unnecessarily expensive | Build a transaction-local identity index once per inbox application; preserve canonical remapping and conflict checks. The 336-question real-backend upload/download test passed after the change. |

No cross-account cloud read/write bypass was found in the tested policies. All ten tables have RLS, owner cascade FKs, and authenticated direct writes revoked. API ownership is derived from `auth.uid()`; definer functions have empty search paths and private helpers cannot be called by browser roles. These checks are evidence for the audited schema, not a claim that an unconfigured hosted project is already secure.

## Prepared deployment artifacts

- [Versioned migration 4](../supabase/migrations/20261128000400_production_hardening.sql) upgrades the existing implementation without resets.
- `npm.cmd run prepare:deployment` produces [production-bootstrap.sql](../supabase/production-bootstrap.sql): four ordered migrations, one transaction, refusal to overwrite an existing installation. It contains no personal content or credentials.
- [verify-production.sql](../supabase/verify-production.sql) provides ten read-only PASS/FAIL checks suitable for a user-run Dashboard verification.
- [.env.production.example](../.env.production.example) contains public placeholders and the exact Pages callback. Actual environment files remain ignored.
- The manual Pages workflow selects cloud/guest explicitly and enforces production configuration. It still requires deliberate publication by the user. The same stable address/base path is retained.
- [The staged setup guide](production-setup.md) includes dashboard paths, exact variables, free email limits, deletion function setup, acceptance counts, recovery and release gates. Progress waits for the user's verification at each stage.

## Automated validation

| Check | Result |
| --- | --- |
| TypeScript / ESLint | Passed after excluding generated probes |
| Unit suite | 95 passed, including race/migration/tombstone/dependency, session/body timeout/replay and hosted-build rejection regressions |
| Actual local Supabase | 5 integration workflows passed, including a 336-question upload and fresh-device download |
| RLS/schema/grant checks | All 10 PASS on the real local stack |
| Fresh production bootstrap | All 10 PASS in a disposable PostgreSQL 17 database; replay safely rejected; only that disposable DB removed |
| Combined study/account browsers | 24 passed on mobile Chromium, desktop Chromium and WebKit |
| Final combined browsers with original Entrepreneurship CSV | 27 passed, no skips, including deletion UI and read-only real-material import/offline/reimport on all three browsers |
| Account deletion through UI | 3 additional account acceptance runs passed across those browsers |
| Latest sync-recovery browser revision | 30 checks passed across focused runs: 21 study/PWA, 3 read-only real-CSV, 3 account-management and 3 full-size timeout/recovery checks across mobile Chromium, desktop Chromium and WebKit |
| Production build | Passed; application assets precached for offline use |
| Release configuration/subpath | Four invalid configurations rejected; HTTPS `/study-compass/` build and privileged-credential scan passed using public placeholders |
| Deletion CI readiness probe | Passed; anonymous request rejected |
| Production dependency audit | 0 known vulnerabilities |

The bootstrap probe supplies a minimal Auth FK/function contract to test fresh DDL; full Auth, RLS and API behavior are exercised separately against actual local Supabase. Hosted connectivity, production email and physical iPhone results are **not** inferred from these tests. Optional public-deployment smoke tests are deferred until authorised publication of the audited revision.

The original Entrepreneurship CSV was read from the legacy repository only. Its source was not modified or copied into tracked files/public assets. Earlier real-material browser tests used isolated guest databases and local offline hosts. During investigation of a pending upload, the prepared private JSON backup was also synced successfully to a disposable account on the isolated local Supabase stack, reaching zero pending; that local test account and its owned data were removed afterward. No material was uploaded to the hosted project by the assistant. The reviewed diff was prepared over baseline `1d612c6`.

## Hosted progress ledger

| Stage | Current verified state |
| --- | --- |
| Repository implementation/security tests | Reviewed and tested; the user authorised committing/pushing the audited feature branch. Verify remote CI on that release commit. |
| Dedicated Free hosted project | User confirmed `cbbrvizhqtdpyiweqswa`, Europe, Free; database availability evidenced by reported successful SQL execution |
| Hosted schema / RLS | User reports bootstrap success and all ten verification checks PASS |
| Auth, redirects, email delivery | User confirmed team-recipient eligibility and reports the registration/email/sign-in checks succeeded. Their screenshot confirms a signed-in account with Up to date / 0 pending. Password-reset delivery remains untested on the hosted project. |
| Hosted deletion function | User reports deployment; supplied terminal output shows handler HTTP 401 with `{"ok":false}` for a credential-free POST. Signed-in deletion remains untested. |
| Hosted public frontend/GitHub variables | User entered the key privately; local configuration checks passed and Vite is running at `http://127.0.0.1:5173/`. User-operated registration/login, 336-item upload and independent private-window download with zero pending are confirmed. The user confirmed saving both public GitHub repository variables. Their use by a hosted workflow remains untested until the audited revision is pushed with permission. Manual hosted offline replay is deferred. |
| Reviewed source release / Pages | Feature-branch commit/push authorised. Pages publication remains a separate, unauthorised manual workflow. |
| Windows ↔ physical iPhone | Awaiting user-operated cross-device/offline/restart acceptance |

The user supplied the public origin `https://cbbrvizhqtdpyiweqswa.supabase.co`, confirmed Europe/Free, reported a successful bootstrap and ten PASS verification results, then reported successful local registration/email/sign-in checks and supplied a signed-in zero-pending screenshot. Keys were entered privately into local configuration, never requested in chat or printed. The assistant has not accessed the hosted project. The user later confirmed 336-item upload and independent-session download. Hosted attempt replay, password reset/deletion, frontend publication and real-phone acceptance remain unverified. Update this ledger only after the user supplies the relevant stage's outcome, never just because instructions were provided.

The user initially reported the signed-in account's Library empty. The original real-material record places the guest import at `http://localhost:5173/`, whereas current account acceptance uses `http://127.0.0.1:5173/`; these are separate browser-storage origins. Existing guest progress would require a fresh full backup from the original origin/browser. The prepared Entrepreneurship package is a pristine material-only fallback, not a progress backup.

The user also checked the earlier localhost Library and reported it empty, with no known earlier content/progress to preserve. They then restored the private `local-data/entrepreneurship/studycompass-import.json` package (one subject, one deck, 336 items, zero attempts), with the successful transfer confirmed after the recovery below. No personal material was uploaded to the hosted project by the assistant.

The user subsequently reported the imported 336 items visible but sync stuck at 336 pending for over five minutes. Settings showed no error and an older last-success time. The exact cause in that hosted session was not observed. A full-size synthetic library and the exact private backup both reached zero pending on isolated local Supabase. The audit identified an unbounded SDK session wait before the former fetch timeout, stale progress during large uploads, a misleading Syncing phase after dependency-blocked cycles, and repeated whole-item-table reads during download. Local fixes cover the complete request with a deadline, preserve operation IDs while reducing timed-out upload batches, publish per-batch counts, explicitly report missing dependencies, and index download identities once per transaction. No server migration or hosted mutation was performed for these client fixes. After refreshing the same origin, the user confirmed Up to date / zero pending. They then signed in through a fresh private window without importing and confirmed all 336 items plus zero pending. This establishes user-operated hosted upload and independent-session download; hosted attempt replay and physical iPhone acceptance are still pending.

Regression coverage includes full-size bulk uploads and fresh-device downloads. Default unit execution skips the five opt-in integration cases; these passed in the separate local-stack run. Bulk retry tests simulate a committed upload with a lost acknowledgement and verify no duplication. Request tests prove a stalled session lookup expires without sending a late request and SQL timeout diagnostics cannot expose raw server details. A local Edge gateway HTTP 502 during one browser deletion test did not confirm deletion; the client now identifies that uncertainty and retains the local cache instead of incorrectly implying a missing deployment. A dedicated regression covers this response; the account-deletion browser journey subsequently passed on all three engines.

Browser recovery checks distinguish actual uploaded/downloaded material from the initial idle status. Full-size restore is a separate test from the registration, guest-merge, offline replay, password recovery and deletion journey. Both workflows passed on all three engines. The standard journey keeps service workers enabled; the bulk test blocks them only to inject a deterministic SQL timeout, verifies batch reduction from 50 to 25, then requires all 336 items in a fresh context with zero pending. Windows full-size scenarios took up to about 2.8 minutes under local automation; no physical iPhone performance result is inferred. The final desktop run passed after correcting test navigation and waiting for an observed upload instead of a pre-upload idle snapshot. Interrupted-run cleanup removed only exact disposable accounts identified from their own local failure artifacts; the hosted project and real accounts were never accessed. Final type checks, ESLint and production/PWA builds passed before release authorisation.

The user chose to defer manual hosted offline verification because current web use is expected to have Wi-Fi. Record that gate as deferred, not passed. Automated isolated offline tests continue to run. Proceed with GitHub public-variable configuration; do not infer permission to commit, push or publish. Hosted password reset, disposable-account deletion and physical iPhone acceptance remain unverified.

The user subsequently confirmed saving `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` as GitHub repository variables, then explicitly authorised committing and pushing the reviewed changes using existing Git credentials. This completes variable setup and authorises the audited feature-branch release and its validation CI. The assistant has not inspected the key through the GitHub account. Pages publication is a separate manual workflow and remains unauthorised; no main merge is required for branch validation.

The user subsequently deployed `delete-account` and supplied the expected unauthenticated-handler response (HTTP 401, `{"ok":false}`). This verifies execution and the negative authentication gate only, not successful user deletion. The assistant did not call the hosted endpoint.

Before switching local configuration, account browser tests were hardened to inspect the actually served `build-target.json` before any account interaction and reject hosted, guest or unknown builds. The test command now compiles the isolated local origin/key/callback explicitly, without overwriting a hosted `.env.local`. The manifest contains only public origin, base path and schema version; no key or session information. Target-guard regressions bring the unit count to 89. Release build metadata and credential checks passed; local account acceptance is verified separately from hosted connectivity.

The desktop account acceptance flow passed with a hosted configuration stub present, demonstrating that the test command overrides it with the isolated stack while retaining the user's file unchanged. The user subsequently entered the key privately; offline validation confirmed its public key type, the project origin and the local callback without printing it or contacting Supabase. The local development server was started for user-operated acceptance. Type checking and ESLint passed after the test safeguard.

## Remaining limitations

Supabase's built-in sender is not public production SMTP: team addresses only and currently two messages/hour. An owner-only personal pilot can test it; arbitrary public accounts need an appropriate verified **free** SMTP setup. Do not disable email verification or add unrelated people as project administrators to bypass email restrictions. Free projects can pause and downloadable provider backups are unavailable on Free; keep independent JSON backups. See [official email restrictions](https://supabase.com/docs/guides/auth/auth-smtp) and [availability guidance](https://supabase.com/docs/guides/deployment/going-into-prod).

Cached data/tokens are not encrypted against browser-profile/devtools access. Signing out scopes data out of the UI, but previously downloaded offline copies on other devices and sealed guest recovery copies cannot be remotely erased. Restore browser storage access if credential clearing fails; do not treat a failed local storage operation as confirmed token erasure. No database is reset as recovery.

Very large libraries still load into memory. Complex immutable ID collisions already referenced by synchronised sessions stop safely for backup-assisted recovery. Canonical deduplication and reviewed backup merges cover ordinary migration/restoration. Preserve external backups before migration, deletion or release.

PKCE email links require the requesting browser's verifier; iPhone Safari and installed PWA storage may differ. Complete initial verification/reset in Safari, then password-login in the installed PWA, and record actual phone behavior. Native Capacitor packaging, Keychain persistence, native callbacks, Xcode signing and native-device verification remain a future milestone. No native readiness certification was claimed.
