# Accounts and cloud synchronisation

For current production preparation, use the [readiness audit](production-readiness.md) and [staged Free setup](production-setup.md). The initial implementation was committed/pushed by the user as `1d612c6`; subsequent audit fixes and migration 4 are local. The fresh-project bootstrap now includes four migrations. The earlier implementation notes below are retained for architecture and recovery context.

This milestone is local on `feature/backend-auth-sync`. It has not been committed, pushed, merged or deployed. The existing GitHub Pages release remains unchanged. Guest mode needs no Supabase configuration. Cloud mode requires the setup below; a local Docker test stack cannot serve a phone away from this computer.

## Data flow

```mermaid
flowchart TD
  UI[Ionic study screens] --> Port[StudyStorage]
  Auth[AuthPort / Supabase Auth] --> Scope[Account scope selection]
  Scope --> Guest[Independent guest database]
  Scope --> Account[Private account database]
  Port --> Account
  Account --> Tx[Atomic library and durable outbox writes]
  Tx --> Sync[SyncCoordinator]
  Sync --> RPC[Authenticated pull and push RPCs]
  RPC --> PG[PostgreSQL / RLS / version checks]
  PG --> Inbox[Durable incremental inbox]
  Inbox --> Account
  Account --> Backup[Independent JSON recovery backup]
```

Local study writes never wait for Supabase. IndexedDB v3 retains the original domain tables and adds outbox, versions, conflicts, cursors, inbox and migration/lease flags. Guest writes do not enter an outbox. Each account uses `studycompass-account-<Auth UUID>`; the old guest database `studycompass` remains intact. React remounts study screens and revokes the old storage adapter whenever the scope changes. Async cloud responses cannot update a different account's UI.

Supabase Auth owns registration, password verification, verification emails, reset links, refresh tokens and provider rate limits. The browser SDK persists sessions with PKCE under `studycompass.auth`. Sign-out immediately revokes the local session and clears tokens before attempting remote session revocation. A previously authenticated cache can open offline, even if its token needs refresh; cloud requests require a current token bound to the active account. Server-invalidated sessions return to guest mode. Password recovery opens Settings. Open PKCE email links in the browser that requested them; a different browser does not have its verifier.

## Database and authorisation

Apply migrations in filename order from `supabase/migrations`. Every owned table has RLS and an `auth.users` owner foreign key with cascading deletion. Normal clients can SELECT their own rows; they cannot directly INSERT, UPDATE or DELETE. All mutations use RPCs, so bypassing the UI cannot bypass server versions or append-only history.

| Table | Key and relationships |
| --- | --- |
| `study_subjects` | `(owner_id,id)` |
| `study_lectures` | Own subject; indexed owner/subject |
| `study_decks` | Own subject and optional lecture in that subject |
| `study_items` | Own deck; unique canonical-content hash per owner/deck |
| `study_sessions` | Queue, draft, mode, policy and saved state |
| `study_session_items` | Own session/item membership; composite FKs |
| `study_attempts` | Own item/session membership, immutable ID and payload |
| `study_bookmarks` | Own item; versioned removal tombstone |
| `study_settings` | `preferences` ID and theme |
| `study_sync_receipts` | Own operation UUID and fingerprint; no browser table access |

Domain rows contain validated JSONB plus generated relational columns, server `version`, global sequence cursor and update time. `(owner_id,seq)` indexes support incremental reads. UUID ownership is never taken from an upload. Definer RPCs have an empty search path, validate input, and derive ownership exclusively through `auth.uid()`. Composite foreign keys prevent references to another account. Server validation checks field types, IDs, dates, policies, option references, session mappings and awarded scores. No redundant aggregate statistics are stored.

`study_sync_push` serialises each owner's writes with a transaction advisory lock, applies compare-and-swap versions and records operation receipts. `study_sync_pull` takes the same lock: sequence allocation and commit cannot leave a late row permanently behind a consumed cursor. Downloads page through current rows, staging pages durably until caught up, then apply all references in one transaction. Updated rows that move forward in the sequence are picked up on later pages/cycles. Parent/item/session deletion is deliberately unsupported; bookmark deletion keeps a tombstone. Account deletion cascades all cloud rows, including receipts.

Learning mastery uses immutable events in the same transactional outbox. The adaptive mastery migration adds `study_learning_events` and an opt-in `study_sync_pull` overload. Apply the migration before using the updated client with an existing Supabase project. Update each synced device before starting adaptive vocabulary sessions. The IndexedDB upgrade replays the expanded feed once, preserving existing records, pending edits and server versions. Mastery begins with newly recorded evidence, and earlier attempts remain in study history. Full backups with mastery use version 5.

Apply the typed translation migration to an existing Supabase project before deploying the client in cloud mode. It adds server validation for typed hints, answer reveals, partial credit and authored alternatives. Existing attempts retain their original grading rules. Guest mode uses the same grading rules locally and can run without this migration.

## Synchronisation rules

