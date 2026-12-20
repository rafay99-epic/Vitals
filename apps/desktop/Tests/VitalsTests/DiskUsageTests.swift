import Testing
import Foundation
@testable import VitalsCore
@testable import VitalsMachine
@testable import VitalsContracts

struct DiskUsageTests {
    private final class Home {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent("VitalsDiskTest-\(UUID().uuidString)", isDirectory: true)
        private var locked: [URL] = []

        var layout: DiskLayout { DiskLayout(home: url, applications: [url.appendingPathComponent("Applications")]) }

        @discardableResult
        func file(_ path: String, bytes: Int = 8_192) throws -> URL {
            let target = url.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
            try Data(repeating: 0x41, count: bytes).write(to: target)
            return target
        }

        func lock(_ path: String) throws {
            let target = url.appendingPathComponent(path)
            try FileManager.default.createDirectory(at: target, withIntermediateDirectories: true)
            try Data(repeating: 0x41, count: 8_192).write(to: target.appendingPathComponent("secret.bin"))
            try FileManager.default.setAttributes([.posixPermissions: 0o000], ofItemAtPath: target.path)
            locked.append(target)
        }

        deinit {
            locked.forEach { try? FileManager.default.setAttributes([.posixPermissions: 0o755], ofItemAtPath: $0.path) }
            try? FileManager.default.removeItem(at: url)
        }
    }

    @Test func anUnreadableFolderIsReportedNotCountedAsZero() throws {
        let home = Home()
        try home.file("Downloads/open.bin")
        try home.lock("Downloads/locked")

        let size = FolderSizer().measure(home.url.appendingPathComponent("Downloads"))
        #expect(size.bytes >= 8_192)
        #expect(size.unreadable.map(\.lastPathComponent) == ["locked"])
    }

    @Test func aFolderInsideAnUnreadableOneIsReportedNotMissing() throws {
        let home = Home()
        try home.lock("Library")

        let size = FolderSizer().measure(home.url.appendingPathComponent("Library/Mail"))
        #expect(size.exists)
        #expect(size.bytes == 0)
        #expect(size.unreadable.map(\.lastPathComponent) == ["Mail"])
    }

    @Test func aPermissionFailureWrappedInAnotherErrorIsStillDenied() {
        let posix = NSError(domain: NSPOSIXErrorDomain, code: Int(EACCES))
        let wrapped = NSError(domain: NSCocoaErrorDomain, code: NSFileReadUnknownError, userInfo: [NSUnderlyingErrorKey: posix])
        #expect(FolderSizer.isDenied(wrapped))
        #expect(!FolderSizer.isDenied(NSError(domain: NSCocoaErrorDomain, code: NSFileReadNoSuchFileError)))
    }

    @Test func aCategoryNothingCouldBeReadInHasNoSize() throws {
        let home = Home()
        try home.lock("Library/Mail")

        let mail = DiskSizing.Pass(layout: home.layout).size(.mail)
        #expect(mail.bytes == nil)
        #expect(mail.unreadable == ["Mail"])
        #expect(mail.items.isEmpty)
    }

    @Test func aPartlyReadableCategoryCountsOnlyWhatItReadAndNamesTheRest() throws {
        let home = Home()
        try home.file("Library/Messages/Attachments/photo.heic", bytes: 20_000)
        try home.lock("Library/Mail")

        let mail = DiskSizing.Pass(layout: home.layout).size(.mail)
        #expect((mail.bytes ?? 0) >= 20_000)
        #expect(mail.items.map(\.name) == ["Messages"])
        #expect(mail.unreadable == ["Mail"])
    }

    @Test func aCategoryWithNothingOnDiskIsAnHonestZero() {
        let mail = DiskSizing.Pass(layout: Home().layout).size(.mail)
        #expect(mail.bytes == 0)
        #expect(mail.unreadable.isEmpty)
    }

    @Test func nodeModulesMoveFromDocumentsToDeveloper() throws {
        let home = Home()
        try home.file("Code/app/src/main.ts", bytes: 4_096)
        try home.file("Code/app/node_modules/react/index.js", bytes: 40_000)
        try home.file("Code/app/node_modules/react/node_modules/scheduler/index.js", bytes: 40_000)

        let pass = DiskSizing.Pass(layout: home.layout)
        let documents = pass.size(.documents)
        let developer = pass.size(.developer)
        let code = try #require(documents.items.first { $0.name == "Code" })
        let modules = try #require(developer.items.first { $0.name == "node_modules" })
        #expect(code.bytes < 40_000)
        #expect(modules.bytes >= 80_000)
        #expect(modules.note == "Installed packages in 1 project")
    }

