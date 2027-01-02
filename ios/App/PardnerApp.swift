import SwiftUI
import UIKit
import UserNotifications
import VisionKit
import WebKit

@main
struct PardnerApp: App {
    @Environment(\.scenePhase) private var phase
    @UIApplicationDelegateAdaptor(AppDelegate.self) private var delegate
    private var model: AppModel { delegate.model }

    var body: some Scene {
        WindowGroup {
            // The page draws to the screen's edges and keeps clear of the safe areas itself (design M6). A switch of person
            // gives the bridge another web view (persons design, P3): `id` has the screen's view made again for it.
            if let web = model.pages?.page.webView {
                Pages(web: web).id(ObjectIdentifier(web)).ignoresSafeArea()
            } else {
                Color(Pages.ground, bundle: .main).ignoresSafeArea()
            }
        }
            // `initial`: the phase the app launches in is entered too.
            .onChange(of: phase, initial: true) { _, phase in model.entered(phase) }
    }
}

/// The web view of the pages, the bridge's now.
private struct Pages: UIViewRepresentable {
    /// The pages' `--color-bg`, light and dark, as the launch screen has it (`Info.plist`).
    static let ground = "Ground"

    let web: WKWebView

    func makeUIView(context: Context) -> WKWebView {
        web.scrollView.contentInsetAdjustmentBehavior = .never
        // A web view is white until its page draws: the ground shows instead.
        web.isOpaque = false
        web.backgroundColor = UIColor(named: Self.ground)
        web.scrollView.backgroundColor = web.backgroundColor
        return web
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// What iOS tells the app alone (push design 4).
@MainActor
final class AppDelegate: NSObject, UIApplicationDelegate, UNUserNotificationCenterDelegate {
    /// Made at launch, so that the shell starts with the app.
    private(set) lazy var model = AppModel()

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        // Set here: a later assignment may miss a notification that opened the app (Apple).
        UNUserNotificationCenter.current().delegate = self
        _ = model
        return true
    }

    // A failed registration changes nothing: an older one stays, and the next `.active` asks again.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        model.registered(deviceToken: token)
    }

    // With the app open, the notification of the thread on screen is silent and any other shows (push design 10). Both
    // methods below answer iOS on the main actor, where their `async` forms would answer it off the main thread (SE-0338),
    // and take what they need off iOS's objects before they get there.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification,
                                            withCompletionHandler completionHandler: @escaping @Sendable (UNNotificationPresentationOptions) -> Void) {
        let thread = notification.request.content.threadIdentifier
        Task { @MainActor in completionHandler(await presentation(thread: thread)) }
    }

    // A tap (push design 9). No category is declared, so iOS reports no other action.
    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                            withCompletionHandler completionHandler: @escaping @Sendable () -> Void) {
        let request = response.notification.request
        let tapped = response.actionIdentifier == UNNotificationDefaultActionIdentifier
            ? DeliveredNotification(identifier: request.identifier, userInfo: request.content.userInfo) : nil
        Task { @MainActor in
            if let tapped { model.tapped(envelope: tapped.envelope) }
            completionHandler()
        }
    }

    /// The thread identifier of the fixed text is empty: it names no thread.
    private func presentation(thread: String) async -> UNNotificationPresentationOptions {
        if !thread.isEmpty, await model.shows(thread: thread) { return [] }
        return [.banner, .list, .sound]
    }
}

/// The app's one shell and page view, and what `UIApplication` tells them.
@MainActor
@Observable
final class AppModel {
    private let shell: Shell?
    /// The page view and its bridge, once its rules are compiled.
    private(set) var pages: PageBridge?
    private var life = AppLife()

    init() {
        let built = Bundle.main.url(forResource: "built", withExtension: nil)
        do throws(StartFault) {
            shell = try Self.makeShell(try BuiltFiles.scripts(built))
        } catch {
            MainLog.start(error)
            shell = nil
        }
        guard let built, let shell else { return }
        shell.setProtectedData(available: UIApplication.shared.isProtectedDataAvailable)
        let center = NotificationCenter.default
        _ = center.addObserver(forName: UIApplication.protectedDataWillBecomeUnavailableNotification, object: nil, queue: .main) { _ in
            shell.setProtectedData(available: false)
        }
        _ = center.addObserver(forName: UIApplication.protectedDataDidBecomeAvailableNotification, object: nil, queue: .main) { _ in
            shell.setProtectedData(available: true)
            shell.readable()
        }
        shell.start()
        Task { await showPages(shell, built) }
    }

    /// The pages of the build, loaded in their locked view. A build that lacks one of their files,
    /// and rules that do not compile, leave the screen empty.
    private func showPages(_ shell: Shell, _ built: URL) async {
        do throws(StartFault) {
            let files = try BuiltFiles.pages(built)
            guard let made = try? await PageBridge.make(shell: shell, folder: files.folder, policy: files.policy, script: files.script)
            else { throw .pageView }
            pages = made
            made.page.load()
        } catch {
            MainLog.start(error)
        }
    }

    /// A shell over the two context scripts of the build (`ios/build.sh`).
    private static func makeShell(_ scripts: ShellScripts) throws(StartFault) -> Shell {
        guard let support = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
        else { throw .dataFolder }
        let data = support.appendingPathComponent("Pardner", isDirectory: true)
        guard (try? FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)) != nil else { throw .dataFolder }
        let bundle = { (key: String) in Bundle.main.object(forInfoDictionaryKey: key) as? String }
        var info = AppInfo(
            data: data.path, set: Bundle.main.bundleIdentifier?.hasSuffix(".dev") == true ? "dev" : "release",
            version: bundle("CFBundleShortVersionString") ?? "", build: bundle("CFBundleVersion"),
            // The model, "iPhone": the name the owner gave is not read (design M8).
            deviceName: AppInfo.name(UIDevice.current.model), scans: DataScannerViewController.isSupported)
        var seams = ShellSeams()
        seams.system = UIKitSystem()
        let app = Bundle.main.bundleIdentifier ?? ""
        info.push = AppGroup.pushFolder(app: app).map { PushInfo(folder: $0.path, topic: app) }
        return Shell(info: info, scripts: scripts, seams: seams)
    }

    func tapped(envelope: Data) {
        shell?.tapped(envelope: envelope)
    }

    func shows(thread: String) async -> Bool {
        await shell?.shows(thread: thread) ?? false
    }

    func registered(deviceToken: Data) {
        guard let shell else { return }
        Task { await shell.registered(deviceToken: deviceToken) }
    }

    func entered(_ phase: ScenePhase) {
        guard let shell else { return }
        if phase == .active {
            shell.readable()
            pages?.page.appBecameActive()
            Task { await shell.readNotifications() }
        }
        let mine: AppLife.Phase = phase == .active ? .active : phase == .background ? .background : .inactive
        if mine == .background { saveBeforeSuspension(shell) }
        if life.entered(mine) { shell.returned() }
    }

    /// Asks iOS for the time to write what the device's copy lacks, and gives it back once that is done or the time is over.
    private func saveBeforeSuspension(_ shell: Shell) {
        var task = UIBackgroundTaskIdentifier.invalid
        let end: @MainActor @Sendable () -> Void = {
            guard task != .invalid else { return }
            UIApplication.shared.endBackgroundTask(task)
            task = .invalid
        }
        task = UIApplication.shared.beginBackgroundTask(withName: "save", expirationHandler: end)
        shell.left { Task { @MainActor in end() } }
    }
}
