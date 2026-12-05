# Vitals

A native macOS system monitor for Apple Silicon. Live CPU die temperatures,
fan speed, CPU usage, memory, and thermal pressure — in a window with charts
and as a temperature readout in the menu bar.

## Features

- Live CPU die temperatures (per-sensor bar chart + history line chart with
  hover tooltips), fan rpm, CPU usage, memory, thermal pressure
- **Alerts** — a notification when the average CPU stays above your threshold
  for 2 minutes (10-minute cooldown), and when macOS escalates thermal
  pressure to Serious/Critical
- **Top processes** — the 5 biggest CPU consumers right now (100% = one core)
- **Memory** — Activity Monitor's full breakdown (app / wired / compressed /
  cached / free) as a stacked bar, swap usage, the kernel memory-pressure
  level (green/yellow/red), and a memory + swap history chart
- **Battery health** — charge, Maximum Capacity, cycle count, charge/discharge
  wattage, time remaining
- **History log** — readings appended to
  `~/Library/Application Support/Vitals/history.csv` every 10 s (rotates at
  50 MB); export or reveal it from Settings → Logging

## Releases and updates

Every push to `main` triggers the Release workflow: it builds the app,
stamps the version, packages the DMG, and publishes a GitHub release with
the DMG attached. The version is `0.<total commit count>` — 10 commits on
`main` means `0.10`.

The app keeps itself current:

- **Automatic** — with "Check for updates automatically" on (Settings →
  Updates, default), Vitals checks at launch and every 6 hours. When a newer
  release exists you get a notification and a banner in the dashboard.
- **Manual** — turn the toggle off and use **Check for Updates** in Settings
  whenever you like.

Either way, **Install Update** downloads the release DMG, installs it to
`/Applications/Vitals.app`, and relaunches the new version.

The repository is public, so update checks need no authentication. (If it
is ever made private again, the app falls back to the local GitHub CLI
login — `gh auth login` — and no tokens are stored in the app.)

## Settings (⌘, or the gear in the toolbar)

- **Readings** — temperature unit (°C/°F), refresh rate (1/2/5 s), chart
  history window (5/10/30 min)
- **Appearance** — theme (System/Light/Dark) and Liquid Glass (translucent
  window and glass cards on macOS 26)
- **Menu bar** — show/hide the menu bar item, choose what it displays
  (average temp, hottest core, fan rpm, icon only), and set the warning
  threshold at which the icon turns into a flame
- **Application** — launch at login, hide the Dock icon to run Vitals as a
  menu-bar-only app

Preferences persist across launches via `UserDefaults`.

## Install

Requirements: an Apple Silicon Mac on macOS 15 or newer, with full Xcode 26+
installed and selected as the active developer directory (for SwiftUI's macro
toolchain). Command Line Tools alone are not sufficient.

```sh
git clone https://github.com/rafay99-epic/Vitals.git
cd Vitals
./build.sh
```

The script compiles with SwiftPM, assembles `build/Vitals.app`, compiles the
channel's Icon Composer file (`Resources/Icons/<channel>/AppIcon.icon`) with
`actool`, and signs the bundle with the Syntax Labs Developer ID (see Signing below).

### Option A — DMG installer (recommended)

```sh
./make-dmg.sh
open build/Vitals.dmg
```

A disk image mounts with the familiar installer window — drag **Vitals** onto
the **Applications** folder, eject the disk, and launch Vitals from
Applications or Spotlight. (CI also builds this DMG on every push; grab it
from the workflow run's artifacts.)

### Option B — run straight from the build folder

```sh
open build/Vitals.app                  # run in place, or
cp -R build/Vitals.app /Applications/  # install manually
```

Two prompts to expect on first launch: macOS asks to allow notifications
(needed for the overheat alerts), and if you enable "Launch at login" in
Settings, Vitals appears under System Settings → General → Login Items.

A local build is signed with the same Developer ID as releases, so it needs that
certificate in your keychain.

### Signing

Local and published builds are signed with the Syntax Labs Developer ID, hardened
runtime on (only CI's PR packaging check runs with `UNSIGNED=1`);
releases are also notarized in CI (see the repo CLAUDE.md "Code signing" section).
There is no ad-hoc fallback: if the identity is not in your keychain, `build.sh`
stops. `CODESIGN_IDENTITY` overrides the identity name.

The maintainer sets up release signing once with `./Scripts/release-signing.sh`
(`csr`, then `upload`), which also sets the CI secrets. After that, `./sign.sh`
builds a signed, notarized Nightly DMG locally (`./sign.sh stable` for Stable,
`./sign.sh status` for Apple's recent notarizations).

## Rebuild after changes

```sh
./build.sh
```

## Sanity-check the sensors without the GUI

```sh
.build/release/Vitals --probe
```

Prints every temperature sensor, fan, and memory reading once and exits.

## Project layout

```
Sources/
  PrivateSensors/   C shim for the private IOKit/SMC symbols
  VitalsContracts/  Swift mirror of the phone wire types
  VitalsSnapshot/   the widget snapshot type
  VitalsMachine/    hardware and OS access: sensors, processes, Mole, uninstall
  VitalsCore/       history store, alert rules, commands, cleanup plans, widget snapshot
  VitalsBridge/     gateway process and Bonjour advert
  VitalsApp/        the SwiftUI app: models, views, menu bar, settings
  VitalsWidgets/    the WidgetKit extension
Resources/          Info.plist, icons, entitlements, the pinned Mole copy
build.sh / make-dmg.sh   build the app and the installer
```

Each target depends only on targets above it in this list (`Package.swift`
declares the exact set), and the app never imports `VitalsMachine`: it reaches
the Mac through `VitalsCore` (a SwiftLint rule enforces it).

## How it works

- **Temperatures** — Apple Silicon exposes named temperature sensors through
  the IOKit HID event system (`PMU tdie*` = CPU die banks, `NAND` = SSD,
  `gas gauge battery` = battery). Reading the event values uses two
  long-stable private IOKit functions, declared in
  `Sources/PrivateSensors/include/PrivateSensors.h`.
- **Fans** — read from the SMC (`AppleSMC` kernel service) via
  `IOConnectCallStructMethod`: key `FNum` for the count, `F0Ac/Mn/Mx/Tg` for
  actual/min/max/target rpm. Fans stopping completely at idle is normal on
  M-series MacBook Pros.
- **CPU usage** — `host_processor_info` tick deltas between samples.
- **Memory** — `host_statistics64`, counted the way Activity Monitor does
  (app memory + wired + compressed).
- **UI** — SwiftUI + Swift Charts, polling every 2 s, keeping 10 minutes of
  history. The menu bar extra shows the rounded average CPU temperature.

No sandbox (SMC/HID access requires it off), no network, read-only — it never
writes to the SMC.
