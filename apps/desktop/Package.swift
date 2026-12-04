// swift-tools-version: 6.0
import PackageDescription

// Layers, bottom to top. Each target may import only the ones below it, so a
// view that reaches for SMC doesn't compile:
//   PrivateSensors (C shim) → VitalsContracts (wire types) → VitalsMachine
//   (hardware + OS access) → VitalsCore (sampling, rules, store, commands)
//   → VitalsBridge (gateway process) → Vitals (SwiftUI app).
// Cross-target API uses the `package` access level, never `public`.
// Widgets: VitalsSnapshot is widget.json (written by VitalsCore's
// WidgetSnapshotWriter, read by the VitalsWidgets extension, which links
// nothing else of ours).
let swift5: [SwiftSetting] = [.swiftLanguageMode(.v5)]

let package = Package(
    name: "Vitals",
    platforms: [.macOS(.v15)],
    dependencies: [.package(url: "https://github.com/getsentry/sentry-cocoa", exact: "9.31.0")],
    targets: [
        .target(name: "PrivateSensors"),
        .target(name: "VitalsContracts", swiftSettings: swift5),
        // What the app hands the WidgetKit extension: one Codable value in the
        // App Group container. Foundation only, so the sandboxed widget links
        // nothing else of ours.
        .target(name: "VitalsSnapshot"),
        .target(
            name: "VitalsMachine",
            dependencies: ["PrivateSensors", "VitalsContracts", .product(name: "Sentry", package: "sentry-cocoa")],
            // Mole's output parsers use regex literals.
            swiftSettings: swift5 + [.enableUpcomingFeature("BareSlashRegexLiterals")],
            linkerSettings: [.linkedFramework("IOKit")]
        ),
        .target(
            name: "VitalsCore",
            dependencies: ["VitalsMachine", "VitalsContracts", "VitalsSnapshot"],
            swiftSettings: swift5,
            // libsqlite3 ships with macOS: `import SQLite3` against it keeps the
            // history store dependency-free. Sentry stays the only package.
            linkerSettings: [.linkedLibrary("sqlite3"), .linkedFramework("WidgetKit")]
        ),
        .target(
            name: "VitalsBridge",
            dependencies: ["VitalsCore", "VitalsMachine", "VitalsContracts"],
            swiftSettings: swift5
        ),
        .executableTarget(
            name: "Vitals",
            dependencies: ["VitalsBridge", "VitalsCore", "VitalsMachine", "VitalsContracts", .product(name: "Sentry", package: "sentry-cocoa")],
            path: "Sources/VitalsApp",
            swiftSettings: swift5
        ),
        // The WidgetKit extension. build.sh wraps this executable into
        // Contents/PlugIns/VitalsWidgets.appex with its own Info.plist and
        // sandbox entitlements. It reads only widget.json, never a sensor.
        // It must start in NSExtensionMain, as Xcode links extensions: with
        // Swift's own `main` as the entry point ExtensionFoundation traps while
        // bootstrapping and the widget gallery lists nothing.
        .executableTarget(
            name: "VitalsWidgets",
            dependencies: ["VitalsSnapshot"],
            linkerSettings: [.unsafeFlags(["-Xlinker", "-application_extension", "-Xlinker", "-e", "-Xlinker", "_NSExtensionMain"])]
        ),
        .testTarget(
            name: "VitalsTests",
            dependencies: ["Vitals", "VitalsBridge", "VitalsCore", "VitalsMachine", "VitalsContracts", "VitalsSnapshot"],
            swiftSettings: swift5
        ),
        // Machine-level tests that need bundled fixtures (Mole's recorded output).
        .testTarget(
            name: "VitalsMachineTests",
            dependencies: ["VitalsMachine"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
