# Future native iOS migration

The optional account milestone adds `AuthPort`, `CloudPort` and token-storage boundaries. Before native release, implement an allowlisted universal/app-link PKCE callback and a secure Keychain token adapter; test app URL opening, refresh, background/reconnect and logout on a real iPhone. See [account/native boundaries](accounts-and-sync.md). Web localStorage token persistence is not the native security implementation.

This milestone configures Capacitor but does not include a generated `ios/` project, native SQLite adapter, native build, signing setup or device validation. Windows PWA development cannot verify a native iOS binary.

## Build and signing prerequisites

Use a Mac capable of running the Xcode version supported by the installed Capacitor major. The project currently uses Capacitor 7; consult its [versioned iOS documentation](https://capacitorjs.com/docs/v7/ios) and [environment setup](https://capacitorjs.com/docs/v7/getting-started/environment-setup), rather than mixing current-major plugins into it. A later upgrade should update core, CLI, iOS platform and plugins together and rerun all checks. Prepare the required Apple command-line tools and native dependency manager for the chosen Capacitor configuration.

On that Mac, starting from this source:

```sh
npm ci
# Choose @capacitor/ios in the same major and compatible patch as core/CLI.
npm install @capacitor/ios@7
npm run build
npx cap add ios
npx cap sync ios
npx cap open ios
```

Build at the root path (unset `BASE_PATH` left from Pages builds). Review the app identifier in `capacitor.config.ts` before first distribution; choose a unique reverse-domain identifier you control. After source changes, rebuild and run `npx cap sync ios` before building in Xcode. The native shell bundles `dist/`; it should not point at the development server. Service-worker registration is skipped on native platforms.

In Xcode, select the signing team, bundle identifier and target device, resolve signing, and run on a physical iPhone. A free Apple account supports limited personal device development with provisioning restrictions. App Store/TestFlight distribution requires enrollment in the appropriate Apple Developer Program and its applicable terms/fees; see [Apple’s account overview](https://developer.apple.com/help/account/basics/about-your-developer-account). Review current platform SDK, signing, privacy manifest and App Review requirements when distribution actually begins. No membership, certificate or paid build service is required for the current PWA.

## Storage transfer

PWA and WKWebView data stores are separate. Never expect the native app to read Safari’s IndexedDB, and never delete the PWA’s data during transfer.

1. In the installed PWA, finish pending writes and export a full version-1 JSON backup. Keep a second copy outside the device.
2. Implement a native `StudyStorage` adapter using a maintained SQLite Capacitor plugin, or validate the existing IndexedDB adapter in WKWebView as an interim option. Choose and audit the plugin when doing this work; this project does not preinstall one speculatively.
3. Keep UUIDs, canonical option IDs, timestamps, score policies, attempt/session relationships and backup version semantics unchanged. Create relational indexes and foreign-key constraints corresponding to the domain model.
4. Implement each multi-record operation as one SQLite transaction. Mirror duplicate checks, optimistic session revision handling, rollback behavior and additive restoration. Port the adapter contract tests to the new adapter; domain tests should run unchanged.
5. Add a native device adapter for Files import/export/share and retention behavior. It must return/read the same UTF-8 content and JSON contract, even if its picker interface changes.
6. Import the backup into the native app, validate every relationship, compare subject/deck/item/attempt/bookmark counts and scores, and export it again. Verify semantic equivalence, allowing only ordering of table arrays and `exportedAt` to differ.
7. Test a killed/reopened application during practice, draft multi-answer selection, exam expiry, disk write failure, offline startup and a future SQLite schema upgrade on a real phone. Keep the original backup and PWA until these checks pass.

## Native acceptance checks

Verify the iOS safe area and keyboard with long questions, a small iPhone, landscape, large system text, VoiceOver and dark mode. Verify file-picker access to local and iCloud files, cancellation, actual downloaded backups, OS suspension/force-quit recovery and cold startup in Airplane Mode. Check that the app makes no study-content network requests. Validate native icon/splash assets separately from the PWA icons. Push notifications and haptics have no implementation in this milestone and should be added through explicit platform ports only when needed.
