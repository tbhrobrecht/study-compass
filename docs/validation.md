# Validation record and release checklist

## Language import pre-push audit — 29 November 2026

Reviewed local changes on `feature/learning-categories`, including Excel/CSV import, optional vocabulary columns, storage, backups, sync, browser behavior and release artifacts. No commit, push, publication or hosted database access was performed. The existing local documentation edit recording the user's hosted migration outcome was preserved. This audit needs no additional SQL migration beyond the existing learning-categories migration.

| Finding | Resolution |
| --- | --- |
| Excel parsing could block the main thread; compressed file size did not bound expansion | Read in a local worker, terminate stalled parsing after 30 seconds, and reject oversized archives/worksheet output. Tests cover an invalid workbook, blank optional cells, Unicode, numbers, booleans, expanded archive rejection and a stalled worker. See [import limits](csv-formats.md). |
| Large closed sets built every material row, including optional language details | Render material on demand in batches of 50; search scans the entire set. Actual browser checks import 2,500 synthetic cards, reveal more results and find the final card on a 320px screen. Screenshots were inspected. |
| Matching cloud acknowledgements and download echoes rewrote unchanged records and incremented local session revisions | Retain the already committed local row for its matching acknowledgement and skip an already installed server version when no local write is pending. Regression verifies no item/session updates or revision changes; newer-edit and canonical-remapping regressions remain passing. |
| WebKit's static example-file download failed offline despite a cached file | Fetch the example through the service worker, then download a local Blob with a UTF-8 BOM. All three production-subpath browser checks stop their server before importing Excel and downloading an example. |
| A missing optional metadata column named `constructor` exported an inherited JavaScript value | Export only owned row properties, using an empty cell for absent metadata. A mixed-import regression verifies the source value and blank survive export/reimport. |
| Account automation could submit a backup while its input was still disabled by a preceding download | Wait for the actual restore input to become enabled before submitting. The affected WebKit journey passed on rerun. Release-browser output is also isolated from other test reports. |

| Final local verification | Result |
| --- | --- |
| Clean lockfile install, TypeScript, ESLint and production/PWA build | Passed |
| Unit suite | 112 passed; eight opt-in backend cases exercised separately |
| Actual isolated Supabase/PostgreSQL suite | Eight passed, including ownership/RLS, score validation, retry/deduplication, HSK metadata and all ECMAScript trim characters |
| Full-size language transfer | 2,500 synthetic cards imported, uploaded, downloaded to a fresh local account cache, backed up and deduplicated on reimport; no private dataset used |
| Standard browser suite | 45 passed on mobile Chromium, desktop Chromium and Windows WebKit; six account cases exercised separately |
| Authenticated browser workflows | All six passed across focused runs: registration, guest merge, two-device sync, offline replay, account isolation, password recovery, deletion and bulk timeout/recovery |
| Production release gate | Four invalid configurations rejected; Pages subpath build and privileged-credential scan passed; three offline workbook/example browser checks passed |
| Fresh SQL bootstrap | Ten security checks passed in a disposable local PostgreSQL database; replay safely rejected; generated SQL matches the tracked bootstrap |
| Production dependency audit | Zero known runtime advisories; the three previously recorded moderate development-tool advisories remain |

The initial parallel runs exposed a shared Playwright artifact-directory collision and contention in the large fake-IndexedDB test. Reports were isolated and the relevant checks rerun; the final large backend run completed successfully without competing browser jobs. These timings are local test evidence, not a hosted or physical-iPhone performance guarantee. GitHub CI must still pass on the pushed revision. Live hosted acceptance, email delivery and the physical iPhone/Safari/PWA release gates below remain separate; no native iOS build or device run is claimed.

## Earlier validation records

The earlier backend production audit includes 95 passing unit tests, five passing isolated Supabase integration workflows, fresh SQL bootstrap verification and a production subpath/configuration gate. Coverage includes races, dependency blocking, migration confirmation, bookmark removal, bounded session/response waits and replay after a lost bulk-upload acknowledgement. See [readiness results](production-readiness.md); the records below describe earlier milestones.

The sync-recovery revision passed 30 browser checks across focused runs: 21 study/PWA checks, three real-CSV checks, three account journeys and three dedicated full-size restore/timeout/download checks. Each workflow runs on mobile Chromium, desktop Chromium and Windows WebKit. The added browser checks require actual transfer of all 336 questions into a fresh context, not an initial zero-pending status. Type checking, ESLint and production builds passed. Hosted 336-item upload/download is confirmed by the user's normal/private-window check; manual hosted offline testing was deferred at the user's request. Physical iPhone acceptance remains outstanding.

Milestone 01, 28 November 2026. Automated checks run on Windows with Node 22.18.0.

The foundation results below are retained as a historical record. The backend milestone adds 81 passing unit tests in total, 4 passing opt-in real Supabase tests, and 3 passing account browser workflows in addition to the original 21 browser checks. Account browser acceptance includes local email password recovery, authenticated backup restore and logout across tabs. See the [backend delivery report](backend-milestone.md) for current setup and release limits. Default runs intentionally skip backend integration checks unless the isolated local stack is enabled.

## Results

