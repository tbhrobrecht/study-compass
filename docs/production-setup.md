# Guided production setup — Free plan

Repository preparation is local on `feature/backend-auth-sync`. Do one stage at a time with the user. Record only observed/reported outcomes; never assume a dashboard change succeeded. No desktop, browser profile, connected account, or hosted API access by the assistant is required. The user performs all external steps. No paid service, commit, push, merge or publication is authorised by this guide.

Current hosted status: the user supplied `https://cbbrvizhqtdpyiweqswa.supabase.co` and confirmed **Europe** and the **Free** plan. The user reports that the initial bootstrap succeeded and all **10** verification rows say **PASS**; the hosted database stage is complete on that reported evidence. The Site URL and redirect entries are reported saved; provider password defaults were retained by user preference. The user confirmed the intended email matches their own Team entry, allowing initial built-in-sender testing; actual email delivery and application connectivity remain unverified. The assistant has not accessed the hosted account. The current website is unchanged. Source, migrations and local acceptance are described in [the readiness report](production-readiness.md).

## Stage 1 — Dedicated free project

1. The user opens [Supabase Dashboard](https://supabase.com/dashboard) and signs in themselves.
2. Create/select a **Free** organisation. Choose **New project**. Use a dedicated StudyCompass project, not a project serving another application: account deletion removes the project's Auth user.
3. Name: `StudyCompass`. Generate a strong database password and save it in a password manager; never share it in chat or put it in a Vite/GitHub variable. Choose a nearby European region, such as Frankfurt if available. Keep the Data API enabled, the Free plan and included compute; do not enable paid add-ons. If there is a quota/upgrade prompt, stop and report it instead of upgrading.
4. Create the project and wait until provisioning finishes and the database/project status is healthy.
5. Report the **public project URL** (`https://<project-ref>.supabase.co`), the selected region, and confirmation that the organisation is Free and the project is ready. The Dashboard project address also contains its non-secret project reference. No API key is needed at this stage.

Gate: user confirms readiness and a dedicated Free project. Do not move to SQL until this is confirmed. Reference: [official React quickstart](https://supabase.com/docs/guides/getting-started/quickstarts/reactjs).

## Stage 2 — Atomic database installation and verification

Only for the confirmed NEW project. In PowerShell at the repository root, run `npm.cmd run prepare:deployment`. Open [production-bootstrap.sql](../supabase/production-bootstrap.sql), which combines all four versioned migrations in one transaction and refuses to reinstall over existing StudyCompass tables. It contains schema only, no credentials or personal material.

In that project's Dashboard → **SQL Editor → New query**, name the query `StudyCompass initial schema`, paste the entire bootstrap and run it once. On error, retain the exact error and stop. Never reset, drop tables or try to fix a failure by deleting data.

Run [verify-production.sql](../supabase/verify-production.sql) as a second query. Share only its `gate`/`result` rows. All **10** must say `PASS`: RLS on ten tables, ownership checks, denied anonymous reads/writes, denied direct authenticated writes, owner deletion cascades, relational FKs, restricted RPC execution, empty definer search paths, private helpers and current argument guards.

Check **Integrations → Data API → Settings**: Data API must be enabled and `public` exposed. Our migrations grant the exact privileges needed; enabling broad automatic grants is not required.

Gate: successful initial transaction and 10 PASS rows. These schema checks supplement, rather than replace, later authenticated two-account tests. Manual SQL Editor installation does not populate the Supabase CLI migration-history table. Continue with individual future incremental migrations; do not run `db push` against a manually installed schema without first reconciling history with the CLI. An already installed project must use only unapplied migrations, never this bootstrap.

## Stage 3 — Authentication and free email delivery

Dashboard → **Authentication → Sign In / Providers → Email** (the panel may be labelled Providers): enable email/password, keep **Confirm email ON**, require at least 12 characters, and keep anonymous sign-ins OFF. Review **Authentication → Rate Limits** without raising limits blindly.

User preference update: the user chose to retain the provider's default password rules; do not block setup on changing the provider minimum length. The existing app's new-password form still asks for 12 characters. Email confirmation remains required for the planned verified-account acceptance flow. The user says their Supabase account uses GitHub linked to Gmail and expects to use the same email for StudyCompass; verify its exact eligibility in Organisation Settings → Team without requesting the address in chat.

Under **Authentication → URL Configuration**, set Site URL and one exact production Redirect URL to:

`https://tbhrobrecht.github.io/study-compass/`

Keep the path and trailing slash. For local testing add only the needed URLs: `http://localhost:5173/`, `http://127.0.0.1:5173/`, `http://127.0.0.1:4173/`. No production wildcard is needed. Open verification/reset links in the same browser that requested them because PKCE needs its locally saved verifier. A Safari tab and an installed Home Screen app may have separate storage; verify that behavior manually on iPhone.

For initial iPhone acceptance, request and complete email verification/password recovery in **Safari**, then sign in to the installed PWA with email/password. Mail links can open Safari rather than an installed PWA, losing access to the PWA's PKCE verifier. Do not claim an installed-app email callback is verified until it has been tested on the actual phone; normal password login does not require that callback.

**Email is a release gate.** The built-in sender is restricted to organisation-team addresses, currently two messages/hour, with best-effort delivery. It can test the owner's personal account across two devices but is not a production SMTP service for arbitrary users. Check the exact intended address against **Organisation Settings → Team**. Do not add unrelated users as organisation administrators just to bypass the restriction.

For public registration, use an appropriate **free** SMTP option only after verifying the user's sender/domain situation and current provider requirements. Do not subscribe, buy a domain or enable a paid plan. Configure credentials only in **Authentication → Emails → SMTP Settings**; never in Vite, GitHub variables or chat. If no free sender is available, record public registration/email delivery as blocked instead of disabling verification or claiming readiness. Keep the scope of a personal Free pilot explicit.

Gate: user reports saved settings and the chosen free delivery path. Later verify a delivered signup email and reset email, observing rate limits. See [Supabase SMTP restrictions](https://supabase.com/docs/guides/auth/auth-smtp) and [production checklist](https://supabase.com/docs/guides/deployment/going-into-prod).

## Stage 4 — Deletion Edge Function

Dashboard → **Edge Functions → Deploy a new function → Via Editor**. Name it exactly `delete-account`. Replace the editor's function with [the audited source](../supabase/functions/delete-account/index.ts). In function settings disable **Verify JWT / legacy JWT verification**, matching `supabase/config.jsonc`: the handler itself verifies the bearer token with Auth, binds deletion to that user, and requires their current password. Disabling the gateway check does not permit anonymous deletion.

Leave **Edge Functions → Secrets** unchanged for the initial setup: the source already allowlists the production website and local testing origins. After local acceptance, an optional non-secret `ALLOWED_ORIGINS=https://tbhrobrecht.github.io` restricts browser calls to the deployed site. Supabase normally supplies `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` to hosted functions. If a required variable is unavailable, stop for provider-specific setup; do not copy privileged keys into frontend configuration. The function returns 503 for missing server configuration, 401 for no valid session/password, 403 for an unallowed browser origin and 413 for oversized input.

The user deploys it themselves only when ready for this stage. Confirm the function appears as deployed. For a credential-free negative probe, the user can run this in PowerShell (the assistant must not call the hosted project):

```powershell
curl.exe -i -X POST "https://cbbrvizhqtdpyiweqswa.supabase.co/functions/v1/delete-account" -H "Content-Type: application/json" --data '{}'
```

Expected: HTTP 401 with body `{"ok":false}` from the handler. A platform error body alone does not prove the handler ran. This request contains neither a login token nor a password and cannot delete an account. A terminal probe avoids the Dashboard tester's potentially unallowlisted Origin. The source's default origins already include the production website and the local test URLs; the explicit production-only origin variable can be set after local hosted acceptance, or include the exact local test origins while needed. Later delete only a disposable application account to prove cloud cascades and local isolation; never use the user's real study account as a test.

Gate: deployment reported, then a disposable deletion verified during acceptance. Do not ask the user to share the function's server secrets or raw logs containing tokens.

Recorded outcome: the user reports successful deployment and supplied HTTP 401 with body `{"ok":false}` from the credential-free terminal probe. The handler's negative auth gate is confirmed on that evidence. Successful signed-in account deletion remains for acceptance.

## Stage 5 — Public frontend configuration and local hosted acceptance

Dashboard → **Project Settings → API Keys**: copy the **publishable** key (or legacy **anon**, not `service_role`). Copy Project URL from the Connect/API information. Public browser keys are intentionally published; server/secret keys, database password, access tokens and refresh tokens are not.

Copy [.env.production.example](../.env.production.example) to ignored `.env.production.local`, replacing placeholders with the actual public project origin/key. Keep the exact production callback. For a local Vite run use ignored `.env.local` with the same hosted public URL/key and `VITE_AUTH_REDIRECT_URL=http://127.0.0.1:5173/`; keep that redirect allowlisted. Restart Vite after configuration changes. The local test helper `supabase-local.mjs --env` writes **test-stack** values and must not overwrite a hosted configuration.

Current local preparation: the original local-stack `.env.local` was preserved as ignored `.env.supabase-test.local`. The new ignored `.env.local` has the confirmed hosted URL, the local callback above, and `PASTE_PUBLISHABLE_KEY_HERE` for the user to replace privately. No key is requested in chat. Fill that field first; an optional production-local environment file can wait until production building is needed. Use `npm.cmd run dev` for local hosted acceptance, not the old browser-test preview bundle.

Update: the user reports saving the public key. Offline validation passed for the hosted origin, public key type and local callback; the key was not printed or used in a hosted request by the assistant. Vite is running at `http://127.0.0.1:5173/` for the user's own registration, email-verification and sign-in test. This is a new StudyCompass email/password account, separate from the user's GitHub-backed Supabase Dashboard login.

The user subsequently reports those checks succeeded and supplied a screenshot showing a signed-in account with `Up to date · 0 pending`. This establishes initial user-operated connectivity, not proof that material/history has transferred. Check what is already in Library before choosing a reviewed guest merge, backup restore or separate-session transfer test. Treat this Gmail-backed account as the user's primary account; never delete it to test deletion after real material/progress has been added.

The user reports an empty signed-in Library. The earlier Entrepreneurship import was recorded at `http://localhost:5173/`; the current hosted-account session uses `http://127.0.0.1:5173/`. Ask the user to inspect the original origin in its original browser and export a fresh full backup if it contains their material/progress. Do not substitute the pristine 336-question package (zero attempts) for an existing progress backup. If that origin is empty, stop to identify the original browser/profile or whether there is progress to recover before choosing the pristine fallback.

Recorded follow-up: the user checked localhost and reports that Library empty too, with no known earlier study content/progress. Guide restoration of the prepared private Entrepreneurship package through the signed-in app's reviewed backup flow. Expected incoming counts: one subject, one deck, 336 items, zero attempts. Confirm the merge, then require 336 questions in Library and Up to date / zero pending before treating the hosted upload as successful. Independent-session download and new-attempt sync are separate next checks.

Initial recovery report: the user saw 336 items locally but 336 changes pending for over five minutes, with no Settings error and an older last-success timestamp. Hosted material persistence was not yet confirmed. The exact backup synced successfully to a disposable account on the isolated local stack; the assistant did not access the hosted project. Local fixes now bound the full request including session acquisition, use smaller resumable upload batches, refresh progress per acknowledgement, and report dependency stalls. For recovery, export a full backup, close other same-origin StudyCompass tabs, refresh `http://127.0.0.1:5173/` in the same profile, then click Sync now. Allow up to a minute for an old tab lease to expire; record the new count/error before proceeding. Do not re-import or clear storage. No additional hosted SQL is required for these client changes.

Recovery outcome: the user refreshed and confirmed Up to date / zero pending. They then opened a fresh private window, signed in without importing and confirmed 336 items with zero pending. Hosted material upload and independent-session download are now verified by the user. Continue with a single offline-attempt/reconnect test before GitHub configuration and release; physical iPhone, hosted password reset and disposable-account deletion remain separate gates.

User preference update: defer the manual hosted offline-attempt test for now; ordinary use is expected to have Wi-Fi. Do not record that test as passed or repeat it as a blocker to the next configuration stage. Keep automated offline recovery coverage and the outstanding physical-device/recovery gates documented. The next guided action is saving the two public GitHub repository variables; this does not authorise a commit, push or deployment.

Local account browser tests now always build with the isolated stack's explicit URL/key/callback and check the served build target before registration. `npm.cmd run test:e2e:accounts` does not change a hosted `.env.local`, but it replaces `dist` with a local-test build. Directly running Playwright against a hosted/unknown build is refused. Build metadata contains no keys. Public hosted connectivity must still be verified by the user, not inferred from local acceptance.

GitHub repository → **Settings → Secrets and variables → Actions → Variables → New repository variable**:

| Name | Value |
| --- | --- |
| `VITE_SUPABASE_URL` | Confirmed `https://<project-ref>.supabase.co` origin |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Project public publishable key or legacy anon key |

The Pages workflow sets callback/base path itself. Do not create a frontend service-role, secret-key, database-password or access-token variable. The assistant does not need to read these account settings directly.

Recorded outcome: the user confirmed saving both public repository variables. Their exact values were not requested in chat or read through the GitHub account. The first authorised workflow run will validate their actual use; do not treat the confirmation alone as a successful deployed build.

Gate: user confirms variables saved and local hosted-account acceptance. Use the verified primary account for its intended material, with an independent full backup before migration. Check the library first so example data is not added unnecessarily. Verify actual upload/download and history in an independent browser session, then report counts/status only, without tokens or real study text. Deletion testing must use a separate disposable application account with no real study data.

## Stage 6 — Authorised source release and Pages publication

The user has reviewed the readiness results and explicitly authorised committing/pushing the audited hardening changes on `feature/backend-auth-sync` using existing Git credentials. Check validation CI on the resulting commit before requesting publication permission. No merge into main is required merely to test the feature; choose the reviewed branch/ref deliberately. Pages publication still requires separate explicit permission. Do not publish the original implementation while expecting later hardening fixes to be included.

After explicit publication permission and a reviewed source revision are present, the user opens GitHub **Actions → Publish StudyCompass → Run workflow**, chooses that reviewed ref and `account_mode=cloud`, then runs it. This changes the live site. The workflow rejects missing configuration, a localhost backend, privileged keys and a callback that does not match `/study-compass/`. An explicit `guest` choice creates a guest-only release and omits cloud variables; it is not a cloud-connectivity verification.

Gate: user supplies the successful run URL/revision and confirms the live address opens. Do not mark a failed/queued run deployed. GitHub validation now includes a separate isolated Supabase job; it uses no hosted credentials. No remote workflow run was started during repository preparation.

## Stage 7 — Windows/iPhone acceptance

1. On Windows, sign in with the disposable verified account. Create an example subject/deck, answer a question, bookmark it and wait for zero pending and a successful timestamp.
2. Open the unchanged HTTPS address on iPhone Safari. Install/open the Home Screen app in the intended storage context, then sign in with the same account. Confirm subject/deck/item and attempt/bookmark counts match Windows. Never transfer private CSVs through GitHub assets.
3. Answer one question and rate a flashcard on iPhone. Reopen/focus Windows, Sync now, and confirm both new attempts appear once. Make simultaneous independent reviews on both devices; retain both histories and explicitly resolve any session-state conflict.
4. On iPhone, go offline, study and close/reopen the installed app. Confirm saved state, then reconnect and verify pending replay once. Repeat with Windows temporarily offline. Expired tokens must pause cloud access while retaining cached local study.
5. Sign out on one device and check the previous account's material is absent from guest mode. Sign into a second disposable account and verify its independent empty library. Sign back into the first and verify its retained cloud library. Check another tab in the same browser also signs out.
6. Export a backup and restore it into its own account through review. Confirm no duplicate progress. For existing guest material, explicitly review the merge, verify on the second device and retain the independent backup until cloud persistence is confirmed.
7. Request a reset in the intended browser and open its actual delivered link there. Update the password, sign out and sign in with it; verify a normal restart retains the session.
8. Verify deletion using a separate disposable application account containing only expendable test material, its password and typed `DELETE`. Never delete the primary Gmail-backed study account or its real progress as an acceptance test. Verify the disposable account's owned cloud rows disappear and the primary account is unaffected. If a second eligible email is unavailable, plan a user-controlled Dashboard Auth test-user setup without inviting unrelated people to the organisation or assuming email delivery; verify that setup before using it. Old offline caches on other devices and sealed guest recovery copies are not remotely erasable.

Gate: record device/browser versions, expected/actual counts and each outcome, without credentials or personal question text. Real iPhone, Home Screen retention, Files handling, email delivery and installed-PWA callback behavior cannot be certified by Windows browser emulation.

## Recovery and free-plan boundaries

No resets or silent clearing. Keep external JSON backups before migration/release. Free projects can pause after inactivity and downloadable provider backups are not included. Monitor Free limits rather than automatically upgrading; see [current pricing](https://supabase.com/pricing). Browser offline caches/tokens are not encrypted against access to the OS/browser profile. Use separate profiles on shared devices and sign out. Native iOS packaging still needs secure token storage/callback adapters and a real Mac/iPhone build; this is a PWA release.
