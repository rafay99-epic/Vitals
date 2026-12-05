import Foundation
import VitalsCore
import AppKit

@main
enum Main {
    static func main() {
        let arguments = CommandLine.arguments

        if arguments.contains("--probe") {
            Probe.run()
        } else {
            guard getuid() != 0 else { exit(0) }
            let myPID = NSRunningApplication.current.processIdentifier
            if let bundleID = Bundle.main.bundleIdentifier,
               let other = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
                   .first(where: { $0.processIdentifier != myPID }) {
                other.activate(options: [.activateAllWindows])
                exit(0)
            }
            VitalsApp.main()
        }
    }
}
