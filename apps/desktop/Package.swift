// swift-tools-version: 6.0
import PackageDescription

// Layers, bottom to top. Each target may import only the ones below it, so a
// view that reaches for SMC doesn't compile:
//   PrivateSensors (C shim) → VitalsContracts (wire types) → VitalsMachine
//   (hardware + OS access) → VitalsCore (sampling, rules, store, commands)
//   → VitalsBridge (gateway process) → Vitals (SwiftUI app).
// Cross-target API uses the `package` access level, never `public`.
let swift5: [SwiftSetting] = [.swiftLanguageMode(.v5)]

let package = Package(
    name: "Vitals",
    platforms: [.macOS(.v15)],
    dependencies: [.package(url: "https://github.com/getsentry/sentry-cocoa", exact: "9.31.0")],
    targets: [
        .target(name: "PrivateSensors"),
        .target(name: "VitalsContracts", swiftSettings: swift5),
        .target(
            name: "VitalsMachine",
            dependencies: ["PrivateSensors", "VitalsContracts", .product(name: "Sentry", package: "sentry-cocoa")],
            // Mole's output parsers use regex literals.
            swiftSettings: swift5 + [.enableUpcomingFeature("BareSlashRegexLiterals")],
            linkerSettings: [.linkedFramework("IOKit")]
        ),
        .target(
            name: "VitalsCore",
            dependencies: ["VitalsMachine", "VitalsContracts"],
            swiftSettings: swift5,
            // libsqlite3 ships with macOS: `import SQLite3` against it keeps the
            // history store dependency-free. Sentry stays the only package.
            linkerSettings: [.linkedLibrary("sqlite3")]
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
        .testTarget(
            name: "VitalsTests",
            dependencies: ["Vitals", "VitalsBridge", "VitalsCore", "VitalsMachine", "VitalsContracts"],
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
