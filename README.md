# StudyCompass

For the current backend release, start with the [production-readiness audit](docs/production-readiness.md) and follow the [guided Free Supabase setup](docs/production-setup.md) one confirmed stage at a time. Hosted connectivity and iPhone acceptance remain manual; this audit has not changed the live release.

A mobile-first, offline-first study app for short pockets of focus. Built for a personal iPhone workflow with React, TypeScript, Vite, Ionic React, Capacitor and Dexie/IndexedDB. No backend, account, analytics, external fonts or AI service is required.

Optional Supabase email accounts and offline-first cloud sync are implemented on this branch. See [accounts, database setup and sync recovery](docs/accounts-and-sync.md). Guest mode still works without configuration. This backend milestone has not been deployed; the live release below remains unchanged.

The [backend delivery report](docs/backend-milestone.md) records implementation, automated validation and remaining hosted/native release work.

**Live app:** [tbhrobrecht.github.io/study-compass](https://tbhrobrecht.github.io/study-compass/). Open this address in Safari on your iPhone and add it to the Home Screen. Import a backup in the installed app to transfer your existing local library. See [deployment and phone setup](docs/deployment.md).

## Run on Windows

Install Node.js 22.12+ (Node 22 LTS is recommended) and open PowerShell in this directory:

```powershell
npm.cmd ci
npm.cmd run dev
```

Open the Local URL printed by Vite, usually `http://localhost:5173`. Use `npm.cmd`/`npx.cmd` on Windows if PowerShell blocks the `.ps1` wrappers. No Python environment is needed. Stop the server with Ctrl+C.

To test the actual offline application, use a production build:

```powershell
npm.cmd run build
npm.cmd run preview -- --port 4173
```

Open `http://localhost:4173`, wait for **StudyCompass is ready for offline use**, import material, then disconnect and reload. The development server deliberately does not install a service worker. IndexedDB belongs to an origin (scheme, host and port): `localhost:5173`, `localhost:4173`, a LAN IP and the deployed address have separate libraries. Use JSON backup/restore to move between them.

The Network URL from the development server can preview the UI over local Wi-Fi if Windows Firewall permits it. Plain HTTP on a LAN IP does **not** provide a reliable installable/offline iPhone PWA; use deployed HTTPS for installation.

## Study

Choose **Subjects** or **Languages** in Study, Library, and Progress. Both categories support flashcards and questions. Languages adds bidirectional translation, typed answers, and pronunciation. See [learning categories](docs/learning-categories.md).

- **Study:** start Quick Practice immediately, reveal and rate flashcards, or configure a mock exam. Expand **Choose what to practise** for language or subject, topic, learning set, incorrect-question and bookmark filters. Filters apply to new sessions; an existing session resumes its saved selection and policy.
- **Quick Practice:** choose answers, tap **Check answer**, read feedback, then tap **Next question**. Multi-answer questions allow several selections. Option order is randomised once per question and stored; True/False remains fixed. Practice cycles indefinitely.
- **Flashcards:** tap the card or **Reveal answer**. Rate Again, Hard, Good or Easy. Again cards return at the end until remembered. Every rating is stored. This milestone does not schedule SM-2 reviews.
- **Mock exam:** choose a language or subject, topic and learning set, question count, time limit (0 = none) and scoring policy. The count is capped to available unique questions. No feedback appears during the exam. Finishing grades the saved current selection and records unanswered questions with zero points. Timers continue while closed; expiry is checked on reopening.
- **Progress:** language, subject, and learning set statistics, seven-day activity, recall/score history, saved sessions, exam results and mistake review. Exact recall is tracked separately from partial credit.
- Sessions automatically resume on startup. **Save & leave** returns home without discarding them; the home Resume action opens the most recently updated active session in the selected category. Other sessions remain in Progress.

## Import existing material

1. In **Library**, create a language or subject, optionally a topic, then a learning set.
2. Choose the destination learning set under **Import a CSV**, then select a UTF-8 CSV file from Windows or the iPhone Files picker.
3. Review the row preview, errors, metadata warnings and duplicate count. Fix all errors before importing; partial invalid files are never committed.
4. Tap **Import … new items**. Existing IDs, answers and review history remain intact. Importing the same content into another deck creates an independent study set.

Both two-column vocabulary and optional formula formats work, as do original and explanation-extended MCQ files. Standard quoted commas, escaped quotes, multiline text and mathematical symbols are supported. Download example files from the import panel, or see [CSV formats](docs/csv-formats.md).

Use **Edit** to rename or reorganise your collection. Move a learning set by changing its language or subject and topic. Move sets out of a topic before changing its language or subject. Under a learning set’s **View & export**, export questions or cards as separate CSV files. CSV exports contain content and retained legacy metadata; full StudyCompass progress travels in JSON backups.

## Back up and restore

In **Settings**, choose **Download full backup** and save the JSON somewhere outside browser storage (for example Files/iCloud Drive or your computer). Check that the download completed. Back up regularly and before changing addresses, devices or browser data.

To restore, choose the JSON file under **Choose backup to restore**, review the counts, and tap **Merge backup**. The app validates version, structure, relationships and scores before a single transaction adds missing records. Existing local records take priority. Conflicting immutable item or attempt IDs reject the whole merge. Restoring into an empty installation transfers the entire library, progress and preferences. An additive merge intentionally does not overwrite newer local session positions or settings.

Storage is local and unencrypted. Private browsing, storage pressure, clearing site data or removing the app can lose data. **Request persistent storage** asks the browser for stronger retention; granting it depends on the browser and does not replace backups. No destructive reset/delete control is provided in this milestone.

## Deploy with free static hosting

The build output in `dist/` is entirely static. Hosting serves application assets; it does not receive your imported study library. Keep your personal decks and backups out of public source control. The app is deployed through GitHub Pages; its first deployment is recorded in [deployment notes](docs/deployment.md).

An optional, manually triggered GitHub Pages workflow is included at [.github/workflows/pages.yml](.github/workflows/pages.yml):

1. When you are ready to publish, put this source in a **public** GitHub repository of your choosing. This delivery did not commit or push it. GitHub Pages is available for public repositories on GitHub Free; check the provider’s current terms and quotas.
2. In the repository, open **Settings → Pages → Build and deployment → Source → GitHub Actions**.
3. Open **Actions → Publish StudyCompass → Run workflow** and choose the branch containing this source. The workflow tests, builds with the repository subpath, uploads `dist/`, and deploys Pages. No private study content is bundled by the app.
4. Use the HTTPS URL shown by the deployment, normally `https://YOUR-NAME.github.io/YOUR-REPO/`. Keep that exact origin and path stable for later updates.
5. Wait for offline-ready, import a small deck, disconnect and verify it still opens before relying on it.

For a root-domain deployment on another static host, use `npm.cmd ci` as installation, `npm.cmd run build` as build command and `dist` as the public directory. For a subdirectory, build in PowerShell with:

```powershell
$env:BASE_PATH = '/study-compass/'
npm.cmd run build
Remove-Item Env:BASE_PATH
```

Upload **the contents** of `dist`, including `sw.js`, icons and the manifest. Serve HTTPS, correct JavaScript MIME types, and avoid long caching of `index.html` and `sw.js`. The app uses internal screens at one URL, so no server route rewrites are needed. New versions show an **Update app** prompt. Leave the active study screen and save edits before updating; local data is retained. See the [Vite deployment guide](https://vite.dev/guide/static-deploy), [GitHub Pages source settings](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site) and [GitHub Pages availability](https://docs.github.com/en/pages/getting-started-with-github-pages/about-github-pages).

## Install on iPhone

1. Open your deployed **HTTPS** URL in Safari.
2. Tap **Share → Add to Home Screen**, confirm the name, then tap **Add**. If Safari offers **Open as Web App**, enable it.
3. Launch from the Home Screen icon while online and wait for the offline-ready message. Import your CSV files there. Do not assume a Safari tab and installed web app share data in every iOS version.
4. Enable Airplane Mode and check practice, flashcards, relaunch and backup access. Restore a backup in the installed app if you first imported through another browser context.

Apple’s installation steps are documented in its [iPhone web app guide](https://support.apple.com/guide/iphone/turn-a-website-into-an-app-iph42ab2f3a7/ios). No Apple Developer membership is needed for this PWA workflow.

## Validate

```powershell
npm.cmd run typecheck
npm.cmd run lint
npm.cmd test
npm.cmd run build
npx.cmd playwright install webkit
npm.cmd run test:e2e
```

Windows browser tests use installed Microsoft Edge for Chromium and Playwright WebKit with an iPhone viewport. If Edge is unavailable, run `npx.cmd playwright install chromium webkit` and set `$env:PLAYWRIGHT_CHANNEL = 'chromium'` before the test command. On Linux CI, run `npx playwright install --with-deps chromium webkit`. `npm.cmd run check` performs the full sequence (browsers must already be installed). Preview tests always use production `dist`; rebuild after changes.

Tests cover legacy CSV, malformed imports, Unicode/quoting, scoring, option mapping, duplicates, transactions, conflicting sessions, schema migration, backups, offline reload, responsive layouts, flashcards and exams. [Validation and manual checks](docs/validation.md) records the verified scope and remaining device checks.

## Architecture and next milestones

- [Architecture and data contracts](docs/architecture.md)
- [CSV format reference and legacy compatibility](docs/csv-formats.md)
- [First real subject validation and private import package](docs/real-material-validation.md)
- [Native iOS migration](docs/native-ios.md)
- [Milestone roadmap](docs/roadmap.md)
- [Contributor instructions](AGENTS.md)

Capacitor is configured with `webDir: 'dist'`; native integration is prepared, not verified. iOS compilation and device testing require a Mac, Xcode and signing setup. See the native migration guide for the storage transfer plan and distribution requirements.
