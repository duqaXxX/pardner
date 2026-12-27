import SwiftUI
import UIKit
import VisionKit
import WebKit

@main
struct PardnerApp: App {
    @Environment(\.scenePhase) private var phase
    @State private var model = AppModel()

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
            .onChange(of: phase) { _, phase in model.entered(phase) }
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
        let info = AppInfo(
            data: data.path, set: Bundle.main.bundleIdentifier?.hasSuffix(".dev") == true ? "dev" : "release",
            version: bundle("CFBundleShortVersionString") ?? "", build: bundle("CFBundleVersion"),
            // The model, "iPhone": the name the owner gave is not read (design M8).
            deviceName: AppInfo.name(UIDevice.current.model), scans: DataScannerViewController.isSupported)
        var seams = ShellSeams()
        seams.system = UIKitSystem()
        return Shell(info: info, scripts: scripts, seams: seams)
    }

    func entered(_ phase: ScenePhase) {
        guard let shell else { return }
        if phase == .active {
            shell.readable()
            pages?.page.appBecameActive()
        }
        let mine: AppLife.Phase = phase == .active ? .active : phase == .background ? .background : .inactive
        if life.entered(mine) { shell.returned() }
    }
}
