# CLAUDE.md — Vitals

Vitals is a monorepo: a native macOS hardware monitor + app manager (`apps/desktop`,
Swift/SwiftUI), its marketing site (`apps/marketing`, React + Vite + Tailwind v4, separate from the remote web app in `apps/web`), and a
shared Convex backend at the repo root (`convex/`). Tooling: bun workspaces + turbo.
License: **GPL-3.0**.

## Product philosophy (drives every decision)

1. **Don't stick out** — the app must look like Apple made it. System fonts, SF Symbols,
   native materials.
2. **Honesty over decoration** — every number is a real hardware reading. Never fake,
   smooth, or invent values. A fan at 0 rpm says so. Empty states say "Empty" or
   "Nothing found", never a fabricated number. This applies to website mock data too.
3. **Read freely, write carefully** — reading sensors is liberal; anything that writes
   (uninstall, cleanup) gets maximum caution, confirmation, and reversibility.
4. **Layers that don't leak** — Services talk to hardware and know nothing about UI.
   Models (@MainActor ObservableObject) poll and publish. Views only display.
5. **One system, not two** — when a surface (a card, a meter, a grid, a parser) shows up
   in more than one place, it is **one shared component with one set of inputs**, never a
   copy. Copies drift — two power cards end up in different orders, two temp grids gain
   different legends, two parsers disagree on an edge case. If you catch yourself pasting a
   view or re-deriving a value the model already publishes, stop and extract. Concretely
   today: **every** power card is `PowerRails`; the P/E meter is `ClusterMeter` (Dashboard +
   CPU tab); the per-core temp grid is `CoreTempGrid` (Dashboard + CPU tab); GitHub
   release parsing is `convex/lib/github.ts` (backend action + website fallback). Reuse
   first; if the existing component doesn't fit, generalize it rather than fork it.

## UI consistency (Remote clients and the website)

Any UI work in `packages/ui`, `packages/app`, `apps/mobile`, `apps/web` or `apps/marketing` must follow
**[`UI-CONSISTENCY.md`](./UI-CONSISTENCY.md)**: the Bedside tokens, the shared components in `@vitals/ui`,
the screen inventory, platform rules, motion, accessibility and the review checklist. Compose existing
components; if one is missing, add it to the kit and to that file in the same change. The desktop app keeps the
Apple native design language below.

## Workflow rules (user's explicit requirements — do not violate)