- Writes and coalesced outbox entries commit atomically. Attempts keep unique IDs and are append-only; retries cannot add credit twice.
- Login/reopen, meaningful local writes, reconnect, focus and a 30-second poll trigger sync. A persisted exponential backoff grows from 1 to 60 seconds plus jitter. Sync now forces a retry. A 60-second local lease prevents two tabs uploading the same profile at once; expiry recovers after a killed process.
- Uploads follow subject → lecture → deck → item → session → attempt → bookmark → settings order. Batches are limited to 500 operations and approximately 6 MB of JSON. A single oversized record is retained locally and reported for recovery.
- An acknowledgement advances only the operation it actually confirms. A newer local edit survives an earlier in-flight response. Interrupted uploads can replay against server receipts or identical rows.
- Mutable conflicts retain the local draft and expose both versions. Names/preferences can choose this device or cloud, using the current remote version. Sessions offer Keep both (a new session ID, with unsent attempts moved to it) or the cloud state. There is no timestamp-based silent winner.
- Different immutable material/attempt payloads sharing an ID cannot overwrite history. Keep both allocates a new ID; material references are rewritten only while unsynced. Complex material collisions already used in synced sessions stop safely and require a backup-assisted merge. Nothing is reset to make a sync succeed.
- Concurrent devices can submit independent attempts to the same session. History and statistics retain both. Exam results display the latest attempt per question (timestamp then ID as a deterministic tie-break); they do not count a question twice.
- Bookmark removal is a versioned tombstone. Simultaneous bookmark changes require a choice. Canonical duplicate items are remapped to the existing server ID before dependent unsent history uploads.

## Existing guest data and backups

After sign-in, open Settings. The account first downloads its cloud library. The detected local library then offers **Review local library merge**. The preview shows counts, canonical duplicates and all ID conflicts. Every conflict needs a choice; immutable collisions keep both. A changed account snapshot invalidates the preview and asks for a fresh review.

Confirming preserves the original guest database and seals it to that account in the local profile registry before merging. After logout, guest mode uses a fresh database, preventing another user from seeing the migrated account's original material through guest mode. The sealed original remains available to its owner for recovery/review. Leaving the merge untouched keeps guest and account libraries separate. Material deliberately left as unclaimed guest content remains visible in guest mode on that browser.

Merge writes queue cloud uploads. A durable `migration:<database>` flag remains `pending` until a full sync completes with no outbox entries or conflicts. **Confirm merge is not a cloud-persistence confirmation**; wait for Up to date, zero pending and a successful sync timestamp. Verify from another browser/device before discarding any external backup.

Authenticated JSON restore uses the same reviewed canonical merge. Original attempt IDs prevent duplicate progress when reimporting the same backup. Guest restore retains its existing additive rules. Backup JSON v1 is unchanged and does not contain tokens, cloud credentials, cursors or account ownership. Download full backups before conflict recovery or account deletion. No recovery procedure should clear IndexedDB or reset the cloud database.

## Hosted setup requiring your Supabase account

1. Create/select a Supabase project, preferably Free for personal use. Keep the existing GitHub Pages frontend. No separate Node/Python server or public storage bucket is needed.
2. Apply all SQL migrations with the Dashboard SQL editor in order, or link the CLI to the intended hosted project and run `supabase db push`. Review the target project before applying. Never use `db reset` on real data.
3. Enable email/password Auth. For hosting, turn **Confirm email** on, require passwords of at least 12 characters, configure an email sender/SMTP and review provider-supported rate limits. Local config disables confirmations for disposable test users only. Email delivery to a real inbox has not been tested here.
4. Set Auth **Site URL** to `https://tbhrobrecht.github.io/study-compass/`. Add exactly that URL to Redirect URLs. Add `http://localhost:5173/`, `http://127.0.0.1:5173/` and `http://127.0.0.1:4173/` only for development as needed. Preserve the repository path and trailing slash; do not use broad production wildcards.
5. Deploy `supabase/functions/delete-account` using `supabase functions deploy delete-account`. Its config disables the legacy gateway JWT check because the function independently validates the bearer token with Auth `getUser`, then reauthenticates the supplied password. It derives the target user from that verified token and uses the service-role credential **only inside the Edge Function**. Supabase supplies its standard server environment variables. Set `ALLOWED_ORIGINS` to `https://tbhrobrecht.github.io` (comma-separated development origins are optional). Do not put a privileged key in GitHub Pages, Vite variables or browser storage.
6. In GitHub repository Settings → Secrets and variables → Actions → Variables, set `VITE_SUPABASE_URL` to the project origin and `VITE_SUPABASE_PUBLISHABLE_KEY` to the public publishable key (legacy anon also works). The Pages workflow already passes them into Vite and uses the deployed callback path. Both are public configuration. Leaving both unset builds guest-only mode; invalid/privileged configuration disables cloud and shows an account setup error.
7. For local hosted-project development, copy `.env.example` to ignored `.env.local` and fill only the public values. Restart Vite after changes. The optional redirect override must be an allowlisted clean callback URL.
8. Once authorised separately, publish a reviewed release using the existing manually triggered Pages workflow. This milestone has not changed the live site. Validate signup email, reset email, logout, migration and cross-device/offline workflows with disposable accounts before using important material.