- Clean `npm.cmd ci`: passed using the provided lockfile.
- TypeScript type check and ESLint: passed.
- Vitest: **59 tests passed** across four files.
- Production build: passed, including manifest, PNG icons and Workbox precache (approximately 728 KiB of cached assets, before transport compression).
- A separate `/study-compass/` subpath production build also passed. Asset URLs, manifest start/scope and icon files were checked; actual GitHub deployment remains manual.
- Playwright: **21 tests passed**, comprising seven workflows in each of mobile Chromium, desktop Chromium and mobile WebKit. Mobile home/practice screenshots were visually inspected. There are no skipped browser checks.
- Runtime dependency audit (`npm.cmd audit --omit=dev`): **0 vulnerabilities**.
- The full development-tool audit still reports **3 moderate** transitive advisories in Workbox build tooling (`workbox-build`, `glob`, `minimatch`). Compatible `npm audit fix` did not resolve them; no forced major-version overrides were applied. These tools are not shipped as runtime code. Recheck when upgrading PWA tooling. The production build also emits harmless third-party Zod comment-annotation warnings; Rollup removes the comments.
- No commits, pushes or external deployment were performed. CI and Pages workflows are provided but have not been run on GitHub.

## Automated coverage

Unit/integration tests use Vitest and fake IndexedDB; browser tests use the compiled production output, Chromium (Microsoft Edge on this Windows machine) and Playwright WebKit. WebKit is a useful Safari-engine check, not an actual iPhone or WKWebView test.

The offline workflow uses a dedicated static server which is shut down before reloading. Chromium additionally uses browser offline emulation. WebKit uses actual server unavailability because Playwright’s `setOffline(true)` incorrectly rejects even service-worker-generated navigation responses; this is a [documented upstream issue](https://github.com/microsoft/playwright/issues/42775). No offline assertion is skipped: both engines must restore the cached application and session with their static host stopped.

| Area | Evidence |
| --- | --- |
| Assessment | Exact, positive, penalised and Python legacy formulas; single/multi/True-False; all 16 answer subsets; order and duplicate invariance; invalid references |
| Randomisation | Canonical correct IDs preserved through shuffled positions; fixed actual True/False order; arbitrary two-option shuffling |
| CSV | Two-column vocabulary, formulas, original/extended MCQ, UTF-8 BOM, mathematical symbols, multiline/quotes/commas, metadata, malformed rows, empty content, duplicate detection, export round trips |
| Storage | Reopen recovery, additive imports, independent decks, rollback on insertion failure, atomic attempt/session writes, stale-window rejection, hierarchy checks |
| Migration/backup | v1→v2 upgrade preserving data; versioned JSON round trip and idempotent merge; local-state priority; invalid schemas, references, scores and ID conflicts rejected |
| Browser workflows | Quick Practice draft/feedback/bookmarks survive reload offline; import preview/errors/duplicates and export; forgotten flashcard repetition; exams without immediate feedback, resume and final unanswered scoring; restore in a new browser context; persistent theme |
| Responsive UI | 320/390/430/1280px widths, large primary/answer touch targets, mobile screenshots |

## Commands

The optional backend milestone adds mocked account/sync tests plus opt-in real local Supabase integration and account browser suites. See [Windows setup and commands](accounts-and-sync.md). Default tests do not connect to hosted Supabase. Native builds and real email delivery remain manual checks.

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npm.cmd run test:e2e -- --workers=2
npm.cmd audit --omit=dev
```

The browser suite starts and stops a local production preview server automatically. It uses isolated browser contexts and its own example/imported data. It does not touch a real user library. Reports and screenshots are under ignored `playwright-report/` and `test-results/`.

## Manual iPhone release gates

These remain manual because there is no physical iPhone, macOS or native Xcode build in this environment:

- Deploy HTTPS with a stable address; install through Safari → Share → Add to Home Screen. Check manifest name, icon, standalone display, notch/home-indicator safe areas and one-handed navigation.
- Launch online once, wait for the offline-ready notification, import real legacy decks, then use Airplane Mode. Verify cold relaunch, flashcards, explanations, bookmarking, filter selection and saved answers.
- Verify Files/iCloud CSV selection, UTF-8 errors, download/share behavior, JSON backup availability outside the app and restoration into a separate empty installation. Compare material and attempt counts.
- Submit a timed exam, background/force-close before expiry, then reopen after the deadline. Check that no immediate explanations were revealed, saved selections are graded and remaining unanswered questions receive zero.
- Deploy an updated build to the **same** URL while a saved session exists. Return online, reopen if needed, wait for the update prompt, leave/save the study screen, update, and verify library, selected IDs, option order, policy, bookmarks and history remain.
- Verify VoiceOver names and focus, keyboard navigation with an external keyboard, large text, dark/light/system mode, 200% zoom, landscape and the smallest intended iPhone screen.
- Check the browser’s storage-retention behavior after several days. Keep external backups regardless of persistent-storage status. Safari tab and Home Screen app storage may differ.

Native compilation, signing, SQLite migration and App Store/TestFlight distribution are unverified and require the separate native milestone.

## Known scope limits

No spaced-repetition scheduler, native notifications/haptics, inline item editor, delete/archive UI, image-binary import/rendering or legacy terminal typing/hint stages. Legacy review fields survive as metadata but do not appear as invented attempt history. Timed practice depends on the device wall clock. Whole-file CSV/JSON import is capped at 20 MB. Statistics load the personal library into memory; very large datasets need pagination/streaming work in a later milestone. Additive backups are recovery/transfer files, not bidirectional synchronisation.
