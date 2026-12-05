import Foundation

package struct AlertEvent: Identifiable {
    package let time: Date
    package let message: String
    package var id: Date { time }

    package init(time: Date, message: String) {
        self.time = time
        self.message = message
    }
}

package enum AlertLog {
    package static func record(message: String, at time: Date) {
        HistoryDatabase.shared.recordAlert(message: message.replacingOccurrences(of: "\n", with: " "), at: time)
    }

    package static func recent(limit: Int = 50) -> [AlertEvent] {
        HistoryDatabase.shared.recentAlerts(limit: limit)
    }
}
