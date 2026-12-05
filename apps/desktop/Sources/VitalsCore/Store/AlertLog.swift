import Foundation

/// One recorded alert firing, for History's "Recent alerts" list.
package struct AlertEvent: Identifiable {
    package let time: Date
    package let message: String
    package var id: Date { time }

    package init(time: Date, message: String) {
        self.time = time
        self.message = message
    }
}

/// Fired alerts, stored in `HistoryDatabase`'s `alerts` table. Best-effort: an
/// alert log isn't critical data, so a failed write is dropped.
package enum AlertLog {
    package static func record(message: String, at time: Date) {
        HistoryDatabase.shared.recordAlert(message: message.replacingOccurrences(of: "\n", with: " "), at: time)
    }

    /// The most recent events, newest first.
    package static func recent(limit: Int = 50) -> [AlertEvent] {
        HistoryDatabase.shared.recentAlerts(limit: limit)
    }
}
