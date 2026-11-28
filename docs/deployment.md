# Live PWA deployment

The new backend production audit and release configuration are documented in [production readiness](production-readiness.md) and [guided hosted setup](production-setup.md). The Pages workflow now requires an explicit cloud/guest choice, runs the reusable validation workflow (including isolated Supabase), and checks cloud environment/redirect configuration before publication. These new changes have not been committed, pushed or deployed.

The backend/auth/sync feature is local and has not changed this live release. Its hosted Supabase project, migrations, email settings, deletion function and public GitHub Actions variables must be configured before a separately authorised publication. See [hosted account setup](accounts-and-sync.md).

## Address and first publication

**https://tbhrobrecht.github.io/study-compass/**

Published on 28 November 2026 using the existing public repository's manually triggered GitHub Pages workflow. HTTPS enforcement is enabled. The app is hosted by GitHub and does not depend on the development laptop remaining switched on.

- Repository: `tbhrobrecht/study-compass`
- Published source: `d70d754ce01e1fca263da4ad8b810c2b36d5af55`
- Workflow: [Publish StudyCompass, run 46113099174](https://github.com/tbhrobrecht/study-compass/actions/runs/46113099174)
- Build checks: clean installation, TypeScript, ESLint, unit tests and production build passed on GitHub before deployment.
- Live acceptance: all four mobile Chromium/WebKit checks passed, covering HTTPS assets/install metadata and saved practice recovery after all test-context network connections were blocked. Local type checks and lint also passed for the deployment test tools.
- Build base path: `/study-compass/`; only compiled `dist/` assets are deployed.

No new source commit or push was required for this deployment. Personal CSV material, the Entrepreneurship backup and browser attempt history were not uploaded to Pages.

## Use on iPhone

1. Open the live HTTPS address in **Safari**.
2. Use **Share → Add to Home Screen**, enable **Open as Web App** if offered, and confirm.
3. Open StudyCompass from the new Home Screen icon while online. Wait for the offline-ready message.
4. Transfer a backup file to the iPhone's Files app, for example through your own iCloud Drive folder. For the first Entrepreneurship subject, the prepared file on the development computer is `local-data/entrepreneurship/studycompass-import.json`.
5. In the installed app, open **Settings → Choose backup to restore**, pick that JSON file, review its counts, and select **Merge backup**. It contains one Entrepreneurship subject, one deck and 336 questions, with no practice attempts. For later transfers that should include actual progress, export a fresh full backup from the app where you have been studying.
6. Open Study and begin Quick Practice. Test relaunching in Airplane Mode before relying on offline availability.

The live site starts with a separate library from `localhost` and the VS Code preview. Imported content lives in that browser/installed app's IndexedDB. It is not automatically synchronised between devices. Install first, then import in the installed app; Safari tabs and Home Screen web apps can have separate storage contexts. Keep external backups of learning progress.

Physical iPhone installation, Files handling, safe areas and real-device Airplane Mode checks remain manual. Browser tests do not certify a native iOS build.

## Recheck the live deployment

```powershell
$env:STUDYCOMPASS_DEPLOY_URL = 'https://tbhrobrecht.github.io/study-compass/'
npx.cmd playwright test --config playwright.deploy.config.ts --project=mobile-chromium --project=mobile-webkit --workers=2
Remove-Item Env:STUDYCOMPASS_DEPLOY_URL
```

These checks use isolated test contexts and the bundled example deck. They verify HTTPS startup, JavaScript execution, manifest scope/start URL, icon/CSS/service-worker responses and saved-session recovery. Offline checks pass HTTPS traffic through a test-only CONNECT relay, then close its tunnels and reject new connections. This blocks service-worker traffic as well as page traffic; a noncached network probe must fail before the reload assertion. TLS remains end to end, and the user's browser/network settings are not changed. This avoids WebKit's documented offline-emulation defect. Personal study content is not sent through these tests.

## Future releases

After a reviewed source update reaches `main`, open **Actions → Publish StudyCompass → Run workflow**. The workflow is manual; an ordinary push currently runs validation but does not publish a new website version. Keep the same URL so the installed PWA can detect updates. The app prompts before activating an update; leave study screens and save edits before accepting it.

Keep the generated manifest, service worker and icons in the Pages artifact. Do not copy local study data into `public/` or `dist/` to make it appear on another device; use backup/restore.

## CI maintenance discovered during deployment

The previous separate **Validate StudyCompass** runs failed before running tests because `ubuntu-latest` had moved to Ubuntu 26.04, unsupported by the pinned Playwright 1.56 browser installer. The audited CI workflow pins `ubuntu-24.04`, which that version supports. This maintenance fix is included in the backend feature-branch release authorised by the user; see [production readiness](production-readiness.md) and the validation run for that release commit. The earlier Pages publication used the source described above and passed its own build gates; publication of the audited backend revision is a separate permission stage.
