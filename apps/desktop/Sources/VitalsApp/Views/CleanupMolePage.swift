import SwiftUI
import VitalsCore
import VitalsMachine

/// Quick clean, run by the bundled Mole. Mole has no item picking: a run removes
/// everything it previewed except protected paths, so each row offers Protect
/// instead of a checkbox. Sizes are Mole's own text, never re-estimated.
struct CleanupMolePage: View {
    @Bindable var model: CleanupModel
    @Environment(AppSettings.self) private var settings
    @State private var confirming = false
    @State private var expanded: Set<String> = []

    var body: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    hero
                    if let preview = model.molePreview {
                        if preview.plan.sections.isEmpty {
                            allClean
                        } else {
                            sections(preview)
                        }
                    } else if !model.isMoleScanning {
                        idlePrompt
                    }
                }
                .padding(20)
            }
            Divider().opacity(0.5)
            footer
        }
        .onAppear {
            if settings.autoScanCleanup, model.molePreview == nil { model.scanMole() }
        }
        .confirmationDialog(confirmTitle, isPresented: $confirming, titleVisibility: .visible) {
            Button("Clean", role: .destructive) { model.cleanMole() }
        } message: {
            Text("Mole permanently deletes everything listed, including the Trash. Protected paths are skipped. Files that appear before it runs may be removed too; Vitals tells you if any were.")
        }
        .alert(
            "Cleanup finished",
            isPresented: Binding(get: { model.moleOutcome != nil }, set: { if !$0 { model.dismissMoleOutcome() } }),
            presenting: model.moleOutcome
        ) { _ in
            Button("OK") { model.dismissMoleOutcome() }
        } message: { outcome in
            Text(outcomeMessage(outcome))
        }
        .alert(
            "Cleanup didn't run",
            isPresented: Binding(get: { model.moleError != nil }, set: { if !$0 { model.dismissMoleError() } }),
            presenting: model.moleError
        ) { _ in
            Button("OK") { model.dismissMoleError() }
        } message: { Text($0) }
    }

    // MARK: Hero

    private var hero: some View {
        PageHero(value: heroValue, subtitle: heroSubtitle) {
            ScanButtons(
                isScanning: model.isMoleScanning,
                hasRun: model.molePreview != nil,
                disabled: model.isMoleCleaning,
                help: "Ask Mole what it would clean",
                scan: { model.scanMole() },
                stop: { model.cancelMoleScan() }
            )
        }
    }

    private var heroValue: String {
        if model.isMoleScanning { return "Scanning…" }
        guard let preview = model.molePreview else { return "—" }
        return preview.plan.summary?.potential.text ?? "All clean"
    }

    private var heroSubtitle: String {
        if model.isMoleScanning { return "Mole is measuring caches, logs and the Trash" }
        guard let summary = model.molePreview?.plan.summary else {
            return model.molePreview == nil ? "scan to see what Mole would clean" : "nothing worth reclaiming right now"
        }
        return "\(summary.items) items across \(summary.categories) categories"
    }

    // MARK: States

    private var idlePrompt: some View {
        EmptyStateView(
            symbol: "sparkles",
            tint: .orange,
            title: "Free up space with Mole",
            message: "Vitals runs Mole to find regenerable junk in your home folder: caches, logs, leftovers of removed apps and the Trash. Nothing is deleted until you confirm. Protect anything you want Mole to keep; terminal Mole respects it too.",
            hints: [
                .init(symbol: "shippingbox", label: "Caches"),
                .init(symbol: "doc.text", label: "Logs"),
                .init(symbol: "trash", label: "Trash")
            ]
        ) {
            Button { model.scanMole() } label: {
                Label("Scan", systemImage: "magnifyingglass")
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
        }
    }

    private var allClean: some View {
        EmptyStateView(symbol: "checkmark.seal.fill", tint: .green, title: "All clean", message: "Mole found nothing worth reclaiming right now.") {
            Button { model.scanMole() } label: { Label("Rescan", systemImage: "arrow.clockwise") }
                .controlSize(.large)
        }
    }

    // MARK: Sections

    private func sections(_ preview: MoleCleanup.Preview) -> some View {
        LazyVStack(alignment: .leading, spacing: 10) {
            ForEach(preview.plan.sections, id: \.title) { section in
                sectionCard(section)
            }
        }
    }

    private func sectionCard(_ section: CleanPlan.Section) -> some View {
        let isOpen = expanded.contains(section.title)
        return VStack(alignment: .leading, spacing: 0) {
            Button {
                withAnimation(.spring(response: 0.28, dampingFraction: 0.85)) {
                    if isOpen { expanded.remove(section.title) } else { expanded.insert(section.title) }
                }
            } label: {
                HStack(spacing: 10) {
                    IconTile(symbol: symbol(for: section.title), tint: .orange)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(section.title).font(.system(size: 13, weight: .semibold))
                        Text("\(section.items.count) item\(section.items.count == 1 ? "" : "s")")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    Text(sizeText(section))
                        .font(.system(size: 14, weight: .semibold, design: .rounded))
                        .monospacedDigit()
                    Image(systemName: "chevron.right")
                        .font(.caption.weight(.semibold))
                        .foregroundStyle(.tertiary)
                        .rotationEffect(.degrees(isOpen ? 90 : 0))
                }
                .padding(12)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if isOpen {
                Divider().opacity(0.5)
                VStack(spacing: 0) {
                    ForEach(section.items, id: \.path) { item in itemRow(item) }
                }
                .padding(.vertical, 4)
            }
        }
        .insetCard()
    }

    private func itemRow(_ item: CleanPlan.Item) -> some View {
        let protected = model.protectedPaths.contains(item.path)
        return HStack(spacing: 8) {
            Text((item.path as NSString).abbreviatingWithTildeInPath)
                .font(.system(size: 12))
                .lineLimit(1)
                .truncationMode(.middle)
                .foregroundStyle(item.countedUnder == nil ? .primary : .secondary)
                .help(item.countedUnder.map { "Counted under \($0)" } ?? item.path)
            Spacer(minLength: 8)
            Text(item.size.text)
                .font(.system(size: 12, design: .rounded))
                .monospacedDigit()
                .foregroundStyle(.secondary)
            Button(protected ? "Protected" : "Protect") { model.protect(item.path) }
                .controlSize(.small)
                .disabled(protected || model.isMoleScanning || model.isMoleCleaning)
                .help("Adds this path to Mole's whitelist, shared with terminal Mole")
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 5)
    }

    private func sizeText(_ section: CleanPlan.Section) -> String {
        let countable = section.items.filter { $0.countedUnder == nil }
        let bytes = countable.compactMap(\.size.bytes)
        // Only total when every row had a plain size; otherwise say what's known.
        guard bytes.count == countable.count else { return "\(countable.count) rows" }
        return formatBytes(UInt64(max(0, bytes.reduce(0, +))))
    }

    private func symbol(for title: String) -> String {
        let t = title.lowercased()
        if t.contains("trash") { return "trash" }
        if t.contains("log") { return "doc.text" }
        if t.contains("browser") { return "safari" }
        if t.contains("dev") || t.contains("xcode") { return "hammer" }
        if t.contains("app") { return "app.badge" }
        return "shippingbox"
    }

    // MARK: Footer

    private var footer: some View {
        HStack(spacing: 10) {
            Label("Run by Mole\(model.moleVersion.map { " \($0)" } ?? ""). Protected paths are never touched.", systemImage: "checkmark.shield")
                .font(.caption)
                .foregroundStyle(.secondary)
            Spacer()
            Button {
                confirming = true
            } label: {
                Label(model.isMoleCleaning ? "Cleaning…" : "Clean", systemImage: "sparkles")
            }
            .buttonStyle(.borderedProminent)
            .controlSize(.large)
            .disabled(model.molePreview?.plan.summary == nil || model.isMoleCleaning || model.isMoleScanning)
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 12)
    }

    private var confirmTitle: String {
        guard let potential = model.molePreview?.plan.summary?.potential.text else { return "Clean?" }
        return "Clean \(potential)?"
    }

    private func outcomeMessage(_ outcome: MoleCleanup.Outcome) -> String {
        var text = "Mole removed \(outcome.removedIsLowerBound ? "at least " : "")\(outcome.removed) item\(outcome.removed == 1 ? "" : "s")"
        if let potential = outcome.potential { text += " (it estimated \(potential.text))" }
        text += "."
        if outcome.checked < outcome.removed {
            text += " Vitals compared the newest \(outcome.checked) with the preview; Mole's log lists at most \(MoleCleanup.historyLimit) at a time."
        }
        if !outcome.unexpected.isEmpty {
            text += " \(outcome.unexpected.count) of them weren't in the preview: \(outcome.unexpected.prefix(3).map { ($0 as NSString).abbreviatingWithTildeInPath }.joined(separator: ", "))."
        }
        return text
    }
}