References: [Supabase Auth passwords](https://supabase.com/docs/guides/auth/passwords), [redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls), [RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Edge Function authentication](https://supabase.com/docs/guides/functions/auth).

## Windows local test stack

Install Docker Desktop and Node 22.12+. This uses the isolated project `study-compass-auth-sync`, API port 54331, PostgreSQL 54332 and Mailpit 54334. Initial Docker image downloads require substantial disk space. Do not reuse this stack as a hosted backend.

```powershell
npm.cmd ci
npx.cmd --yes supabase@3.4.0 start
npx.cmd --yes supabase@3.4.0 migration up
# In a second terminal, leave this running for account-deletion tests:
npx.cmd --yes supabase@3.4.0 functions serve delete-account
# Writes public local values only; never copy full CLI status into source:
node scripts/supabase-local.mjs --env
npm.cmd run dev
```

Mailpit at `http://127.0.0.1:54334` captures local emails; it does not deliver them externally. To test verification locally, change local email confirmation settings intentionally and restart the local stack without deleting volumes. The normal automated stack leaves confirmations off.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run test:supabase
npm.cmd run build
npm.cmd run test:e2e
npm.cmd run test:e2e:accounts
```

The opt-in integration scripts refuse a non-isolated API origin. They keep administrative credentials in the Node process, create disposable users, and clean up only those users. Default unit/guest browser tests require no backend; account browser tests require the local public configuration at build time. Do not collect browser traces of real users signing in; traces for disposable test accounts may include their credentials and tokens and belong only in ignored test artifacts.

A dedicated account browser test restores a synthetic 336-question backup and injects one SQL timeout to verify automatic batch reduction. Service workers are blocked for this fault-injected context so requests remain visible to Playwright routing, as described in the [Playwright network documentation](https://playwright.dev/docs/network#missing-network-events-and-service-workers). The separate registration/guest-merge/password/deletion journey, study suite and real-material suite keep service workers enabled. Windows WebKit gets bounded 90-second bulk-upload and fresh-download waits because its native IndexedDB persistence is slower. Success requires zero pending and all 336 questions visible in the fresh context; an initial idle/zero-pending snapshot alone cannot satisfy download acceptance.

## Limits, costs and security boundaries

Uploads use at most 50 operations per transaction and acknowledge each batch locally before continuing. A timed-out upload halves the batch size and preserves operation IDs, so a server commit followed by a lost response can be retried without duplicate history. The 20-second request deadline covers session acquisition, HTTP and response parsing; a late session result cannot send an expired request. Sync counts refresh after every acknowledged batch. A cycle with unresolved dependencies reports an actionable error instead of remaining labelled Syncing. Server diagnostics expose only HTTP status and a constrained error code, never raw SQL details or study content.

If a pending count stops changing, download a full JSON backup first. Close other tabs for the same app origin, reload the **same URL in the same browser profile**, then use Sync now. Do not re-import, clear site data, delete IndexedDB or reset a database to unblock sync. A surviving lease from a closed tab can take up to 60 seconds to expire. Read Settings → Your account for the bounded request error or dependency message. Never send tokens, request headers or raw private server logs for support.

As checked on 28 November 2026, Supabase Free lists 500 MB database, 50,000 monthly active users and 5 GB egress; inactive free projects may pause after a week. Pro starts at USD 25/month. Check [current pricing](https://supabase.com/pricing) before making spending decisions. Study history, receipt rows and tombstones grow over time. Monitor database/egress and export backups. Polling is incremental, and no file storage, Realtime subscription, third-party AI or extra backend host is required. Hosted email delivery may require a separately configured SMTP provider and its own limits/costs.

RLS protects cloud accounts, and separate scopes protect normal application access. IndexedDB and web refresh tokens are not encrypted against someone with browser-profile/devtools access or an XSS/browser compromise. Sign out on shared devices; use separate OS/browser profiles for strong local separation. The app retains private account caches for offline recovery after ordinary logout. Deleted accounts cascade cloud data and remove their current account cache on this browser; original sealed guest recovery copies and caches on other devices are not remotely erasable. No cloud design can revoke already downloaded offline copies. Clearing site data is destructive and must follow external backup, never be an automatic error handler.

There is no native iOS build/device verification. `AuthPort`, `CloudPort`, `StudyStorage` and `AuthTokenStore` keep domain logic independent of Supabase/browser details. Future Capacitor packaging must add an allowlisted app/universal-link callback, route `appUrlOpen` into PKCE code exchange, replace web token persistence with an appropriate secure Keychain adapter, and validate refresh/background/reconnect and file export on a real iPhone. Native database adapters must preserve transactional outbox semantics; the browser shell alone does not prove native compatibility.

Recommended next milestone: configure and verify the hosted project with disposable accounts, then release this branch after review. After cross-device recovery is verified, add spaced repetition using the existing immutable recall history.
