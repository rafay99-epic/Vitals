import AppKit
import Quartz
import SwiftUI

@MainActor
final class PreviewPanel: NSResponder, @preconcurrency QLPreviewPanelDataSource, @preconcurrency QLPreviewPanelDelegate {
    static let shared = PreviewPanel()

    private var urls: [URL] = []
    private var closed: (() -> Void)?

    var isVisible: Bool { QLPreviewPanel.sharedPreviewPanelExists() && QLPreviewPanel.shared().isVisible }

    func show(_ urls: [URL], closed: @escaping () -> Void) {
        guard let window = NSApp.mainWindow ?? NSApp.windows.first(where: { $0.isVisible && $0.canBecomeMain }),
              let panel = QLPreviewPanel.shared()
        else { return }
        if window.nextResponder !== self {
            nextResponder = window.nextResponder
            window.nextResponder = self
        }
        self.urls = urls
        self.closed = closed
        panel.updateController()
        panel.reloadData()
        panel.currentPreviewItemIndex = 0
        panel.makeKeyAndOrderFront(nil)
    }

    func append(_ url: URL) {
        urls.append(url)
        if isVisible { QLPreviewPanel.shared().reloadData() }
    }

    func dismiss() {
        if isVisible { QLPreviewPanel.shared().orderOut(nil) }
    }

    func close() {
        closed = nil
        dismiss()
    }

    override func acceptsPreviewPanelControl(_ panel: QLPreviewPanel!) -> Bool { !urls.isEmpty }

    override func beginPreviewPanelControl(_ panel: QLPreviewPanel!) {
        panel.dataSource = self
        panel.delegate = self
    }

    override func endPreviewPanelControl(_ panel: QLPreviewPanel!) {
        panel.dataSource = nil
        panel.delegate = nil
        guard !panel.isVisible else { return }
        let closed = closed
        self.closed = nil
        closed?()
    }

    func numberOfPreviewItems(in panel: QLPreviewPanel!) -> Int { urls.count }

    func previewPanel(_ panel: QLPreviewPanel!, previewItemAt index: Int) -> QLPreviewItem! { urls[index] as NSURL }

    func previewPanel(_ panel: QLPreviewPanel!, handle event: NSEvent!) -> Bool {
        guard event.type == .keyDown, urls.count > 1 else { return false }
        let step: Int
        switch event.specialKey {
        case .leftArrow?, .upArrow?: step = -1
        case .rightArrow?, .downArrow?: step = 1
        default: return false
        }
        panel.currentPreviewItemIndex = (panel.currentPreviewItemIndex + step + urls.count) % urls.count
        return true
    }
}

extension View {
    func spaceToPreview(_ action: @escaping () -> Bool) -> some View {
        modifier(SpaceToPreview(action: action))
    }
}

private struct SpaceToPreview: ViewModifier {
    let action: () -> Bool
    @State private var monitor = SpaceMonitor()

    func body(content: Content) -> some View {
        monitor.action = action
        return content
            .onAppear { monitor.start() }
            .onDisappear { monitor.stop() }
    }
}

@MainActor
private final class SpaceMonitor {
    var action: () -> Bool = { false }
    private var token: Any?

    func start() {
        guard token == nil else { return }
        token = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            guard let self, event.keyCode == 49, !event.isARepeat,
                  event.modifierFlags.isDisjoint(with: [.command, .option, .control, .shift])
            else { return event }
            if PreviewPanel.shared.isVisible {
                PreviewPanel.shared.dismiss()
                return nil
            }
            guard event.window?.isMainWindow == true, !(event.window?.firstResponder is NSText) else { return event }
            return self.action() ? nil : event
        }
    }

    func stop() {
        if let token { NSEvent.removeMonitor(token) }
        token = nil
    }
}
