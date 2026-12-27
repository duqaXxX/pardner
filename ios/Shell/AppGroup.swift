import Foundation

/// The app group of Pardner and Pardner Dev (push design 5), where the app keeps what the notification
/// extension reads. Its name is the build setting PARDNER_APP_GROUP, which both `Info.plist`s hold.
enum AppGroup {
    /// `<app group>/<app>/push`, the folder of the push files of the app whose identifier is `app`;
    /// `nil` when the bundle names no group or iOS gives the group no folder.
    static func pushFolder(app: String, bundle: Bundle = .main) -> URL? {
        guard let name = bundle.object(forInfoDictionaryKey: "PardnerAppGroup") as? String, !name.isEmpty else { return nil }
        return FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: name)?
            .appendingPathComponent(app, isDirectory: true).appendingPathComponent("push", isDirectory: true)
    }
}
