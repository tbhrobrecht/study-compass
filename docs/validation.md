# Validation record and release checklist

The current backend production audit includes 95 passing unit tests, five passing isolated Supabase integration workflows, fresh SQL bootstrap verification and a production subpath/configuration gate. Coverage includes races, dependency blocking, migration confirmation, bookmark removal, bounded session/response waits and replay after a lost bulk-upload acknowledgement. See [current readiness results](production-readiness.md); the records below describe earlier milestones.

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
