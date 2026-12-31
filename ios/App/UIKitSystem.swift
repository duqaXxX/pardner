import UIKit
import UserNotifications

/// The phone's pasteboard, browser, scanner and notifications (`PhoneSystem`). The general pasteboard
/// is what Universal Clipboard carries to the Mac (design M8).
struct UIKitSystem: PhoneSystem {
    @MainActor func write(_ text: String) -> Bool {
        UIPasteboard.general.string = text
        return true
    }

    @MainActor func open(_ url: URL) async -> Bool {
        await UIApplication.shared.open(url)
    }

    @MainActor func notificationPermission() async -> NotificationPermission {
        switch await UNUserNotificationCenter.current().notificationSettings().authorizationStatus {
        case .notDetermined: .notAsked
        case .denied: .refused
        default: .allowed
        }
    }

    @MainActor func requestNotifications() async {
        guard UIApplication.shared.applicationState == .active else { return }
        // A failure leaves the permission as it was, which is read next.
        _ = try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])
    }

    @MainActor func registerForRemoteNotifications() {
        UIApplication.shared.registerForRemoteNotifications()
    }

    @MainActor func deliveredNotifications() async -> [DeliveredNotification] {
        await UNUserNotificationCenter.current().deliveredNotifications().compactMap {
            DeliveredNotification(identifier: $0.request.identifier, userInfo: $0.request.content.userInfo)
        }
    }

    @MainActor func removeDeliveredNotifications(_ identifiers: [String]) {
        UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: identifiers)
    }

    @MainActor func scanCode() async -> Scan {
        guard let presenter = Self.presenter() else { return .unavailable }
        return await CodeScanner().scan(over: presenter)
    }

    /// The controller a sheet goes over: the topmost of the app's one window.
    @MainActor private static func presenter() -> UIViewController? {
        let scenes = UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
        var top = scenes.compactMap(\.keyWindow).first?.rootViewController
        while let next = top?.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }
}
