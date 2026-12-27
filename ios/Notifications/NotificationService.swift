// The notification service extension (push design 7): it opens the envelope of one push and answers
// with a notification composed from it. It writes nothing, connects to nothing and logs nothing.
// `app/push/`, as `push.js`, opens and composes in a JavaScriptCore context over the contexts' own
// primitives and two uses of the phone's push key.
import Foundation
import JavaScriptCore
import os
import UserNotifications

/// What the extension takes from the system; a test gives its own.
struct NotificationSeams {
    /// `<app group>/<app>/push`, with a folder for each device id in it.
    var folder: URL?
    var script: URL?
    var enclave: any EnclaveBackend

    static func system() -> NotificationSeams {
        NotificationSeams(
            folder: NotificationService.app(of: Bundle.main.bundleIdentifier).flatMap { AppGroup.pushFolder(app: $0) },
            script: Bundle.main.url(forResource: "push", withExtension: "js", subdirectory: "push"),
            enclave: systemEnclave())
    }
}

final class NotificationService: UNNotificationServiceExtension {
    var seams = NotificationSeams.system()

    private struct Waiting {
        let handler: (UNNotificationContent) -> Void
        let userInfo: [String: String]
    }

    /// The handler still to be called, by whoever takes it first: the composition or the end of the time.
    private let waiting = OSAllocatedUnfairLock<Waiting?>(uncheckedState: nil)

    override func didReceive(_ request: UNNotificationRequest, withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void) {
        // The envelope alone is taken of the relay's payload (`src/relay/apns.ts`): a relay that lies
        // sets no text, category, badge or sound.
        let envelope = PushEnvelope(userInfo: request.content.userInfo)
        let userInfo = envelope?.userInfo ?? [:]
        waiting.withLockUnchecked { $0 = Waiting(handler: contentHandler, userInfo: userInfo) }
        answer(envelope?.data.flatMap(composed))
    }

    override func serviceExtensionTimeWillExpire() {
        answer(nil)
    }

    /// Calls the handler once, with `composed` or with the fixed text. Either keeps the envelope, so
    /// that the app can find and open the notification later.
    private func answer(_ composed: UNMutableNotificationContent?) {
        guard let taken = waiting.withLockUnchecked({ state in
            defer { state = nil }
            return state
        }) else { return }
        let content = composed ?? UNMutableNotificationContent()
        if composed == nil {
            content.title = "Pardner"
            content.body = "Something is waiting"
        }
        content.sound = .default
        content.userInfo = taken.userInfo
        taken.handler(content)
    }

    /// The notification of `envelope`, without sound and `userInfo`; `nil` when anything fails. The
    /// context is made for one notification: no state is kept between two.
    private func composed(_ envelope: Data) -> UNMutableNotificationContent? {
        guard let folder = seams.folder, let url = seams.script, let script = try? String(contentsOf: url, encoding: .utf8),
              let context = JSContext(virtualMachine: JSVirtualMachine()) else { return nil }
        let values = Values(context: context)
        let enclave = values.object()
        EnclaveMethods.uses(values, enclave, seams.enclave, live: { true })
        let host = values.object([("crypto", PrimitivesObject.make(values)), ("enclave", enclave)])
        context.setObject(host, forKeyedSubscript: "pushHost" as NSString)
        context.evaluateScript(script)
        guard context.exception == nil, let push = context.objectForKeyedSubscript("PardnerPush"), push.isObject,
              let bytes = try? values.bytes(envelope),
              let device = push.invokeMethod("device", withArguments: [bytes]), device.isString else { return nil }
        let phone = folder.appendingPathComponent(device.toString(), isDirectory: true)
        // A file that cannot be read, as before the first unlock since a restart, gives the fixed text.
        guard let key = Self.keyBlob(phone).flatMap({ try? values.bytes($0) }),
              let entry = try? String(contentsOf: phone.appendingPathComponent("entry.json"), encoding: .utf8),
              let note = push.invokeMethod("notification", withArguments: [bytes, key, values.text(entry)]),
              context.exception == nil, note.isObject else { return nil }
        let text = { (name: String) in note.forProperty(name).flatMap { $0.isString ? $0.toString() : nil } ?? "" }
        let content = UNMutableNotificationContent()
        content.title = text("title")
        content.subtitle = text("subtitle")
        content.body = text("body")
        content.threadIdentifier = text("thread")
        return content
    }

    /// The blob of the push key of the phone whose folder is `phone`: the one place it is read from.
    private static func keyBlob(_ phone: URL) -> Data? {
        try? Data(contentsOf: phone.appendingPathComponent("push.receive"))
    }

    /// The app's bundle identifier, of the extension's: its own without `.notifications`.
    static func app(of identifier: String?) -> String? {
        let suffix = ".notifications"
        guard let identifier, identifier.hasSuffix(suffix), identifier.count > suffix.count else { return nil }
        return String(identifier.dropLast(suffix.count))
    }
}
