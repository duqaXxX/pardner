// The notifier's side of macOS (menu bar item design 4.4): the categories with their buttons, the notification centre behind `NotificationCentre`, and the delegate that answers a press. Nothing here runs in a test
// process, which has no app bundle for `UNUserNotificationCenter.current()`: the centre is reached only inside the methods the app calls.
// Swift 6: the system calls the delegate off the main thread, and the completion handlers of its API are not used (the async forms are), so no closure of ours inherits the main actor by accident.
import Foundation
@preconcurrency import UserNotifications

/// The categories a request's notification takes, by the card's own words (`RequestCardModel.controls`): Allow and Deny for a permission, Run and Don't run for a shell command, Send anyway and Don't send for a reply
/// the bot holds. A press needs the Mac unlocked.
enum NotificationCategories {
    static let permission = "permission", shell = "shell", hold = "hold"
    /// The identifiers of the two buttons, the same in every category.
    static let primary = "primary", secondary = "secondary"
    static let titles: [String: (primary: String, secondary: String)] = [
        permission: ("Allow", "Deny"),
        shell: ("Run", "Don\u{2019}t run"),
        hold: ("Send anyway", "Don\u{2019}t send"),
    ]

    static func all() -> Set<UNNotificationCategory> {
        Set(titles.map { category, titles in
            // An answer from a notification approves or refuses as the owner: nobody at a locked Mac gives it.
            let actions = [UNNotificationAction(identifier: primary, title: titles.primary, options: [.authenticationRequired]),
                           UNNotificationAction(identifier: secondary, title: titles.secondary, options: [.authenticationRequired, .destructive])]
            return UNNotificationCategory(identifier: category, actions: actions, intentIdentifiers: [], options: [])
        })
    }
}

@MainActor
final class SystemNotificationCentre: NotificationCentre {
    func prepare() { UNUserNotificationCenter.current().setNotificationCategories(NotificationCategories.all()) }

    func request() async -> Bool { (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound])) ?? false }

    func access() async -> NotificationAccess {
        Self.access(of: await UNUserNotificationCenter.current().notificationSettings().authorizationStatus)
    }

    /// A denial is the only refusal: an owner who chose the None alert style keeps Notification Center and gets the notifications there.
    static func access(of status: UNAuthorizationStatus) -> NotificationAccess {
        switch status {
        case .notDetermined: .undecided
        case .denied: .refused
        case .authorized, .provisional, .ephemeral: .allowed
        @unknown default: .refused
        }
    }

    func add(_ note: AppNotification) async throws {
        let content = UNMutableNotificationContent()
        content.title = note.title
        content.subtitle = note.subtitle ?? ""
        content.body = note.body
        content.sound = .default
        content.threadIdentifier = note.group
        content.userInfo = note.info
        if let category = note.category { content.categoryIdentifier = category }
        try await UNUserNotificationCenter.current().add(UNNotificationRequest(identifier: note.id, content: content, trigger: nil))
    }

    func remove(_ ids: [String]) {
        let centre = UNUserNotificationCenter.current()
        centre.removeDeliveredNotifications(withIdentifiers: ids)
        centre.removePendingNotificationRequests(withIdentifiers: ids)
    }

    func delivered() async -> [DeliveredNotification] {
        await UNUserNotificationCenter.current().deliveredNotifications().map {
            DeliveredNotification(id: $0.request.identifier, info: NotificationResponder.info($0.request.content.userInfo))
        }
    }
}

/// The delegate of the notification centre: every notification is shown, also for the thread in view (D13), and a press goes to the notifier. The app delegate holds it, as the centre keeps it weakly.
public final class NotificationResponder: NSObject, UNUserNotificationCenterDelegate, Sendable {
    static let presentation: UNNotificationPresentationOptions = [.banner, .list, .sound]

    private let notifier: SessionNotifier

    public init(notifier: SessionNotifier) { self.notifier = notifier }

    /// The reply a button or a click asks, nil for a dismissal.
    static func reply(for action: String) -> NotificationReply? {
        switch action {
        case UNNotificationDefaultActionIdentifier: .open
        case NotificationCategories.primary: .primary
        case NotificationCategories.secondary: .secondary
        default: nil
        }
    }

    /// The strings a notification carries in its `userInfo`.
    static func info(_ userInfo: [AnyHashable: Any]) -> [String: String] {
        userInfo.reduce(into: [:]) { if let key = $1.key as? String, let value = $1.value as? String { $0[key] = value } }
    }

    public func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        Self.presentation
    }

    public func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse) async {
        guard let reply = Self.reply(for: response.actionIdentifier) else { return }
        let info = Self.info(response.notification.request.content.userInfo)
        // The system calls this off the main thread: the hop is explicit.
        await notifier.receive(reply, info: info)
    }
}