- **`nightly` is the integration branch; `main` is the default + protected Stable branch.** Every
  feature on its own branch **from `nightly`** → push → **draft PR into `nightly`** (the repo
  default is `main`, so switch the PR base to `nightly` when opening it). The user squash-merges. **`main` is
  branch-protected — PRs or pushes straight to `main` are rejected**; it moves only via
  the user's **weekly `nightly → main` (squash) promotion**, which cuts the Stable
  release. Never hand-commit to `main` (it would diverge from `nightly` and conflict the
  next squash) or directly to `nightly`. Outside/fork PRs get CI checks only — they never
  publish (publishing needs write access a fork PR can't have).
- **No comments in the desktop app or the gateway.** Swift, C and shell under `apps/desktop`
  (outside the vendored `Resources/Mole`) and TypeScript under `apps/gateway` carry no comments,
  doc comments or `MARK`s. Only tool directives stay (`swift-tools-version`, `swiftlint:`,
  `@ts-expect-error`, `oxlint-disable`, shebangs). Names and tests carry the meaning; rules
  that matter live in this file.
- **No Claude attribution anywhere**: no `Co-Authored-By`, no "Generated with Claude"
  in commits, PR bodies, or app credits. The app is credited to Syntax Lab Technology /
  Abdul Rafay (rafay99.com).
- **Test on the Dev build, never disturb Stable.** During development, build +
  install for the user to test with **`./dev.sh`** (from `apps/desktop`) — it builds
  **`Vitals Dev.app`** (bundle id `…vitals.dev`) and installs+launches it side by side
  with the user's Stable `/Applications/Vitals.app`. **Never** `ditto` a dev build over
  `/Applications/Vitals.app` or quit/relaunch the "Vitals" Stable app — that overwrites
  the user's real install. The two run at once; verify against **"Vitals Dev"**.
- Verify UI changes visually: activate the **"Vitals Dev"** window, get bounds via System
  Events (process name `"Vitals Dev"`), `screencapture -x -R<x,y,w,h>`, and read the image.
  AX-clicking SwiftUI buttons is unreliable — click by screen coordinates or use keyboard
  shortcuts (⌘1/2/3, ⌘,).

## Versioning & releases

- **Two independent version systems, one per feed.** Stable version =
  `0.<total commit count on main>`, computed in `ci.yml` and `build.sh`
  (`VITALS_VERSION` env overrides). Nightly orders strictly by `VitalsBuildNumber`
  (= the CI run number, never resets), with a cosmetic `0.<count on nightly>-nightly`
  version string — so the weekly squash divergence between `nightly`/`main` can't
  perturb Nightly ordering. Dev has no feed.
- Every push to main touching `apps/desktop/**` publishes a GitHub Release (DMG) from a
  **single pipeline** (`ci.yml`): the publish job `needs:` build, which `needs:` test +
  lint, so if any of test/lint/build fail the release is skipped — nothing is built or
  published. The release runs the **same** `swift test` everything else gates on (there is
  no separate Release workflow with its own test run that could disagree).
- The version must never go backwards (the updater compares numerically). Never switch
  to path-filtered commit counting — after the monorepo rename it would regress.
- Website + app updater both rely on `releases/latest/download/Vitals.dmg` — never
  rename the DMG asset.
- **The phone apps use the same scheme** (`apps/mobile/app.config.ts`): version `0.<commit count>`,
  and the count itself is the Android `versionCode` and iOS `buildNumber`. Each phone channel is its
  own app (package / bundle id), so each counts its own branch: Stable `main`, Nightly `nightly`, Dev
  whatever is checked out. The squash gap between `main` and `nightly` never collides. Stable and
  Nightly **refuse a shallow clone** (it counts 1) instead of shipping a wrong number; CI pins
  `VITALS_COMMIT_COUNT`. `eas.json` uses `appVersionSource: "local"` (no EAS remote counter), and
  `fingerprint.config.js` skips the version fields (`ExpoConfigVersions`). Otherwise a new version
  every commit would change the runtime and cut installed apps off from OTA updates. Never drop that
  skip. **Only Stable goes to the stores**; Nightly is never on Google Play (it would confuse users).

### Build channels (Stable + Nightly + Dev)

- `VITALS_CHANNEL` (read by `build.sh` + `make-dmg.sh`) selects the channel; **default
  `stable`**, so `ci.yml`'s release path is unaffected. The three channels:
  - **`stable`** → `Vitals.app` / `Vitals.dmg`, bundle `…vitals`, data `~/.vitals`,
    green beat icon, clean numeric version. Cask `vitals`.
  - **`nightly`** → `Vitals Nightly.app` / `Vitals-Nightly.dmg`, bundle `…vitals.nightly`,
    data `~/.vitals-nightly`, amber beat icon, version `…-nightly`, baked
    `VitalsBuildInfo` (`branch@sha`) + `VitalsBuildNumber` (`VITALS_BUILD`, CI run number).
    Cask `vitals-nightly`.
  - **`dev`** → `Vitals Dev.app`, bundle `…vitals.dev`, data `~/.vitals-dev`, violet beat icon, version `…-dev`. **Local only — never publishes a DMG (`make-dmg.sh` errors on
    `dev`) and its updater is disabled** (`Channel.updatesEnabled == false`).
  All install side by side and run at once — the single-instance guard keys off
  `Bundle.main.bundleIdentifier`.
- Everything channel-specific derives at runtime from the bundle via named `Channel`
  properties, not hardcoded `isDev` checks: `Channel.current` (reads the `VitalsChannel`
  Info.plist key), `displayName` / `badge` / `assetName` / `dataDirSuffix` / `isPrerelease`
  / `updatesEnabled` / `ordersByBuildNumber`; plus `Updater.installPath`
  (= `Bundle.main.bundlePath`).
- **Two release feeds (Dev publishes nothing).** Stable → `ci.yml` (push to `main`)
  publishes a normal release (`Vitals.dmg`, marked latest, ordered by version). Nightly →
  `nightly.yml` (push to the `nightly` branch) refreshes a **single rolling `nightly`
  pre-release** carrying `Vitals-Nightly.dmg`, fork-guarded by `github.repository ==`;
  both are test-gated. The release **title must contain `build <n>`** — the Nightly updater
  (`Updater.buildNumber`) and the website's `convex/lib/github.ts` parse it. The Nightly
  updater (`fetchLatestPrerelease`) tracks the **newest pre-release** and orders by
  `VitalsBuildNumber`. The release DMG must contain `<CFBundleName>.app`
  (`Updater.bundleInImage`).
- **App icons** are Icon Composer files at `apps/desktop/Resources/Icons/<channel>/AppIcon.icon`; `build.sh`
  compiles them with `actool` into `Assets.car` (default, dark and tinted) plus `AppIcon.icns`. They are marked
  `shared`, and the iPhone app uses the same file per channel (`ios.icon` in `apps/mobile/app.config.ts`). The Android
  icons and the splash come from `apps/mobile/scripts/brand.swift` (`swift scripts/brand.swift assets` from `apps/mobile`).
- **`./dev.sh`** builds the current branch as Dev (local, no updater). **`./nightly.sh`**
  builds it as Nightly locally next to Stable (build number 0, so it'll offer to pull the
  published Nightly).

### Code signing (Developer ID + notarization)

Published builds (Stable and Nightly) are signed with the team's **Developer ID Application**
certificate (Syntax Labs (Private) Limited, team `MGH5K382YN`) and the DMG is **notarized and
stapled**, so Gatekeeper opens them with no prompt and the Homebrew casks need no quarantine
workaround. macOS keys TCC grants (Local Network, Accessibility, …) to the designated
requirement, which for Developer ID is the Team ID, so grants survive every update.
Nothing is ever signed ad-hoc.

- **`build.sh` reads `CODESIGN_IDENTITY`.** Set, it signs the nested gateway first (with
  `Resources/Gateway.entitlements`: Bun's JIT needs `allow-jit` and
  `allow-unsigned-executable-memory` under the hardened runtime), then the app, both with
  `--options runtime --timestamp`. **Never `--deep`**: it re-signs nested code without its
  entitlements. Unset, it defaults to the Syntax Labs Developer ID; a name not in the keychain
  **fails** the build (no ad-hoc fallback). PR CI packages with `UNSIGNED=1` because PR jobs
  have no secrets; that DMG never ships. `./sign.sh` signs from a throwaway keychain.
- **`make-dmg.sh`** signs the DMG wrapper with the same identity (never re-signing the app
  inside), then, when `NOTARY_KEY_PATH` / `NOTARY_KEY_ID` / `NOTARY_ISSUER` are set, runs
  `notarytool submit --wait`, prints Apple's log and fails on anything but Accepted, and
  staples the ticket. The file icon is stamped after stapling (it's a resource-fork xattr).
- **CI: `.github/scripts/setup-signing.sh`** imports the `.p12` (plus Apple's Developer ID G2
  intermediate) into a throwaway keychain, exports `CODESIGN_IDENTITY`, and writes the App
  Store Connect API key for `NOTARY_*`. Wired into the **publishing jobs only**: `ci.yml`'s
  `release` (push to `main`) and `nightly.yml`'s `nightly` (push to `nightly`, fork-guarded).
  **Never** add it to a `pull_request` job: a fork PR could exfiltrate the secrets. Any
  missing signing or notary secret **fails** the job: a Developer ID build that isn't notarized is blocked by Gatekeeper.
  Nightly publishes only from `refs/heads/nightly`, so a manual run on another ref can't
  replace the rolling release. `make-dmg.sh` retries a dropped `notarytool wait` under one
  2-hour deadline (a new team's first submissions can take hours).
- **Five repo secrets**: `MACOS_SIGN_CERT_P12` (base64 `.p12`), `MACOS_SIGN_CERT_PASSWORD`,
  `APPLE_API_KEY_P8`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER_ID`. Set them all with
  **`apps/desktop/Scripts/release-signing.sh`** (`csr` makes the key + CSR in
  `~/.vitals-signing`; `upload <cer> <AuthKey_ID.p8> <issuer>` builds the `.p12`, imports it
  locally and sets the secrets). **`apps/desktop/sign.sh [nightly|stable|status]`** reuses
  those keys to build a signed, notarized DMG locally, or list Apple's recent notarizations.
- **Homebrew**: `bump-cask.sh` drops a cask's old quarantine-stripping `postflight_steps`
  once the DMG it pins validates as stapled. Homebrew itself disables casks that fail
  Gatekeeper, which is why notarization is required for the tap too.
- **No Mac App Store build.** The store requires the App Sandbox, no private APIs and no root
  escalation, which rules out sensors via private IOKit HID / SMC, `PrivilegedShell`,
  uninstall, the self-updater and the bundled gateway. Developer ID is the channel.

## Commands

```sh
pnpm install                  # root, once
pnpm dev                  # website (vite) + convex dev together, via concurrently
                             #   (dev:web / dev:convex run them separately)
pnpm build / lint / test  # everything via turbo
pnpm dmg                  # desktop app + DMG (macOS only)
# desktop directly (from apps/desktop): swift build, swift test, ./build.sh, ./make-dmg.sh
# remote stack: pnpm oxlint · pnpm knip · pnpm turbo typecheck --filter=@vitals/* · pnpm turbo test --filter=@vitals/gateway
# web client: pnpm --filter @vitals/web export → apps/web/dist, served by the gateway; build.sh bundles it
# android APK: pnpm --filter @vitals/mobile android:dev | android:prod (pnpm manages deps; Bun only compiles and tests the gateway)
# iPhone to App Store Connect: pnpm --filter @vitals/mobile release:ios stable | nightly (add --archive-only to build without uploading)
#   release builds sign with the shared upload key (Lumo's) when ~/.gradle/gradle.properties sets VITALS_UPLOAD_{STORE_FILE,STORE_PASSWORD,KEY_ALIAS,KEY_PASSWORD}; otherwise debug-signed. EAS reads the same key from gitignored apps/mobile/credentials.json
# phone native libs: packages/tailnet/scripts/build-native.sh (Go + gomobile + NDK) builds the embedded Tailscale AAR/xcframework; run it before any native build (outputs are gitignored, so EAS cloud builds need it added first)
# phone native modules are Nitro Modules: edit a `*.nitro.ts` spec, then `pnpm --filter @vitals/mobile specs` (or `--filter @vitals/tailnet` / `@vitals/discovery`) and commit `nitrogen/generated`
# OTA update: pnpm --filter @vitals/mobile update:dev | update:prod (publishes the JS bundle to that channel)
# website e2e locally: E2E_BROWSER="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" pnpm turbo test:e2e --filter=marketing
```

## Remote routes (phone ↔ Mac)

- Two routes to one device record. **Wi-Fi**: the gateway listens on `0.0.0.0` (`LAN_PORTS`: 47810 stable, 47811 nightly, 47812 dev), serves only `/.well-known/vitals` (public advert with the Mac's X25519 key) and `/lan`, a Noise IK channel (`@vitals/noise`, checked against the cacophony vectors). The proxy maps the phone's static key to its device and pipes decrypted frames into the loopback `/ws`, so auth, scopes, revocation and activity logging are shared. **Tailscale**: unchanged Serve HTTPS + owner identity + token.
- The Swift app advertises `_vitals._tcp` over Bonjour (TXT `k` key, `n` name, `c` channel, `v`). New Wi-Fi pairings need a click on the Mac (A3 notification, 4-digit code from the handshake hash, 2 min expiry). QR pairing sends the phone's Wi-Fi key; `device.lanKey` rebinds it when the Mac's key changes or Wi-Fi reports an unknown phone.
- `client-runtime` probes routes in parallel (Wi-Fi first, 1.2 s), moves a live session from Tailscale to Wi-Fi make-before-break (60 s check, network change, Bonjour sighting), holds a failed route off for 5 min, and reports route + latency in `Ready`. Wi-Fi is skipped off local networks and until the phone's key is enrolled.
- macOS 15 must allow both the firewall prompt for `vitals-gateway` and Local Network for the app; the gateway self-tests its Wi-Fi address and reports `lan.reachable`, and Remote shows "waiting for macOS" until it passes. Shell tools run from a terminal are themselves subject to Local Network privacy, so `curl` to the Mac's own LAN IP is not a valid test.
- Built-in Tailscale (`@vitals/tailnet`, tsnet via gomobile) makes the phone its own tailnet node and tunnels `127.0.0.1:<port>` to the Mac's Wi-Fi listener over the tailnet, so the same Noise route works away from home without the Tailscale app.

## Desktop architecture

- **Layers are SwiftPM targets** (`apps/desktop/Package.swift`); each may import only the
  ones below it, and cross-target API uses the **`package`** access level, never `public`:
  `PrivateSensors` (C shim) → `VitalsContracts` (Swift mirror of the wire types, decoded by
  the same fixtures as `packages/contracts`) → `VitalsMachine` (hardware + OS access) →
  `VitalsCore` (store, alert rules, commands, cleanup plans) → `VitalsBridge` (gateway
  process, Bonjour) → `Vitals` (the SwiftUI app, at `Sources/VitalsApp`). Hardware code never
  reaches up into the app; if a lower layer needs a type, move the type down. **The app never
  imports `VitalsMachine`** (not a dependency in Package.swift, and the `app_uses_core` SwiftLint
  rule fails the build): it reaches the Mac through Core's API (`VitalsCore/API/`: `Exports`
  for plain values and infra, `Power`, `Transfers`, `Probe`; `Apps/Uninstaller` +
  `Applications`; `Cleanup/DevCleanup`, `MoleCleanup`; `Commands/MacCommands`; `Sampler`).
- `Sources/VitalsMachine/` — hardware + system access, UI-free. `Sensors/`: `HIDSensors`
  (temps via private IOKit HID), `SMC` (fans; key-info cached), `SensorSampler` (actor; **all
  sampling runs off the main thread**), `Battery`, `SystemStats` (`machHost` cached —
  `mach_host_self()` leaks a port right per call). `System/`: `AppInventory`, power, processes,
  pasteboard, emulators. `Cleaner/`: `AppUninstaller`, `DevJunkScanner`, and `Mole/` (the bundled Mole runner + parsers). `Infra/`: `Log`, `Channel`,
  `AppInfo`, `DataHome`, `ErrorReporting`. `Privileged/`: `PrivilegedShell`.
- `Sources/VitalsCore/` — `API/` (what the app may use), `Store/` (`HistoryDatabase`,
  `AlertLog`, `ActivityStore`), `Rules/` (`RuleEngine` + `AlertCenter`: the one alert engine),
  `Commands/` (`CommandRouter`, `MacCommands`), `Apps/` (uninstall staging and execution),
  `Cleanup/` (`MoleCleanup`, `MoleUninstall`, `DevCleanup`), `Widgets/`.
- **One alert engine.** `AlertCenter` (Core) runs `RuleEngine` on every sample whether or not
  Remote is on: the Pressure Guard rules (`guardSettings`, edited from the phone too) plus a
  Mac-only `overheat` rule (Settings' warning threshold + "notify when hot"). The Mac's
  notifications, History's alert list and the gateway relay all subscribe. Alerts on the wire
  use `AlertRuleKind` (the Guard rules plus `overheat`); the Mac's thermal toggle *is* the
  thermal rule's switch.
- **History store** (`HistoryDatabase`, Core): logged readings + fired alerts live in one
  channel-aware **SQLite** DB (`~/.vitals*/history/history.sqlite3`, WAL mode, incremental
  auto-vacuum, linked via system `libsqlite3`: `import SQLite3`, **no SPM dep**). Logging is on
  by default. One connection on a serial queue: writes (`append`, `recordAlert`) are
  fire-and-forget so the main-thread tick never blocks on disk; reads (`samples`,
  `recentAlerts`) run off-main. **Everything keeps 30 days** (`HistoryDatabase.retentionDays`,
  the same `RETENTION_DAYS` the gateway uses, pinned by a fixture test): a sweep runs a minute
  after launch and every 6 hours, deletes in pages, and runs `PRAGMA incremental_vacuum`.
  Settings → History has Clear History. There is no export. **No migrations:** the schema has
  one version (`schemaVersion`); a file from any other version (tables without a version, or a version
  without tables, counts) or a file SQLite reports as damaged is deleted and recreated, and a file it
  can't read right now is left alone.
  `HistoryReader` / `AlertLog` are the view-facing API and delegate here.
- **Crash and error reports** (`ErrorReporting`, Sentry `vitals-macos-prod` for Stable, `vitals-macos-nightly` for Nightly and Dev, the app's one SPM
  package): crashes, hangs, uncaught NSExceptions, and every `Log` line at notice or above (notice
  as a Sentry log, error/fault also as an event, once per source line per launch). It ignores the
  local log level, runs only in the GUI process, starts right after `CrashReporter.install()` (which
  keeps writing `vitals.log`), and is on unless Settings → Developer → Crash reports is off.
  Everything passes `Scrub` (user name, home, Mac name, paths, files, links, addresses); Uninstall
  and Cleanup lines never send their text, and raw gateway output is `report: false`. Keep the
  privacy policy's section 3 in step. The same switch reaches the gateway as `VITALS_ERROR_REPORTS`
  (flipping it restarts a running gateway). `build.sh` writes `build/<App>.dSYM`; the publishing jobs
  upload it with the `SENTRY_AUTH_TOKEN` secret (skipped with a warning when absent).
- `Sources/PrivateSensors/` — C shim for private APIs. CF-returning functions must be
  annotated `CF_RETURNS_RETAINED` so ARC manages them.
- `Sources/VitalsApp/Models/` — `VitalsModel` (tick → snapshot → publish; `chartHistory` downsampled to
  300 points), `AppsModel`, `CleanupModel`. Tab models are owned by `ContentView` as
  `@StateObject` so scans survive tab switches.
- `Views/` — display only. Main shell is a **fixed left sidebar** (`ContentView`):
  an Overview on top, then a **Monitor** group (CPU/GPU/Memory/Battery/Temps & Fans/
  Processes/History) and a **Maintain** group (Storage/Cleanup/Applications/Login
  Items) — one flat nav level, the "read freely, write carefully" split made visible
  (Sensei / Apple Music pattern). The sidebar **never collapses** (no toggle), so it
  obeys the geometry rule below. There is deliberately **no collapsible
  NavigationSplitView, no window toolbar items, no system title bar** — see
  performance rules. Each section is its own panel (`CPUView`, `MemoryView`,
  `SensorsView`, `AppsView`, …); there is **no second tab/segment level** — depth
  lives inside a panel (expandable cards, inline drill-down), never tabs-in-tabs.
- Single window (`Window` scene, not `WindowGroup`) and single instance (guard in
  `Main.swift`; it ignores `.prohibited` processes). Fan control is gone, but older builds left a
  root KeepAlive LaunchDaemon (`<bundle id>.fand`) that launches this binary: started as root, the
  binary deletes that plist and boots the job out, so launchd stops respawning it.

## Performance rules (each one was a shipped fix — don't regress)

- **Window geometry must never change from navigation.** Selecting a sidebar row
  switches content, not layout. The sidebar is **fixed-width and never collapses** —
  that's the whole point: a *collapsible* sidebar / toolbar items are what's banned,
  because AppKit *snaps* (not animates) toolbar segments and detail panes on sidebar
  toggle. A non-collapsing rail has no toggle, so nothing snaps. Don't add a collapse
  button, toolbar items, or a second nav level.
- Swift Charts pay 50–150 ms on first layout → mount through the `Deferred` wrapper
  (Components.swift) so window-open animates against placeholders.
- Grids use **fixed column counts** (`GridItem(.flexible())`), never `.adaptive` —
  adaptive grids reflow column counts mid-animation (cells visibly jump + layout stall).
- Liquid Glass: cards render inside `GlassEffectContainer` (one pass, not N backdrop
  captures). Dashboard stack is a `LazyVStack`. Window backdrop material comes from the
  `glassIntensity` setting.
- Cache NSWorkspace icons (`AppIconCache`); batch streamed updates before publishing
  (sizes apply in batches of 10); give every AsyncStream an `onTermination` that cancels
  its worker; long tasks use `[weak self]` and models cancel in `deinit`.
- Menu-bar sparklines downsample to 100 points.

## Design language (all surfaces follow it: Dashboard, Applications, Cleanup, Storage, Settings, Help, menu-bar panel, and the desktop widgets)

Desktop widgets are **WidgetKit** widgets (desktop + Notification Center), added from the macOS
widget gallery. The extension (`Sources/VitalsWidgets`, an executable target) is sandboxed and
reads only `widget.json` in the channel's App Group container: no sensors, no network. That file
is a `WidgetSnapshot` (`Sources/VitalsSnapshot`, Foundation only, nil = no reading), written by
`VitalsCore/Widgets/WidgetSnapshotWriter` from `VitalsModel.apply`: at most every 10 s, only while
a Vitals widget is placed (`WidgetCenter` configurations, re-checked every minute), with
`reloadTimelines` at most once a minute (WidgetKit budgets reloads). The GPU is sampled while a
placed widget shows it. Every card shows its reading time ("as of 14:32"); past 30 minutes it says
"Vitals isn't running" instead of old numbers. The extension must link with
`-e _NSExtensionMain` (Package.swift): with Swift's own `main`, ExtensionFoundation traps and the
gallery lists nothing, which is why the earlier SwiftPM attempt "didn't load". `build.sh` wraps it
into `Contents/PlugIns/VitalsWidgets.appex` (`Resources/Widgets/Info.plist`, bundle id
`<app id>.widgets`) and signs it before the app, each with entitlements carrying the channel's App
Group `MGH5K382YN.<app bundle id>` (team-prefixed macOS groups need no provisioning profile; the
app and extension both get `VitalsAppGroup` in Info.plist). The widget's formatting helpers
mirror the app's (`WidgetFormat.swift`); change both together.

- **Tabs/segments**: capsule container `.quaternary.opacity(0.45)`, selected segment
  `.quaternary` capsule with `matchedGeometryEffect` sliding indicator, spring
  `(response: 0.28, dampingFraction: 0.85)`.
- **Icon tiles**: 26–28 pt, `RoundedRectangle(cornerRadius: 7)`, fill `tint.opacity(0.14)`,
  symbol 12–13 pt medium in the tint.
- **Cards**: radius 12, fill `.quaternary.opacity(0.3–0.35)`, `strokeBorder(.separator.opacity(0.5))`.
- **Numbers**: `design: .rounded` + `.monospacedDigit()` + `.contentTransition(.numericText())`.
  Heroes: 32 pt semibold value + `.callout` secondary subtitle.
- **Selection**: `checkmark.circle.fill` in accent vs `circle` in `.quaternary`; selected
  surfaces get `Color.accentColor.opacity(0.10)` fill + accent border. Whole card/row is
  the click target.
- Toggles are `.switch` style, small. Symbols use `.hierarchical` rendering.
- Website mocks are **coded components** in this same language — never pasted screenshots.

## Safety rules (test-locked — keep the tests passing)

- Uninstall removes an app and **everything it leaves behind**. User-domain
  leftovers (under `~/Library`, dotfiles) move to the **Trash** (recoverable);
  system-domain leftovers (`/Library/*`, `/Users/Shared`, pkg receipts) are
  removed **permanently as root** via `PrivilegedShell` after explicit
  confirmation. Homebrew-cask apps go through `brew uninstall --cask`; the prefs
  domain is cleared with `defaults delete`. System extensions are **detected and
  surfaced for manual removal**, never force-deleted. The privileged removal
  runs `AppUninstaller.systemRemovalScript`, which re-validates every path
  (allowlisted root, no `..`, never `/System`, basename not `com.apple.*`) — the
  test locks this. **Leftovers come from Mole** (`MoleUninstall`, one
  `mole uninstall --dry-run` per app): Mole refuses a real uninstall without a terminal and only
  lists system files, so Vitals carries the plan out. Personal data Mole keeps (preferences,
  containers it can't prove are the app's own) is listed in the sheet as "Kept on disk", never
  removed silently and never hidden. A plan never returns the bundle itself,
  a Vitals bundle or data folder, or anything under `/System` (test-locked).
- **Mole** (github.com/tw93/mole, GPL-3.0) is vendored at a pinned tag in
  `apps/desktop/Resources/Mole` (`Scripts/vendor-mole.sh <tag>` bumps it and rewrites
  `MANIFEST.sha256`); `build.sh` ships it in `Contents/Resources/Mole`. The app verifies the
  manifest before every run, never runs `mole update`/`remove`, runs Mole as the user with
  stdin from `/dev/null` (Mole refuses to run as root), and parses its output strictly: an
  unknown line refuses the whole plan. Recorded output in `Tests/VitalsMachineTests/Fixtures`
  locks the parsers; re-record them when bumping Mole.
- Cleanup deletes only regenerable data (caches/logs/trash).
- Cleanup has two pages. **Quick** is Mole's own `clean`: a preview, Protect (adds to Mole's
  whitelist at `~/.config/mole/whitelist`, shared with terminal Mole), then a clean that may
  only run on a preview under 5 minutes old. Afterwards Mole's deletion log is compared with
  the preview and anything extra is reported (`MoleCleanup`, test-locked); a preview that names
  Vitals refuses; a stale preview refuses and rescans. Mole deletes permanently and empties the
  Trash. **Developer** is `DevJunkScanner`: regenerable build output (`node_modules`, `target`,
  `.next`, `DerivedData`…) per project, re-validated before each permanent delete (test-locked).
  There is no system-level clean: the old Deep page found a few hundred MB and was removed.
- Privileged work goes through `PrivilegedShell.runAsAdmin` (`do shell script … with
  administrator privileges`) — the one place the app escalates (uninstalling system files).
- Never list or touch: anything under `/System`, `com.apple.*` app bundles, Vitals itself.

## Remote (gateway, phone and web clients)

Vitals Remote lets paired phones and browsers on the owner's tailnet watch and control the Mac.

| Path | Role |
| --- | --- |
| `apps/desktop/Sources/VitalsContracts/`, `VitalsBridge/` | Bridge wire types; gateway process and Bonjour advert |
| `apps/desktop/Sources/VitalsCore/` | Command router, alert engine, activity reader |
| `apps/desktop/Sources/VitalsApp/Models/RemoteModel.swift` | Gateway lifecycle, routing, alert relay, pairing admin |
| `apps/gateway` | Bun + Effect 4 server, compiled into `Contents/Helpers/vitals-gateway` |
| `apps/mobile` | Expo SDK 58 native target (Android, iOS) |
| `apps/web` | Expo SDK 58 web target, exported to `dist` and served by the gateway |
| `packages/app` | The shared app: screens, state, connection and persistence for both targets |
| `packages/contracts` | Effect Schema contracts: RPC group, scopes, bridge messages, fixtures |
| `packages/client-runtime` | Connection supervisor, pairing, stores (shared by every client) |
| `packages/ui` | Shared React Native components and Skia charts |
| `packages/shared`, `packages/tailscale` | Formatting, ring buffer, ids; Tailscale CLI wrapper |
| `packages/tailnet`, `packages/discovery`, `apps/mobile/modules/*` | The phone's native code as Nitro Modules (Tailnet + Drop, Bonjour, Share, Terminal, Play updates) |

Rules:
- **Swift is the only collector.** The gateway never reads sensors; it asks through the stdio bridge, and remote topics join `currentNeeds` so there is never a second sampler.
- **Contracts first.** Change `packages/contracts` before either side. Bridge changes update `fixtures/bridge/*.json`, which both `bun test` and `swift test` decode.
- **One protocol, no backward compatibility.** The phone and the Mac must speak the same `PROTOCOL_VERSION` (`packages/contracts/src/system.ts`); any difference blocks, and `outdatedSide` names the side to update. The phone checks `/api/health` before QR pairing, Wi-Fi pairing reports the Mac's protocol, and the Mac tab says "Update Vitals on your Mac" or "Update Vitals Remote" (unknown: both). The Mac refuses pairing from another protocol (`/api/pair` 426 when `protocol` is present and differs; a missing field, from builds before it existed, pairs and the connection check decides; LAN `incompatible`) and tells the app with `phoneOutOfStep` (one `OutOfStep` service: one notification per phone per 10 minutes, at most three a minute in all; HTTP only for owner requests, and only those add a `pairing.rejected` line (the identity check logs its own mismatches); Wi-Fi only for a phone the Mac already knows by its key). The 426 text is client-runtime's `outOfStepMessage`, so old and new phones read the same words. The web client is served by the Mac, so only a tab left open across a Mac update is out of step, and it offers Reload. Bump `PROTOCOL_VERSION` whenever a wire change breaks the other side.
- **Every RPC has a scope** (`RPC_SCOPES` is checked at compile time). Destructive commands need the `destructive` scope, which starts off for every device.
- **No free-form shell.** Commands are a closed tagged union with fixed Swift implementations. Processes are addressed by pid plus start time, never by name.
- **Honest readings.** Missing values are `null` on the wire, never 0.
- **Local only.** The gateway binds 127.0.0.1; `tailscale serve` (port 7443 Stable, 7444 Nightly, 7445 Dev) is the only way in, and the `Tailscale-User-Login` header must match the owner.
- **Sessions.** Native clients keep their token in the OS keychain (`expo-secure-store`). Browsers never see a token: `/api/pair` sets an `HttpOnly; Secure; SameSite=Strict` cookie named per channel (`vitals_session_<channel>`, path `/api`), `/api/session` reports it, `/api/unpair` revokes the device and expires it. No `localStorage`, `sessionStorage` or IndexedDB on web.
- **Pairing links.** Browsers pair from `https://<mac>:<port>/pair#code=<code>`. Native apps also accept `<scheme>://pair?link=<url-encoded pairing link>` (`vitals` Stable, `vitals-nightly` Nightly, `vitals-dev` Dev), and pairing again revokes the device's previous session on the Mac. Discovery pairs Dev phones with Dev Macs, and Stable/Nightly phones with Stable/Nightly Macs; the LAN port fallback is the matching Mac channel's.
- **Push only from the owner's own Mac.** If the owner installs an APNs key in the Mac's data folder (`apns.json` naming `keyId`, `teamId` and a `.p8` `keyFile`, next to `remote.db`; never shipped in the app, kept in EnvPilot), the gateway (`apps/gateway/src/push/`) pushes through Apple: Mac alerts, a transfer the Mac offers, a finished send, and Live Activity updates for a phone's send. iPhones register their tokens with `push.register` and `drop.activity`, only for the three Vitals Remote bundle ids. Pushes collapse on the same ids the phone's own notifications use and carry the same `alertId` / `dropId` data, and the phone skips or clears anything already in the shade (`packages/app/src/notifications/shade.ts`). Without a key nothing is pushed and everything below still works. No Firebase, no Expo push, no Syntax Labs server. Keep the privacy policy's section 7 in step.
- **iPhone uploads keep going in the background.** `BackgroundUploads.swift` hands each upload to a background `URLSession` (one PUT from the file's first missing part to its end; the Mac keeps every whole part that lands), so sending carries on with Vitals closed or the phone locked, over Wi-Fi or the Tailscale app. Only the built-in Tailscale tunnel, which lives in the app, falls back to the Go engine. Downloads to the iPhone still pause about 30 s after leaving the app. iOS reports background-session events to the app delegate, which Nitro can't hook, so `apps/mobile/modules/vitals-uploads-delegate` (the one Expo module left) forwards them to `VitalsBackgroundUploads` through the Objective-C runtime.
- **Transfers show on the system's live surfaces.** Each running drop sends a `DropSummary` (confirmed counts only) to the native module: an iPhone Live Activity and Dynamic Island (widget extension `VitalsActivity`, added by `packages/tailnet/live-activity/plugin.js`, picked design "Native"), and an Android Live Update notification. While Vitals sleeps, finished background uploads and the Mac's pushes move the Live Activity.
- **Alerts reach the phone without a push service by default.** While connected, clients get `AlertRaised` events over the socket and raise a local notification. Native clients also run an `expo-background-task` job (about every 15 minutes) that reads the open alerts from `/api/alerts` and notifies each alert id once while it stays open. One path, `syncAlerts`, makes the notification shade mirror the Mac's open alerts: each is posted once (quietly, with no banner or sound, while the app is on screen) and dismissed when it clears; nothing is marked posted until notifications are allowed. Posted ids live in the keychain. The EAS project is `@prometheus99/vitals-remote`; it hosts builds and OTA updates only, never push.
- **Three phone channels, like the Mac's.** `APP_VARIANT` picks one (anything else builds Dev); each is its own app, so all three install side by side:
  - **`stable`** → "Vitals" (`com.syntaxlabtechnology.vitals.remote`), OTA channel `production`, built from `main`, shipped to Google Play / the App Store (as "Vitals Remote: Mac Monitor", App Store ID 6834494195; "Vitals Remote" on the iPhone home screen, because App Store Connect refuses the name "Vitals"). The only channel that checks Google Play for updates.
  - **`nightly`** → "Vitals Nightly" (`.nightly`, amber NIGHTLY icons `assets/*-nightly.png`), OTA channel `nightly`, built from `nightly`. Android ships as an APK on a **single rolling `android-nightly` pre-release** (`pnpm release:nightly` → `scripts/release-nightly.sh`: on `nightly`, matching origin, clean app code, upload key present). Every Nightly APK must be signed with the same upload key or Android refuses to update over it. The app (`src/lib/nightly.ts`) compares that release's `build <n>` title with the installed `versionCode` and offers the download. iOS Nightly goes through TestFlight. The release carries no DMG, so the Mac updater and the website's release list (`convex/lib/github.ts` skips DMG-less releases) ignore it.
  - **`dev`** → "Vitals Dev" (`.dev`), OTA channel `dev`, local only, never published.
  - **iPhone releases** go through `pnpm --filter @vitals/mobile release:ios <stable|nightly>` (`scripts/release-ios.sh`): on the matching branch (`main` / `nightly`), matching origin, clean tree, Tailscale xcframework built from the current Go sources (`build-native.sh` stamps a source hash that the script checks). It prebuilds, sets the home-screen name in the generated Info.plist, archives with Xcode's automatic signing on the Syntax Labs team (`MGH5K382YN`, passed on the `xcodebuild` command line; neither lives in `app.config.ts`, because the Expo config feeds the Android fingerprint too), checks the bundle id, name, build number and OTA channel inside the archive, plus the share extension's name (prebuild leaves it as `expo-sharing-extension`, so the script gives it the app's name, again outside `app.config.ts`) and that the app and the extension are both signed into `group.<bundle id>`, then uploads to App Store Connect. That only gets the build into TestFlight: for Stable, attaching it to an App Store version and submitting it for review is a manual step in App Store Connect; Nightly stays on TestFlight. `--archive-only` builds and checks from any branch and uploads nothing.
  - Code reads the channel from `packages/app/src/lib/variant.ts` (`channel`, `isStoreBuild`), never ad hoc. Diagnostics show on Nightly and Dev.
- **OTA, never blocking.** `expo-updates` uses the fingerprint runtime policy, so an update only reaches binaries with matching native code; native changes need a new build. The phone checks on launch and on foreground in the background, says so in a toast, and restarts into it from Settings → Updates (`apps/mobile/src/lib/updates.ts`). A channel nobody has published to yet reads as up to date. Publish with `pnpm update:stable` / `update:nightly` / `update:dev`. Switching variants locally needs `expo prebuild --clean` because the package name changes.
- **Databases have one schema version, no migrations.** `remote.db` and `activity.db` (`apps/gateway/src/persistence/schema.ts`) are emptied in place and rebuilt when their `user_version` differs (in place, because the Mac holds a read-only handle on `activity.db`). A `remote.db` reset unpairs every phone; after an `activity.db` reset, an event cursor above the newest `seq` replays from 0.
- **Disk sizing is the Mac's, and honest.** `DiskUsageCenter` (Core) sizes the user's folders into nine categories (`DiskSizing`, walked by Machine's `FolderSizer` with `getattrlistbulk`, one call per batch of entries and no per-file objects: allocated sizes, no symlinks, no other volumes, hard links once) about once a day while Remote is on and the Mac is idle (this tick's CPU reading under 20 %, and no reading blocks sizing; nominal or fair thermal; not Low Power; on AC power). A background sizing stops when the Mac gets busy (CPU at 50 % or more, serious thermal, Low Power or battery), puts back the last finished report and tries again 15 minutes later; one the phone asked for runs to the end. It sizes at once on `disk.size` unless a sizing started in the last 5 minutes (it then returns the current report; cancelling doesn't reset that cooldown), and keeps the last report in `remote/disk.json`. A cancelled sizing puts back the last finished report. `disk.usage` and `disk.size` need `fsRead`, because the report names the user's folders and files. macOS and system is the APFS container's used space outside the Data volume, whose own used space comes from `getattrlist` `ATTR_VOL_SPACEUSED` (statfs reports the whole container for every volume); Everything else is the Data volume's used space less the named rows, and both are unknown when that split can't be read. A folder macOS refuses, or one that fails to read for any reason while it still exists, is named in `unreadable`, never counted as zero, and its space falls into Everything else. The phone asks for a sizing when the last one is over a day old and keeps the last finished report (`apps/mobile/src/lib/diskReport.ts`), deleted when it unpairs.
- **Activity log is desktop-only.** `~/.vitals*/remote/activity.db` is written by the gateway and read read-only by Vitals; no RPC exposes it to phones.
- **Phone errors go two places.** `clientLog` (`packages/app/src/state/clientLog.ts`) writes crashes, uncaught errors and "bad" toasts to the on-disk outbox, which `Remote.flush` sends to the Mac's activity log (`activity.ingest`). `apps/mobile/src/lib/reporting.ts` also sends them to Sentry (org `syntax-lab-tecnology`, `vitals-remote-prod` for Stable, `vitals-remote-nightly` for Nightly and Dev), on unless turned off in Settings, Help, and loaded first from `index.ts`. Everything bound for Sentry passes `scrub.ts` (no paths, links, file names, addresses, device name); keep it that way and keep the privacy policy's section 8 in step. "Clear error logs" (`activity.clear`) deletes one phone's lines on the Mac, plus the phone's own outbox and connection journal; Activity's "Clear Phone Logs" (`ClearPhoneLogs`) deletes all. Source maps and dSYMs upload only with `SENTRY_AUTH_TOKEN`; `app.config.ts` sets `SENTRY_DISABLE_AUTO_UPLOAD` otherwise, never a plugin option (it would change the runtime fingerprint).
- **Gateway reports** (`apps/gateway/src/reporting/Reporting.ts`, Sentry `vitals-gateway-prod` for Stable, `vitals-gateway-nightly` for Nightly and Dev, `@sentry/bun`): on only when the Mac passes `VITALS_ERROR_REPORTS=1`, so tests and fake-mac send nothing. Effect logs at Info+ go to Sentry Logs through a `Logger` layer (an Error/Fatal log with a Cause also raises it); `reportExit` raises whatever ends `main`; the RPC middleware sends defects as issues and typed failures (`_tag`) as log lines; `ActivityLog.record` forwards gateway-source lines (info without data). Request headers, cookies and bodies are never collected (`dataCollection`). Text goes through `scrubText` from `@vitals/shared`, the one TS scrubber the phone uses too.
- **Six Sentry projects**, one per process and tier: `vitals-{macos,gateway,remote}-prod` (Stable) and `-nightly` (Nightly and Dev). Each app picks its DSN from its channel: `sentryDsn` in `@vitals/shared` for the gateway and phone, `ErrorReporting.dsn(for:)` on the Mac, both pinned by tests. The Developer plan has no inbound filters, so that routing is the only thing keeping Nightly and Dev out of prod. The phone's source maps follow `APP_VARIANT` (`app.config.ts`), and `ci.yml` / `nightly.yml` upload dSYMs to the matching macOS project.
- **Sentry tokens** live in the main checkout's gitignored root `.env.local` (`SENTRY_AUTH_TOKEN` for uploads, `SENTRY_USER_TOKEN` for project settings via the API). `scripts/with-sentry.sh <cmd>` loads the token (from a worktree too); the phone's `android:*`, `update:*` and `release-nightly.sh` use it. CI has `SENTRY_AUTH_TOKEN` as a repo secret and EAS as a secret env var. Sentry also scrubs server-side (project `relayPiiConfig`), which is the only cleaning native phone crashes get.
- **Tests never fire real power commands.** Router tests use a fake executor; end-to-end runs only cancel inside the grace window.
- **TypeScript strictness** follows T3 Code: `tsconfig.base.json` flags, oxlint with the React Compiler rules, knip clean, no `any`, no casts.

## Website

- Implements a Claude Design handoff pixel-faithfully; breakpoint-dependent styles live
  in Tailwind classes (inline styles defeat media queries) — mobile-first responsive.
- `lib/links.ts` is the single source for repo/download/company URLs.
- **SPA on TanStack Router** (file-based). One HTML entry (`index.html` → `main.tsx` →
  `RouterProvider`). Routes are files in `src/routes/` (`__root.tsx`, `index.tsx`,
  `terms.tsx`, `privacy.tsx`, `releases.tsx`); the `@tanstack/router-plugin` generates
  `src/routeTree.gen.ts` — **committed** (the `tsc -b` in `build` runs before `vite build`,
  so it must exist). The root route wires the 404 (`notFoundComponent` → `NotFound`) and
  error page (`errorComponent` → `ErrorScreen`); a top-level `ErrorBoundary` is the outer
  net. Cross-route links use `<Link>`; status pages keep plain `<a href="/">` so they work
  outside the router context too. `router` uses `trailingSlash: 'never'` (old `/terms/`
  redirects to `/terms`). Deep links rely on the SPA fallback — `vercel.json` rewrites all
  paths to `/index.html`, so an unknown path is a **soft 404** (200 + client-rendered
  NotFound), not an HTTP 404.
- Legal pages are the `/terms` and `/privacy` routes. **The privacy policy must match
  reality** — it discloses Vercel Web Analytics (mounted once in `RootLayout`); any new
  data flow must be added there before it ships.
- e2e (`e2e/check.mjs`) drives the system Chrome/Brave (no browser downloads), starts
  its own preview server, and asserts no horizontal overflow at 390/1440 px, plus client
  navigation and the 404/legal routes.
- The release data (badge `version`/`size`, and the `/releases` list) comes from the
  backend (`useLatestRelease` / `useReleases`): the Convex action when `VITE_CONVEX_URL` is
  set, else a **direct GitHub fetch fallback** so the site always works (CI builds have no
  URL). `ConvexProvider` is mounted only when the URL is present. Each hook binds to one
  source at module load — never switch sources per render.

## Backend (Convex, at the repo root `convex/`)

- **Deliberately a thin live proxy — no database, no caching, no cron, no reactive
  streaming.** The frontend calls a Convex action; the action fetches GitHub server-side and
  returns the data straight through; the page shows its shimmer/loading state meanwhile.
  This is intentionally simple (it was over-built with a cache + cron + CI deploy/refresh
  once; that was removed). Don't reintroduce tables/crons unless asked.
- **The repo root is the Convex project root** — *not* inside `apps/marketing`, so the desktop
  app can use it later. Functions in `convex/`; the `convex` dependency + `convex:dev` /
  `convex:codegen` / `convex:deploy` scripts in the **root** `package.json`; deployment read
  from the **root** `.env.local` (gitignored). Run all convex commands from the repo root.
  (`CONVEX_AGENT_MODE=anonymous pnpm convex dev` forces an anonymous local deployment.)
- `releases.ts`: two public **actions** — `list` (all releases, newest-first; throws on a
  GitHub failure → the page shows its error state) and `latest` (the badge; null on
  failure). No queries, mutations, tables, or schema. The fetch/parse lives in the reusable
  Convex-free **`convex/lib/github.ts`** (`fetchReleases`, `fetchLatestRelease`), which the
  website's fallback hooks import too — one parser, not two. There is no `schema.ts`
  (schemaless).
- **Rate limit, two layers.** (1) GitHub's unauthenticated API is 60 req/hour **per IP** and
  all visitors share the deployment's one IP — set a `GITHUB_TOKEN` env var
  (`pnpm convex env set GITHUB_TOKEN …`) for 5,000/hour; the actions add the auth header when
  present (read via `process.env`, typed by `convex/env.d.ts` since `env` isn't in this
  Convex version's codegen). (2) The **`@convex-dev/rate-limiter` component** (mounted in
  `convex/convex.config.ts`) caps our own egress: a single shared global `githubFetch` token
  bucket (30/min, burst 60) checked at the top of **both** actions before any fetch — stops
  abuse and keeps us under GitHub's ceiling. On limit: `list` throws (error state), `latest`
  returns null. The component keeps its **own** internal storage — it does **not** add a
  host-app schema/table, so the backend stays schemaless.
- **Deployment is automatic, gated on the website.** `.github/workflows/convex.yml` runs
  ONLY when `convex/**` changes (path filter → skipped otherwise). Two quality jobs run **in
  parallel** — convex typecheck, and the **full website CI** (lint/test/build/e2e), since the
  website imports the convex API and a backend change can break the build. The `deploy` job
  runs **only after both pass**, only on push to main: it runs `convex codegen` (with a
  `git diff` drift check so a stale committed `_generated` fails the build) then `convex
  deploy` (which also typechecks, installs the rate-limiter component, and pushes). Needs a
  repo secret **`CONVEX_DEPLOY_KEY`** (production deploy key) — separate from the deployment
  **env var** `GITHUB_TOKEN` (set on the deployment, not in CI). `pnpm convex:deploy` does
  the deploy by hand. The website on Vercel needs `VITE_CONVEX_URL` = the production Convex
  **Cloud URL** (`.convex.cloud`), inlined at build (redeploy after setting). The workflow
  has **no seed/refresh step** — that's what failed before (a deploy key can't run an
  internal action); the live proxy needs none.
- The website imports the typed API through the **`@convex` alias** (`apps/marketing`
  `vite.config.ts` + `tsconfig.app.json` → `../../convex`): `import { api } from
  '@convex/_generated/api'`. `convex/_generated/` is **committed** so that import and the
  website's `tsc -b` resolve without a codegen step; turbo's `globalDependencies` lists
  `convex/_generated/**`. After changing a function, re-run `pnpm convex:codegen`.
- `pnpm lint` runs `turbo lint` **and** typechecks `convex/`. The Convex CLI's opt-in "AI
  files" (`AGENTS.md`, `.agents/`, `skills-lock.json`) are gitignored. For any code under
  `convex/`, use the **convex-expert** subagent.

## License & credit (legal requirements)

GPL-3.0 (`LICENSE` at root). The Mole project (github.com/tw93/mole) must stay credited
in: README acknowledgements, the website (Terms §2 + footer), and the app's Settings → About. Vitals bundles an unmodified, pinned copy of Mole
(GPL-3.0, its LICENSE ships in `Resources/Mole`) for Quick clean and uninstall planning;
keep the name "Mole" (its TRADEMARK.md asks forks to rename, and this copy is not a fork).

## Environment gotchas

- The user's shell aliases `cd` through zoxide — it can fail inside chained commands.
  Run Bash from absolute paths or put a plain `cd /abs/path` first.
- Local bun enforces `minimum-release-age` (7 days); use
  `pnpm install` only for versions the user already approved.
- This ffmpeg has no libwebp; use `sips` for image conversion.
- `screencapture` captures whatever is frontmost at the coordinates — activate the
  target window first and re-read its bounds in the same osascript.

<!-- convex-ai-start -->

This project uses [Convex](https://convex.dev) as its backend.

When working on Convex code, **always read
`convex/_generated/ai/guidelines.md` first** for important guidelines on
how to correctly use Convex APIs and patterns. The file contains rules that
override what you may have learned about Convex from training data.

Convex agent skills for common tasks can be installed by running
`npx convex ai-files install`.

<!-- convex-ai-end -->