    @Test func hardLinkedFilesCountOnce() throws {
        let home = Home()
        let original = try home.file("Documents/folder/big.bin", bytes: 64_000)
        let link = home.url.appendingPathComponent("Downloads/big.bin")
        try FileManager.default.createDirectory(at: link.deletingLastPathComponent(), withIntermediateDirectories: true)
        try FileManager.default.linkItem(at: original, to: link)

        let pass = DiskSizing.Pass(layout: home.layout)
        #expect((pass.size(.documents).bytes ?? 0) >= 64_000)
        #expect(pass.size(.downloads).bytes == 0)
    }

    @Test func manySmallItemsFoldIntoEverythingElse() throws {
        let home = Home()
        for index in 0..<10 { try home.file("Downloads/file\(index).bin", bytes: 8_192 * (index + 1)) }

        let downloads = DiskSizing.Pass(layout: home.layout).size(.downloads)
        #expect(downloads.items.count == DiskSizing.shownItems)
        #expect(downloads.items.first?.name == "file9.bin")
        #expect(downloads.items.last?.name == "Everything else")
        #expect(downloads.items.reduce(0) { $0 + $1.bytes } == downloads.bytes)
    }

    @Test func everythingElseIsWhatTheNamedRowsLeaveAndCarriesTheUnreadableNames() {
        let volume = StartupVolume(totalBytes: 500, freeBytes: 100, systemBytes: 30, dataBytes: 370)
        let categories = [
            WireDiskCategory(id: .system, bytes: 30),
            WireDiskCategory(id: .documents, bytes: 200, unreadable: ["Desktop"]),
            WireDiskCategory(id: .mail, unreadable: ["Mail"])
        ]
        let other = DiskSizing.other(volume: volume, categories: categories)
        #expect(other.bytes == 170)
        #expect(other.unreadable == ["Desktop", "Mail"])

        let overcounted = DiskSizing.other(volume: volume, categories: [WireDiskCategory(id: .documents, bytes: 900)])
        #expect(overcounted.bytes == nil)
        #expect(DiskSizing.other(volume: nil, categories: categories).bytes == nil)
    }

    @Test func everythingElseIsUnknownWhenTheDataVolumeCantBeRead() {
        let volume = StartupVolume(totalBytes: 500, freeBytes: 100, systemBytes: nil, dataBytes: nil)
        let other = DiskSizing.other(volume: volume, categories: [WireDiskCategory(id: .system), WireDiskCategory(id: .documents, bytes: 200)])
        #expect(other.bytes == nil)
        #expect(DiskSizing.system(volume: volume).bytes == nil)
    }

    @Test func theSystemAndDataSplitIsMeasuredPerVolume() throws {
        let volume = try #require(StartupVolume.read())
        let system = try #require(volume.systemBytes)
        let data = try #require(volume.dataBytes)
        #expect(system > 1_000_000_000)
        #expect(data > 0)
        #expect(system + data <= volume.totalBytes)
    }

    @Test func anErrorOnAFolderThatStillExistsIsUnreadableNotZero() throws {
        let home = Home()
        let folder = try home.file("Documents/kept.bin").deletingLastPathComponent()
        let ioError = NSError(domain: NSPOSIXErrorDomain, code: Int(EIO))
        #expect(FolderSizer.isUnreadable(ioError, at: folder))
        #expect(!FolderSizer.isUnreadable(ioError, at: home.url.appendingPathComponent("gone")))
        #expect(FolderSizer.isUnreadable(NSError(domain: NSPOSIXErrorDomain, code: Int(EACCES)), at: home.url.appendingPathComponent("gone")))
    }

    @Test func sizingWaitsForAnIdleMacOnPower() {
        #expect(DiskUsageCenter.isIdle(cpuPercent: 8, thermal: .nominal, lowPower: false, onBattery: false))
        #expect(!DiskUsageCenter.isIdle(cpuPercent: 45, thermal: .nominal, lowPower: false, onBattery: false))
        #expect(!DiskUsageCenter.isIdle(cpuPercent: 8, thermal: .serious, lowPower: false, onBattery: false))
        #expect(!DiskUsageCenter.isIdle(cpuPercent: 8, thermal: .fair, lowPower: true, onBattery: false))
        #expect(!DiskUsageCenter.isIdle(cpuPercent: 8, thermal: .nominal, lowPower: false, onBattery: true))
        #expect(!DiskUsageCenter.isIdle(cpuPercent: nil, thermal: .nominal, lowPower: false, onBattery: false))
    }

