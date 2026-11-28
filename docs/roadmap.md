# Milestone roadmap

Current next step: complete [guided Free hosted setup](production-setup.md), obtain actual Windows/iPhone and email-delivery acceptance, then publish the reviewed audit fixes only after explicit permission. The cloud integration is implemented locally; hosted readiness is not inferred from local tests.

## 01 — Application foundation (implemented)

- React/TypeScript/Vite/Ionic shell, one-handed navigation, light/dark themes, safe-area layout and local examples.
- Independent subjects, lectures and decks; rename/reorganisation; CSV preview, validation, duplicates, append-only import and content export.
- Pure assessment engine with exact, positive, penalised and inspected legacy policies; canonical answer mapping and fixed True/False ordering.
- Endless Quick Practice, bookmarks, filters, saved sessions and immediate explanations.
- Reveal/rate flashcards, Again repetition and durable recall history.
- Configurable unique-question mock exams with optional absolute deadlines, delayed feedback, final scores and mistake review.
- Local history and subject/deck summaries, versioned Dexie storage, migration tests, additive versioned JSON backup/restore.
- Installable PWA manifest/icons, asset precache, explicit updates and Capacitor configuration.
- Automated tests, source documentation, Windows commands and optional manual Pages deployment workflow.

Real iPhone installation, update lifecycle and native-device acceptance remain manual release gates; browser emulation is not a device certification. See validation notes.

## 02 — Daily-use hardening

Use real imported subjects for several weeks. Validate Safari/Home Screen storage retention and backup recovery on the user’s iPhone. Improve import diagnostics based on actual problematic files, and exercise larger libraries. Add small content-editing/versioning tools with history-safe behavior, deliberate archive/delete plus recovery, and optional accessible search improvements. Add session completion controls for endless practice only if the daily workflow needs them.

Acceptance: an independently restored backup preserves counts and attempt scores, an offline cold start works on the target phone, and an application update preserves active sessions. Fix concrete usability issues before adding study algorithms.

## 03 — Evidence-based review scheduling

Introduce an explicit scheduling model and migrate legacy aggregate SM-2 state only with documented semantics. Use actual recall history to schedule repetition. Optional per-subject policy presets and confidence collection can build on the existing assessment/filter contracts. Avoid inventing exam-readiness numbers before there is enough evidence to validate them.

Acceptance: independently testable scheduler, stable historical attempts, versioned migrations, transparent due dates and user-controlled settings. Adaptive selection remains explainable and works fully offline.

## 04 — Native iOS delivery (when hardware and distribution justify it)

Generate the native project on macOS, validate Capacitor 7 or perform a coordinated upgrade, implement native file/share and SQLite adapters as needed, transfer JSON backups, sign and test a real binary. Choose personal signing, TestFlight or App Store according to actual needs and budget. Follow the [native migration guide](native-ios.md).

Acceptance: successful Xcode build, physical-device test, storage migration round trip, offline cold startup and signed distribution verification. No native compatibility claim before these pass.

## Explicitly deferred

Optional Supabase accounts and cloud sync are now implemented in the separately requested backend milestone; see [setup and validation](accounts-and-sync.md). Paid services, AI generation, social features, gamification and complex mathematical rendering remain deferred. Legacy image binaries and old terminal typing/hint/stage modes are preserved only as source metadata where applicable; introduce those workflows only through a separately scoped milestone.
