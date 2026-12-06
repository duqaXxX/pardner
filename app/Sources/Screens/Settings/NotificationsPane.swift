// The Notifications pane (menu bar item design 2.4) and the segmented control every Yes and No of Settings shares. Each row is a Yes and No of `GeneralRow`'s layout, never a toggle (D8).
import AppKit
import SwiftUI

/// A segmented control of a fixed width and equal segments: SwiftUI's picker sizes the control to its labels whatever frame it is given (measured, macOS 27.2: Light and Dark 110 points, Yes and No 92, in a frame of 180),
/// and gives a label's own frame no say, so the AppKit control is drawn here with `fillEqually`.
struct SegmentedPicker<Value: Hashable>: NSViewRepresentable {
    /// The control's width: the same for every Yes and No and for Appearance, which Light and Dark drew at.
    static var width: CGFloat { 110 }

    let label: String
    let options: [(title: String, value: Value)]
    @Binding var selection: Value

    @MainActor final class Coordinator: NSObject {
        var parent: SegmentedPicker
        init(_ parent: SegmentedPicker) { self.parent = parent }

        @objc func changed(_ control: NSSegmentedControl) {
            guard parent.options.indices.contains(control.selectedSegment) else { return }
            parent.selection = parent.options[control.selectedSegment].value
        }
    }

    func makeCoordinator() -> Coordinator { Coordinator(self) }

    func makeNSView(context: Context) -> NSSegmentedControl {
        let control = NSSegmentedControl(labels: options.map(\.title), trackingMode: .selectOne, target: context.coordinator, action: #selector(Coordinator.changed(_:)))
        control.segmentDistribution = .fillEqually
        control.setAccessibilityLabel(label)
        return control
    }

    func updateNSView(_ control: NSSegmentedControl, context: Context) {
        context.coordinator.parent = self
        control.selectedSegment = options.firstIndex { $0.value == selection } ?? -1
        control.isEnabled = context.environment.isEnabled
    }

    func sizeThatFits(_ proposal: ProposedViewSize, nsView control: NSSegmentedControl, context: Context) -> CGSize? {
        CGSize(width: Self.width, height: control.intrinsicContentSize.height)
    }
}

/// The Yes and No of a setting, the one control of the five rows that ask a yes or a no.
struct YesNoPicker: View {
    let label: String
    @Binding var isOn: Bool
    @Environment(\.isEnabled) private var enabled

    var body: some View {
        SegmentedPicker(label: label, options: [("Yes", true), ("No", false)], selection: $isOn).clickable(enabled)
    }
}

/// Notifications: whether they are on, and each kind. The two kinds are off, with the arrow pointer, while `Notifications` is No.
struct NotificationsPane: View {
    let notifier: SessionNotifier?
    @AppStorage(NotificationSetting.all.storageKey) private var all = true
    @AppStorage(NotificationSetting.waiting.storageKey) private var waiting = true
    @AppStorage(NotificationSetting.done.storageKey) private var done = true

    /// The line under `Notifications` when macOS does not let Pardner notify; the permission request closed without a choice leaves them off with no sign of it (design 5, P6).
    static let refusal = "macOS does not allow notifications from Pardner: System Settings, Notifications."

    /// The note under `Notifications`: the system's refusal, else none.
    static func note(for access: NotificationAccess?) -> String? { access == .refused ? refusal : nil }

    var body: some View {
        VStack(spacing: 0) {
            PaneHeader(title: "Notifications", subtitle: "What Pardner tells you while you are in another app.") {}
            GeneralRow(label: "Notifications", detail: Self.note(for: notifier?.access)) { YesNoPicker(label: "Notifications", isOn: $all) }
            GeneralRow(label: "Waiting for you", detail: "A request that needs you, with its command and Allow or Deny.") { YesNoPicker(label: "Waiting for you", isOn: $waiting) }
                .disabled(!all)
            GeneralRow(label: "Work done", detail: "When the work a prompt started has ended.") { YesNoPicker(label: "Work done", isOn: $done) }
                .disabled(!all)
            Spacer()
        }
        // What macOS allows can change in System Settings at any time: it is read when the pane shows and when the app comes back.
        .task { await notifier?.refreshAccess() }
        .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification)) { _ in Task { await notifier?.refreshAccess() } }
    }
}