    @Test func aBusyMacIsOneUnderRealLoadNotOneWithoutAReading() {
        #expect(DiskUsageCenter.isBusy(cpuPercent: 60, thermal: .nominal, lowPower: false, onBattery: false))
        #expect(DiskUsageCenter.isBusy(cpuPercent: 5, thermal: .serious, lowPower: false, onBattery: false))
        #expect(DiskUsageCenter.isBusy(cpuPercent: 5, thermal: .nominal, lowPower: true, onBattery: false))
        #expect(DiskUsageCenter.isBusy(cpuPercent: 5, thermal: .nominal, lowPower: false, onBattery: true))
        #expect(!DiskUsageCenter.isBusy(cpuPercent: 30, thermal: .fair, lowPower: false, onBattery: false))
        #expect(!DiskUsageCenter.isBusy(cpuPercent: nil, thermal: .nominal, lowPower: false, onBattery: false))
    }

    @Test func sizingRunsAboutOnceADay() {
        let now = Date(timeIntervalSince1970: 1_790_000_000)
        let ms = { (date: Date) in Int64(date.timeIntervalSince1970 * 1000) }
        #expect(DiskUsageCenter.isDue(sizedAt: nil, lastStart: nil, now: now))
        #expect(!DiskUsageCenter.isDue(sizedAt: ms(now.addingTimeInterval(-3_700)), lastStart: nil, now: now))
        #expect(DiskUsageCenter.isDue(sizedAt: ms(now.addingTimeInterval(-86_500)), lastStart: nil, now: now))
        #expect(!DiskUsageCenter.isDue(sizedAt: nil, lastStart: now.addingTimeInterval(-60), now: now))
    }

    @MainActor
    @Test func aSavedReportComesBackWithoutAStaleSizing() throws {
        let home = Home()
        let file = home.url.appendingPathComponent("disk.json")
        var saved = DiskUsageCenter.empty
        saved.sizedAt = 1_790_000_000_000
        saved.sizing = WireDiskSizing(startedAt: 1, done: 2, total: 9)
        try FileManager.default.createDirectory(at: home.url, withIntermediateDirectories: true)
        try JSONEncoder().encode(saved).write(to: file)

        let center = DiskUsageCenter(file: file, layout: home.layout)
        #expect(center.report.sizedAt == 1_790_000_000_000)
        #expect(center.report.sizing == nil)
        #expect(center.report.categories.map(\.id) == DiskSizing.order)
    }

    @MainActor
    private func waitWhile(_ center: DiskUsageCenter, while busy: (DiskUsageCenter) -> Bool) async throws {
        let deadline = Date().addingTimeInterval(30)
        while busy(center), Date() < deadline { try await Task.sleep(for: .milliseconds(20)) }
        #expect(!busy(center))
    }

    @MainActor
    @Test func sizeNowFromAPhoneWaitsFiveMinutesBetweenStarts() async throws {
        let home = Home()
        let center = DiskUsageCenter(file: nil, layout: home.layout)
        let start = Date()
        center.requested(now: start)
        #expect(center.isSizing)
        try await waitWhile(center) { $0.isSizing }

        center.requested(now: start.addingTimeInterval(60))
        #expect(!center.isSizing)
        center.requested(now: start.addingTimeInterval(DiskUsageCenter.requestCooldown + 1))
        #expect(center.isSizing)
        center.cancel()
    }

    @MainActor
    @Test func aCancelledSizingPutsBackTheLastFinishedReport() async throws {
        let home = Home()
        let slow = DiskLayout(home: home.url, applications: [URL(fileURLWithPath: "/System/Library")])
        let center = DiskUsageCenter(file: nil, layout: slow)
        let before = center.report
        center.sizeNow()
        try await waitWhile(center) { ($0.report.sizing?.done ?? 1) == 0 }
        #expect(center.report.categories != before.categories)

        center.cancel()
        #expect(center.report == before)
        #expect(!center.isSizing)
    }

