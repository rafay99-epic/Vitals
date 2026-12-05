import Foundation
import VitalsCore
import AppKit

@main
enum Main {
    static func main() {
        let arguments = CommandLine.arguments

        if arguments.contains("--probe") {
            Probe.run()
        } else if getuid() == 0 {
            unloadRetiredFanHelper()
        } else {
            let myPID = NSRunningApplication.current.processIdentifier
            if let bundleID = Bundle.main.bundleIdentifier,
               let other = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
                   .first(where: { $0.processIdentifier != myPID && $0.activationPolicy != .prohibited }) {
                other.activate(options: [.activateAllWindows])
                exit(0)
            }
            VitalsApp.main()
        }
    }

    private static func unloadRetiredFanHelper() -> Never {
        let label = (Bundle.main.bundleIdentifier ?? "com.syntaxlabtechnology.vitals") + ".fand"
        try? FileManager.default.removeItem(atPath: "/Library/LaunchDaemons/\(label).plist")
        let launchctl = Process()
        launchctl.executableURL = URL(fileURLWithPath: "/bin/launchctl")
        launchctl.arguments = ["bootout", "system/\(label)"]
        if (try? launchctl.run()) != nil { launchctl.waitUntilExit() }
        exit(0)
    }
}
