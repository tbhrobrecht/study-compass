# StudyCompass contributor instructions

## Scope

Offline-first personal study PWA. Guest mode must work without accounts or servers. Optional Supabase accounts synchronise explicitly associated data; never require sign-in to access a guest library. Avoid subscriptions, telemetry and external AI services. Maintain Windows development support. Do not commit, push or publish unless the user explicitly requests it.

## Structure

- `src/domain`: pure TypeScript assessment, CSV, validation, session selection and statistics. No DOM, Capacitor or database imports.
- `src/ports`: platform-neutral storage and device contracts. `File` is currently an adapter input; isolate picker/download behavior in the platform layer.
- `src/storage`: Dexie/IndexedDB adapter and versioned migrations. A future SQLite adapter implements the same port.
- `src/platform`: browser/device adapters. Add native integrations here, not in scoring or persistence policies.
- `src/presentation`: Ionic/React screens. Persistence completes before the UI advances.

## Invariants

- Answer selections use original option IDs, never display positions. Preserve the stored display order across reloads; keep actual True/False ordering fixed.
- Scores are fractions in [0,1]. Duplicate selections and answer order cannot change credit. Penalised default: max(0, (correct − incorrect) / correct answers). Legacy multi-answer scoring uses a fixed 0.25 wrong-answer penalty; keep it a distinct policy.
- Import into a deck atomically; do not replace existing study material or attempts. Compare canonical content for duplicates, scoped to the destination deck. Keep stable random IDs after first insertion.
- Commit attempts and session state together; check expected revision to reject stale windows. Never silently reset storage when an operation fails.
- Backups are versioned and runtime validated, including references and scores. Restore additively in one transaction; reject immutable ID conflicts. Never clear tables as a shortcut.
- Account caches are separate databases. Revoke access and unmount the old account before switching scope. Never expose a previous account's library through guest mode.
- Account writes and their outbox entries commit in one local transaction. Cloud acknowledgements must not discard newer edits. Use server versions for conflicts, never client timestamps for last-write-wins.
- Only publishable/anon Supabase keys belong in Vite configuration. Privileged credentials are restricted to server-side Edge Functions. Cloud ownership always comes from auth.uid(), never a supplied owner ID.
- Keep old database schema versions. Add explicit versioned upgrades and migration tests for data-shape changes. Never fix a migration by deleting the database.
- Legacy optional CSV columns must survive import/export as metadata. Legacy paths are data, never executable or automatically fetched content.
- Render text through React; never use untrusted HTML. Keep bundles, icons and fonts local for offline use.
- Touch controls need at least 44×44 CSS pixels, visible focus, usable labels, sufficient contrast and safe-area spacing. Support 320px width, dark mode and reduced motion.
- Do not claim native iOS support was tested without an actual build and device run.

## Commands

Use `npm.cmd` and `npx.cmd` in Windows PowerShell when execution policy blocks npm.ps1. Install with `npm.cmd ci`.

Run `npm.cmd run typecheck`, `npm.cmd run lint`, `npm.cmd test`, `npm.cmd run build`, then `npm.cmd run test:e2e`. Install test browsers per README. Browser tests depend on the production build. Fix failures and inspect screenshots after layout changes. See `docs/validation.md` for manual iPhone release checks.

Use `rg` for source searches. Keep changes focused; do not modify any sibling legacy repository. Before changing compatibility, read `docs/csv-formats.md` and tests. The inspected legacy source was `../studyyyy`; its original files are outside this project and are not a runtime dependency. Do not copy private CSV material into fixtures or deploy artifacts.