    @MainActor
    @Test func aCancelledSizingKeepsTheCooldownButNotTheDailyWait() async throws {
        let home = Home()
        let slow = DiskLayout(home: home.url, applications: [URL(fileURLWithPath: "/System/Library")])
        let center = DiskUsageCenter(file: nil, layout: slow)
        let start = Date()
        center.requested(now: start)
        #expect(center.isSizing)
        center.cancel()

        center.requested(now: start.addingTimeInterval(60))
        #expect(!center.isSizing)
        center.sampled(cpuPercent: nil, thermal: .nominal, lowPower: false, onBattery: false, now: start.addingTimeInterval(60))
        #expect(!center.isSizing)
        center.sampled(cpuPercent: 5, thermal: .nominal, lowPower: false, onBattery: false, now: start.addingTimeInterval(60))
        #expect(center.isSizing)
        center.cancel()
    }

    @MainActor
    @Test func aBackgroundSizingStopsWhenTheMacGetsBusyAndTriesAgainLater() async throws {
        let home = Home()
        let slow = DiskLayout(home: home.url, applications: [URL(fileURLWithPath: "/System/Library")])
        let center = DiskUsageCenter(file: nil, layout: slow)
        let before = center.report
        let start = Date()
        center.sampled(cpuPercent: 5, thermal: .nominal, lowPower: false, onBattery: false, now: start)
        #expect(center.isSizing)

        center.sampled(cpuPercent: 30, thermal: .nominal, lowPower: false, onBattery: false, now: start.addingTimeInterval(2))
        #expect(center.isSizing)
        center.sampled(cpuPercent: 5, thermal: .nominal, lowPower: false, onBattery: true, now: start.addingTimeInterval(4))
        #expect(!center.isSizing)
        #expect(center.report == before)

        center.sampled(cpuPercent: 5, thermal: .nominal, lowPower: false, onBattery: false, now: start.addingTimeInterval(60))
        #expect(!center.isSizing)
        center.requested(now: start.addingTimeInterval(60))
        #expect(center.isSizing)
        center.cancel()

        center.sampled(cpuPercent: 5, thermal: .nominal, lowPower: false, onBattery: false, now: start.addingTimeInterval(DiskUsageCenter.busyRetry + 5))
        #expect(center.isSizing)
        center.cancel()
    }

    @MainActor
    @Test func askingFromThePhoneDuringABackgroundSizingKeepsItGoingWhenTheMacGetsBusy() {
        let home = Home()
        let slow = DiskLayout(home: home.url, applications: [URL(fileURLWithPath: "/System/Library")])
        let center = DiskUsageCenter(file: nil, layout: slow)
        let start = Date()
        center.sampled(cpuPercent: 5, thermal: .nominal, lowPower: false, onBattery: false, now: start)
        #expect(center.isSizing)
        center.requested(now: start.addingTimeInterval(1))
        center.sampled(cpuPercent: 90, thermal: .nominal, lowPower: false, onBattery: false, now: start.addingTimeInterval(2))
        #expect(center.isSizing)
        center.cancel()
    }

    @Test func aNodeModulesFolderThatCantBeReadStillCountsAsAProject() throws {
        let home = Home()
        try home.file("Code/app/src/main.ts", bytes: 4_096)
        try home.lock("Code/app/node_modules")

        let size = FolderSizer().measure(home.url.appendingPathComponent("Code"), carving: DiskSizing.carved)
        #expect(size.carvedFolders == 1)
        #expect(size.unreadable.map(\.lastPathComponent) == ["node_modules"])
    }

    @MainActor
    @Test func aSizingThePhoneAskedForFinishesEvenWhenTheMacIsBusy() {
        let home = Home()
        let slow = DiskLayout(home: home.url, applications: [URL(fileURLWithPath: "/System/Library")])
        let center = DiskUsageCenter(file: nil, layout: slow)
        let start = Date()
        center.requested(now: start)
        center.sampled(cpuPercent: 90, thermal: .serious, lowPower: true, onBattery: true, now: start.addingTimeInterval(2))
        #expect(center.isSizing)
        center.cancel()
    }

    @MainActor
    @Test func cancellingWhenNothingRunsKeepsTheCooldown() async throws {
        let home = Home()
        let center = DiskUsageCenter(file: nil, layout: home.layout)
        let start = Date()
        center.requested(now: start)
        try await waitWhile(center) { $0.isSizing }

        center.cancel()
        center.requested(now: start.addingTimeInterval(60))
        #expect(!center.isSizing)
    }
}
