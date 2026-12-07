// swift-tools-version: 6.0
import PackageDescription

let swift5: [SwiftSetting] = [.swiftLanguageMode(.v5)]

let package = Package(
    name: "Vitals",
    platforms: [.macOS(.v15)],
    dependencies: [.package(url: "https://github.com/getsentry/sentry-cocoa", exact: "9.31.0")],
    targets: [
        .target(name: "PrivateSensors"),
        .target(name: "VitalsContracts", swiftSettings: swift5),

        .target(name: "VitalsSnapshot"),
        .target(
            name: "VitalsMachine",
            dependencies: ["PrivateSensors", "VitalsContracts", .product(name: "Sentry", package: "sentry-cocoa")],

            swiftSettings: swift5 + [.enableUpcomingFeature("BareSlashRegexLiterals")],
            linkerSettings: [.linkedFramework("IOKit")]
        ),
        .target(
            name: "VitalsCore",
            dependencies: ["VitalsMachine", "VitalsContracts", "VitalsSnapshot"],
            swiftSettings: swift5,

            linkerSettings: [.linkedLibrary("sqlite3"), .linkedFramework("WidgetKit")]
        ),
        .target(
            name: "VitalsBridge",
            dependencies: ["VitalsCore", "VitalsMachine", "VitalsContracts"],
            swiftSettings: swift5
        ),
        .executableTarget(
            name: "Vitals",
            dependencies: ["VitalsBridge", "VitalsCore", "VitalsContracts", "VitalsSnapshot"],
            path: "Sources/VitalsApp",
            swiftSettings: swift5
        ),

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

        .testTarget(
            name: "VitalsMachineTests",
            dependencies: ["VitalsMachine"],
            resources: [.copy("Fixtures")]
        ),
    ]
)
