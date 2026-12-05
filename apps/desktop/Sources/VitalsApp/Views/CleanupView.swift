import SwiftUI

struct CleanupView: View {
    @Bindable var model: CleanupModel

    @AppStorage("cleanupPage") private var page: CleanupPage = .quick

    var body: some View {
        VStack(spacing: 0) {
            picker
            Divider()
                .opacity(0.5)
            ZStack {
                switch page {
                case .quick:
                    CleanupMolePage(model: model)
                        .transition(.opacity)
                case .developer:
                    CleanupDeveloperPage(model: model)
                        .transition(.opacity)
                }
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .animation(.spring(response: 0.28, dampingFraction: 0.85), value: page)
        }
    }

    private var picker: some View {
        HStack {
            Picker(selection: $page) {
                ForEach(CleanupPage.allCases) { option in
                    Label(option.title, systemImage: option.symbol).tag(option)
                }
            } label: {
                Label(page.title, systemImage: page.symbol)
            }
            .pickerStyle(.menu)
            .labelsHidden()
            .fixedSize()
            .disabled(model.isDevCleaning || model.isMoleCleaning)
            Spacer()
        }
        .padding(.horizontal, 20)
        .padding(.vertical, 10)
    }
}
