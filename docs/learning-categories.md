# Learning categories

Study, Library, and Progress show subjects and languages together. Open a subject or language in Study, then choose a learning set and a mode. A single set opens directly. Preferences such as bookmarked or missed material are saved per set on the current device. Library manages subjects, languages, and sets. Use **Add material** or import Excel (`.xlsx`) or CSV. The existing duplicate rules apply. See [supported headers and optional language details](csv-formats.md).

Open **View & export** to browse a learning set. Material is rendered on demand in batches of 50; **Show more items** reveals the next batch. Search always checks the whole set, including items outside the visible batch. This keeps large vocabulary libraries usable while retaining complete exports.

A language stores two language tags, such as `fr-FR` and `en`. Both card exercises use the selected direction for the whole session. Typed answers require the stored spelling, including case, accents, and punctuation. Comparison ignores surrounding whitespace and normalises Unicode and line endings. Each submitted answer is saved with its review attempt. An unsubmitted draft can be lost on leaving or reloading the session. Quick Practice and the existing MCQ exam are available in both categories. Academic flashcards still display their formulas.

Translation sessions expose playback for the prompt and for the answer once it is visible. Settings can automatically play each new prompt. The adapter chooses a browser voice for the requested locale, with fallback to the same base language, and tries the browser default for that locale when the voice list has not loaded. Browser autoplay restrictions and installed voices vary by device. Use the Play controls when automatic playback is blocked. A voice supplied by the device may require connectivity. The app itself uses the browser speech API and has no speech service or API key.

## Architecture and migration

- The current navigation reads old topic associations as optional context on learning sets. It keeps existing deck and topic records, names and identifiers. Opening the new UI generates no migration writes or sync operations. New learning sets use a null topic reference. Saved sessions continue to use their persisted queues, filters and revisions, including historical topic scopes. Backups and cloud payloads keep their existing formats.
- An optional `language` object on the existing top-level record identifies Languages. Without it a record belongs to Subjects. Topic and learning set IDs, material, attempts, bookmarks and saved sessions retain their existing table keys.
- Dexie v4 keeps the v3 table schema. Legacy rows use their existing shape and defaults. The upgrade makes no data writes and creates no sync operations. JSON export uses backup v2. The reader accepts v1 and v2 and validates relationships and scores before merging.
- The exercise registry defines category availability, item kind, interaction, session lifecycle and settings. Translation settings are an optional discriminated session payload. Typed translation and recall share queueing, revision checks, bookmarking, results and progress. Their evaluators share the existing attempt format with a typed-response field for exact translation. The choice path still uses the original MCQ evaluator.
- To add listening, dictation, pronunciation, grammar, or sentence construction, register the interaction and its required capabilities, add a session payload where persistence is needed, and keep media access in platform adapters. Numerical, formula-completion and case-study modes can add their own item and answer types and use the same session/attempt pipeline. A future exam can compose registered exercise types. The current MCQ mock exam retains its timer, resume and scoring behavior.
- The additive Supabase migration extends the existing validation and typed-score checks. It preserves authentication, RLS, versioned push/pull, receipts, and entity order. For a future rollout, apply the SQL migration before clients write category exercises and use upgraded clients on all devices that share an account. Older clients cannot interpret typed attempts. Fresh setups use the regenerated bootstrap.

## Hosted migration outcome

29 November 2026: the user reports that the transactional learning-categories update succeeded on the existing StudyCompass Supabase project (`cbbrvizhqtdpyiweqswa`) and that the subsequent production verification query passed all ten checks. This records user-operated schema verification; the assistant did not access the hosted database. The merged source at `2b409a1` passed both GitHub CI jobs. Publication of that frontend revision and hosted acceptance of language exercises are separate steps and are not confirmed by the SQL results.

## Integration review

The branch is based on GitHub `main` at `ebb5caf`. At inspection, `design/tum-blue-ui` and `feature/backend-auth-sync` were the only other visible branch tips and both were ancestors of that commit. Subsequent work in those areas could overlap here.

| Area | Files and behavior to review |
| --- | --- |
| Design and navigation | `App.tsx`, `Library.tsx`, `SessionView.tsx`, and `styles.css` contain category, authoring, and exercise controls. Keep existing header, theme, navigation, and touch targets when reconciling future design edits. |
| Auth and sync | Dexie v4, backup validation, merge conflicts for saved exercise settings, and the new Supabase migration touch shared record contracts. Check migration numbering, validate fields in sync adapters and preserve optional metadata in receipts and merge paths. |
| Study and CSV | New exercise interactions should register in `exercises.ts` and retain the current card/MCQ import identity and results paths. Keep canonical answer IDs and the existing MCQ policies. |
