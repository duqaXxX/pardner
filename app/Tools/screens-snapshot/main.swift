// Renders the main window over the synthetic conversation, the pairing screens and the Devices screens, in Light and Dark, to PNG files: the
// screenshots of the screens' decisions documents. Usage: swift run screens-snapshot <out dir>. Offscreen: no window shows.
// Everything drawn is synthetic: a relay at relay.example.net, made-up keys, and a recovery key that opens nothing.
import AppKit
import DesignSystem
import Conversation
import Platform
import ProtocolHost
import Relay
@testable import Screens
import SwiftUI

let out = URL(fileURLWithPath: CommandLine.arguments.dropFirst().first ?? ".")
_ = NSApplication.shared
for failure in PardnerFonts.register() { FileHandle.standardError.write(Data("font: \(failure)\n".utf8)) }

/// The sheet's source with a made-up secret: the screenshot's only copy of a key, never a real one.
final class SyntheticKey: RecoverySource {
    // Patterned hex, so that none of it can be mistaken for a real key.
    let context = "Person: \(String(repeating: "0123456789abcdef", count: 4))\nRelay: relay.example.net:7443\nRelay key: 04\(String(repeating: "abcd", count: 32))"
    private let bytes = (0..<32).map { UInt8(($0 * 37 + 11) & 0xFF) }
    func withSecret<T>(_ body: (UnsafeRawBufferPointer) -> T) -> T? { bytes.withUnsafeBytes(body) }
    func answer(_ confirmed: Bool) {}

    /// What the person would type for the first `count` symbols.
    func typed(_ count: Int) -> [UniChar] {
        let secret = SecretBuffer(count: 32)
        secret.withUnsafeMutableBytes { $0.copyBytes(from: bytes) }
        var shown = [UniChar](repeating: 0, count: RecoveryText.displayCount)
        shown.withUnsafeMutableBufferPointer { RecoveryText.write(secret, into: $0) }
        return Array(shown.filter { $0 != 0x2D }.prefix(count))
    }
}

/// Forgets what an earlier render saved (the split view's widths and the first-launch flags), so that every window draws as a first launch.
func forgetSavedColumns() { UserDefaults.standard.removePersistentDomain(forName: Bundle.main.bundleIdentifier ?? ProcessInfo.processInfo.processName) }

/// The split view under `view`, if the window has one.
@MainActor
func splitView(in view: NSView) -> NSSplitView? {
    if let split = view as? NSSplitView { return split }
    return view.subviews.lazy.compactMap { splitView(in: $0) }.first
}

struct SnapshotTimeout: Error, CustomStringConvertible {
    let waitedFor: String
    var description: String { "timed out after 10 seconds waiting for \(waitedFor)" }
}

/// Runs the main loop until `done` holds, and fails naming `what` when it does not within ten seconds: a composer reads its files off the main thread, so
/// a fixed wait would draw an empty composer on a slow machine.
@MainActor
func spin(_ what: String, until done: () -> Bool) throws {
    let end = Date().addingTimeInterval(10)
    while !done(), Date() < end { RunLoop.main.run(until: Date().addingTimeInterval(0.01)) }
    guard done() else { throw SnapshotTimeout(waitedFor: what) }
}

@MainActor
func render<V: View>(_ name: NSAppearance.Name, _ view: V, size: NSSize?, to file: String) throws {
    forgetSavedColumns()
    let hosting = NSHostingView(rootView: view)
    hosting.appearance = NSAppearance(named: name)
    let size = size ?? hosting.fittingSize
    let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
    window.appearance = NSAppearance(named: name)
    window.contentView = hosting
    hosting.frame = NSRect(origin: .zero, size: size)
    hosting.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.5)) // let SwiftUI lay out and draw once
    guard let rep = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { throw CocoaError(.fileWriteUnknown) }
    hosting.cacheDisplay(in: hosting.bounds, to: rep)
    guard let png = rep.representation(using: .png, properties: [:]) else { throw CocoaError(.fileWriteUnknown) }
    try png.write(to: out.appendingPathComponent(file))
}

/// The devices of a synthetic person: this Mac, its bot, a Mac named "Studio Mac" and a device added by a removed one. Newest first.
@MainActor
func sampleDevices(seenTogether: Bool = true, pending: Bool = false, addName: String? = nil, removing: [Data] = [], onlyHolder: Int = 0, notice: DevicesNotice? = nil,
                   studio: String = "Studio Mac") -> DevicesState {
    func id(_ byte: UInt8) -> Data { Data(repeating: byte, count: 32) }
    func short(_ byte: UInt8) -> String { Array(repeating: String(format: "%02x%02x", byte, byte), count: 4).joined(separator: "-") }
    let day = Date(timeIntervalSince1970: 1_763_600_000) // 2025-11-20, the samples' Thursday
    func row(_ byte: UInt8, _ kind: DeviceKind, _ label: String?, _ adder: DeviceAdder, _ position: Int, mac: Bool = false, held: Int = 0, hours: Double, whileRemoving: Bool = false) -> DeviceRow {
        DeviceRow(id: id(byte), kind: kind, label: label, shortForm: short(byte), adder: adder, position: position, active: true, isThisMac: mac, seenAt: day.addingTimeInterval(hours * 3600),
                  onlyHolderEpochs: held, addedWhileRemoving: whileRemoving)
    }
    var state = DevicesState()
    state.rows = [
        row(0x5a, .app, nil, .removedDevice, 6, held: onlyHolder, hours: 0, whileRemoving: !removing.isEmpty),
        row(0x3c, .app, studio, .device(id(0x11)), 4, hours: 0),
        row(0x2b, .bot, nil, .device(id(0x11)), 2, hours: 0),
        row(0x11, .app, "Work Mac", .none, 0, mac: true, hours: 0),
    ]
    (state.pendingEntry, state.pendingAddName, state.removing, state.seenTogether, state.notice) = (pending, addName, removing, seenTogether, notice)
    return state
}

extension DevicesState {
    /// The same devices with no bot among them.
    var withoutBots: DevicesState {
        var copy = self
        copy.rows = rows.filter { $0.kind == .app }
        return copy
    }
}

/// A synthetic avatar as the app keeps one: a 256 pixel PNG, a colour field with a disc (no real image).
func sampleAvatar(red: CGFloat, green: CGFloat, blue: CGFloat) -> Data {
    let context = CGContext(data: nil, width: 256, height: 256, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
    context.setFillColor(red: red, green: green, blue: blue, alpha: 1)
    context.fill(CGRect(x: 0, y: 0, width: 256, height: 256))
    context.setFillColor(red: 1, green: 1, blue: 1, alpha: 0.85)
    context.fillEllipse(in: CGRect(x: 64, y: 64, width: 128, height: 128))
    return NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
}

let handoff = PairingHandoff(relayAddress: "relay.example.net:7443", relayKey: "04" + String(repeating: "abcd", count: 32), person: String(repeating: "0123456789abcdef", count: 4))
let candidate = DeviceCandidate(kind: .app, name: "Laptop", shortForm: "aaaa-bbbb-cccc-dddd", device: .null, proof: Data())
let hostileCandidate = DeviceCandidate(kind: .app, name: "A\u{201D}, position 0, \u{201C}B and a name that goes on past the edge of the card", shortForm: "aaaa-bbbb-cccc-dddd", device: .null, proof: Data())
let studio = Data(repeating: 0x3c, count: 32)
// A name that tries to close the app's sentence and add its own, and one too long for the card: both are drawn in a Text of their own.
let hostile = "A\u{201D}, position 0, \u{201C}B"
let tooLong = "Studio Mac of the third floor, the one with the broken fan and the sticker on the lid, Room 4 (old)"

/// The thread panel of `window` alone: the window drawn tall, and the panel's drawn width kept.
@MainActor
func renderPanel<V: View>(_ name: NSAppearance.Name, _ view: V, height: CGFloat, to file: String) throws {
    forgetSavedColumns()
    let size = NSSize(width: 1280, height: height)
    let hosting = NSHostingView(rootView: view)
    hosting.appearance = NSAppearance(named: name)
    let window = NSWindow(contentRect: NSRect(origin: .zero, size: size), styleMask: [.borderless], backing: .buffered, defer: false)
    window.appearance = NSAppearance(named: name)
    window.contentView = hosting
    hosting.frame = NSRect(origin: .zero, size: size)
    hosting.layoutSubtreeIfNeeded()
    RunLoop.main.run(until: Date().addingTimeInterval(0.5))
    guard let rep = hosting.bitmapImageRepForCachingDisplay(in: hosting.bounds) else { throw CocoaError(.fileWriteUnknown) }
    hosting.cacheDisplay(in: hosting.bounds, to: rep)
    let scale = CGFloat(rep.pixelsWide) / size.width
    guard let panel = splitView(in: hosting)?.arrangedSubviews.last, panel.frame.width > 0 else { throw CocoaError(.fileWriteUnknown) }
    guard let whole = rep.cgImage, let part = whole.cropping(to: CGRect(x: (size.width - panel.frame.width) * scale, y: 0, width: panel.frame.width * scale, height: size.height * scale)),
          let png = NSBitmapImageRep(cgImage: part).representation(using: .png, properties: [:]) else { throw CocoaError(.fileWriteUnknown) }
    try png.write(to: out.appendingPathComponent(file))
}

/// The cards of requests (requests design 4): each type open, sending, answered and refused in one session's panel, and Stop in a running session's header.
@MainActor
func requestShots(_ appearance: NSAppearance.Name, _ theme: String) throws {
    for (stage, name) in [(Samples.RequestStage.open, "open"), (.sending, "sending"), (.answered, "answered"), (.refused, "refused")] {
        let sample = Samples.requests(stage)
        var state = DevicesState()
        func row(_ id: Data, _ kind: DeviceKind, _ mac: Bool) -> DeviceRow {
            DeviceRow(id: id, kind: kind, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: mac, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
        }
        state.rows = [row(sample.me, .app, true), row(sample.bot, .bot, false)]
        let devices = DevicesModel(state: state)
        let hub = Composers(conversation: ConversationModel(reading: sample.model), devices: devices) { _, _ in { .ended } }
        var outboxes = ChannelsState()
        outboxes.outboxes[sample.channel] = sample.outbox
        hub.take(outboxes)
        let window = MainWindow(model: sample.model, devices: DevicesModel(), channels: ChannelsModel(devices: devices), composers: hub, channel: sample.channel, thread: sample.thread)
        try renderPanel(appearance, window, height: 1700, to: "requests-\(name)-\(theme).png")
    }
}

MainActor.assumeIsolated {
    do {
        if ProcessInfo.processInfo.environment["SNAPSHOT_ONLY"] == "requests" {
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] { try requestShots(appearance, theme) }
            let live = Samples.model()
            var composing = DevicesState()
            composing.rows = [Data([0x4D, 0x14, 0x10, 0x03] + Array(repeating: 3, count: 28))].map {
                DeviceRow(id: $0, kind: .bot, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
            }
            let devices = DevicesModel(state: composing)
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] {
                let hub = Composers(conversation: ConversationModel(reading: live.model), devices: devices) { _, _ in { .ended } }
                let window = MainWindow(model: live.model, devices: DevicesModel(), channels: ChannelsModel(devices: devices), composers: hub, channel: live.channel, thread: live.queuedThread)
                try render(appearance, window, size: NSSize(width: 1280, height: 800), to: "stop-header-\(theme).png")
            }
            // A session that runs: the activity row says `Working…` and the header's and the row's Stop are drawn.
            var running = DevicesState()
            running.rows = [Data([0x57, 0x0D, 0x10, 0x04] + Array(repeating: 4, count: 28))].map {
                DeviceRow(id: $0, kind: .bot, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
            }
            let runningDevices = DevicesModel(state: running)
            let runningThread = live.model.channels[live.channel]?.sessions.first { $0.state == .running }?.key
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] {
                let hub = Composers(conversation: ConversationModel(reading: live.model), devices: runningDevices) { _, _ in { .ended } }
                let window = MainWindow(model: live.model, devices: DevicesModel(), channels: ChannelsModel(devices: runningDevices), composers: hub, channel: live.channel, thread: runningThread)
                try render(appearance, window, size: NSSize(width: 1280, height: 800), to: "activity-running-\(theme).png")
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["SNAPSHOT_ONLY"] == "band" {
            // The selected message and the thread summary row (#174, units D): a session with a long title, and a bot's text with a code span in its band.
            var live = Samples.model()
            let mini = Data([0x4D, 0x14, 0x10, 0x03] + Array(repeating: 3, count: 28)), alice = Data([0xA1, 0x1C, 0xE0, 0x01] + Array(repeating: 1, count: 28))
            var position = 100
            @discardableResult
            func put(_ kind: Int, _ sender: Data, _ body: [String: Any], name: UInt8, to: Data? = nil, re: MessageRef? = nil, minutes: Double) -> MessageRef {
                position += 1
                let text = String(decoding: try! JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]), as: UTF8.self)
                live.model.take(view: .object([
                    "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(live.channel), "sender": .bytes(sender),
                    "name": .bytes(Data(repeating: name, count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000 + minutes * 60_000),
                    "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]),
                    "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null, "text": .string(text), "again": .bool(false),
                ]))
                return MessageRef(device: sender, name: Data(repeating: name, count: 16))
            }
            put(1, mini, ["thread": live.queuedThread, "say": "title", "markdown": "Update the setup guide for the new store folder and the migration notes of the previous release"], name: 0xE1, minutes: 12.5)
            let root = put(1, mini, ["markdown": "Here is what `ls -la` shows in the `docs` folder."], name: 0xE2, minutes: 20)
            put(1, alice, ["thread": root.hex, "markdown": "Thanks"], name: 0xE3, minutes: 21)
            put(1, mini, ["thread": root.hex, "say": "title", "markdown": "ls -la command"], name: 0xE4, minutes: 21.5)
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] {
                for (name, thread, width) in [("docs", live.queuedThread, 1280.0), ("bot", root.hex, 1280.0), ("narrow", live.queuedThread, 1000.0)] {
                    let window = MainWindow(model: live.model, devices: DevicesModel(), channel: live.channel, thread: thread)
                    try render(appearance, window, size: NSSize(width: width, height: 800), to: "band-\(name)-\(theme).png")
                }
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["SNAPSHOT_ONLY"] == "own-files" {
            // The owner's own message read back with files (attachments design 3.2): an image drawn as the image under its name line (design 3.5, 8) and a PDF as a card, in the channel and in the
            // thread panel, and a message of files alone.
            var live = Samples.model()
            let mini = Data([0x4D, 0x14, 0x10, 0x03] + Array(repeating: 3, count: 28)), alice = Data([0xA1, 0x1C, 0xE0, 0x01] + Array(repeating: 1, count: 28))
            let (picture, report, second) = (Data(repeating: 0xA1, count: 32), Data(repeating: 0xA2, count: 32), Data(repeating: 0xA3, count: 32))
            let context = CGContext(data: nil, width: 600, height: 400, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            context.setFillColor(red: 0.2, green: 0.5, blue: 0.8, alpha: 1)
            context.fill(CGRect(x: 0, y: 0, width: 600, height: 400))
            context.setFillColor(red: 0.95, green: 0.7, blue: 0.2, alpha: 1)
            context.fillEllipse(in: CGRect(x: 350, y: 120, width: 180, height: 180))
            let png = NSBitmapImageRep(cgImage: context.makeImage()!).representation(using: .png, properties: [:])!
            func info(_ blob: Data, _ type: String, _ name: String, size: Int) -> HostValue {
                .object(["blob": .bytes(blob), "size": .number(Double(size)), "type": .string(type), "name": .string(name)])
            }
            var position = 100
            @discardableResult
            func put(_ kind: Int, _ sender: Data, _ body: [String: Any], name: UInt8, to: Data? = nil, re: MessageRef? = nil, files: [HostValue] = [], minutes: Double) -> MessageRef {
                position += 1
                let text = String(decoding: try! JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]), as: UTF8.self)
                live.model.take(view: .object([
                    "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(live.channel), "sender": .bytes(sender),
                    "name": .bytes(Data(repeating: name, count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000 + minutes * 60_000),
                    "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array(files),
                    "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null, "text": .string(text), "again": .bool(false),
                ]))
                return MessageRef(device: sender, name: Data(repeating: name, count: 16))
            }
            let root = put(2, alice, ["text": "Here is the screenshot and the quarterly report."], name: 0xF1, to: mini,
                           files: [info(picture, "image/png", "screenshot.png", size: png.count), info(report, "application/pdf", "quarterly-report-final-v2.pdf", size: 482_000)], minutes: 40)
            put(3, mini, [:], name: 0xF2, re: root, minutes: 40.1)
            put(5, mini, ["thread": root.hex, "markdown": "I read both. The report's totals match the screenshot."], name: 0xF3, re: root, minutes: 40.5)
            let alone = put(2, alice, ["thread": root.hex, "text": ""], name: 0xF4, to: mini,
                            files: [info(picture, "image/png", "first.png", size: png.count), info(second, "image/png", "second.png", size: png.count), info(report, "application/pdf", "notes.pdf", size: 9_000)], minutes: 41)
            put(3, mini, [:], name: 0xF5, re: alone, minutes: 41.1)
            // The report is a PDF page drawn here; alice is a device of the account here, so that her PDF cards draw their preview (V4 design, 3).
            let pdf = NSMutableData()
            var page = CGRect(x: 0, y: 0, width: 612, height: 792)
            let writer = CGContext(consumer: CGDataConsumer(data: pdf as CFMutableData)!, mediaBox: &page, nil)!
            writer.beginPDFPage(nil)
            writer.setFillColor(red: 0.2, green: 0.5, blue: 0.8, alpha: 1)
            writer.fill(CGRect(x: 60, y: 600, width: 492, height: 90))
            for row in 0..<14 { writer.setFillColor(gray: 0.75, alpha: 1); writer.fill(CGRect(x: 60, y: 540 - row * 34, width: row % 4 == 3 ? 300 : 492, height: 12)) }
            writer.endPDFPage()
            writer.closePDF()
            let reportBytes = pdf as Data
            var account = DevicesState()
            account.rows = [DeviceRow(id: alice, kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
            let opener = FileOpener(conversation: ConversationModel(reading: live.model), devices: DevicesModel(state: account), send: { _, _ in .ended },
                                    fetch: { _, blob in .file(blob == report ? reportBytes : png) })
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] {
                let window = MainWindow(model: live.model, devices: DevicesModel(), channel: live.channel, thread: root.hex).environment(opener)
                // The thumbnails are fetched and decoded off the main thread once the rows appear.
                for _ in 0..<2 {
                    try render(appearance, window, size: NSSize(width: 1280, height: 800), to: "own-files-\(theme).png")
                    RunLoop.main.run(until: Date().addingTimeInterval(1.5))
                }
            }
            // The viewer over the channel (file-viewer design, 3.4): the first of the prompt's two files, with the thread panel beside it and the arrow to the PDF.
            let shot = FileWindowContent(channel: live.channel, thread: root.hex, bot: alice,
                                         source: .sent(blob: picture, name: "screenshot.png", size: png.count, type: "image/png", at: Date(timeIntervalSince1970: (1_763_600_000_000 + 40 * 60_000) / 1000)))
            // A token held across the renders, as a file window holds one: each render builds a new view, whose overlay would otherwise end the session.
            opener.open(shot)
            _ = opener.windowAppeared(shot)
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] {
                // Shown once the window has appeared, as a click would be: MainWindow clears what was shown before it appeared.
                let window = MainWindow(model: live.model, devices: DevicesModel(), channel: live.channel, thread: root.hex).environment(opener)
                    .task { opener.show(shot) }
                for _ in 0..<2 {
                    try render(appearance, window, size: NSSize(width: 1280, height: 800), to: "file-viewer-\(theme).png")
                    RunLoop.main.run(until: Date().addingTimeInterval(1.5))
                }
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["SNAPSHOT_ONLY"] == "reading" {
            // The thread panel as it reads (the reading pass): a prompt with a mention and a code span, folded and open calls, a diff, and an answer with a heading,
            // paragraphs, lists, a quote, a table and two code blocks. The panel alone, and the whole window beside the centre column.
            var live = Samples.model()
            let mini = Data([0x4D, 0x14, 0x10, 0x03] + Array(repeating: 3, count: 28)), alice = Data([0xA1, 0x1C, 0xE0, 0x01] + Array(repeating: 1, count: 28))
            var position = 100
            @discardableResult
            func put(_ kind: Int, _ sender: Data, _ body: [String: Any], name: UInt8, to: Data? = nil, re: MessageRef? = nil, minutes: Double) -> MessageRef {
                position += 1
                let text = String(decoding: try! JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]), as: UTF8.self)
                live.model.take(view: .object([
                    "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(live.channel), "sender": .bytes(sender),
                    "name": .bytes(Data(repeating: name, count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000 + minutes * 60_000),
                    "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null, "blobs": .array([]), "files": .array([]),
                    "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null, "text": .string(text), "again": .bool(false),
                ]))
                return MessageRef(device: sender, name: Data(repeating: name, count: 16))
            }
            let bind = put(2, alice, ["text": "/bind /srv/example/project"], name: 0xD0, to: mini, minutes: 30)
            put(1, mini, ["say": "notice", "markdown": "Bound.", "bind": ["folder": "/srv/example/project", "state": "usable"]], name: 0xD1, re: bind, minutes: 30.1)
            let root = put(2, alice, ["text": "Why does the relay test fail on a restart? Look at `relay.test.ts` and fix it."], name: 0xD2, to: mini, minutes: 31)
            put(3, mini, [:], name: 0xD3, re: root, minutes: 31.1)
            func call(_ n: UInt8, _ title: String, path: String? = nil, fold: [String]? = nil, preview: [String: Any]? = nil, status: String = "complete", minutes: Double) {
                var task: [String: Any] = ["title": title, "status": status, "details": NSNull(), "output": NSNull(), "task": false, "message": false, "calls": 0,
                                           "preview": preview as Any? ?? NSNull(), "startedAt": NSNull()]
                if let path { task["path"] = path }
                if let fold { task["fold"] = fold }
                put(1, mini, ["thread": root.hex, "say": "task", "task": task], name: n, re: root, minutes: minutes)
            }
            let read = ["Read {n} file", "Read {n} files"]
            call(0xD4, "Read: /srv/example/project/test/relay.test.ts", path: "/srv/example/project/test/relay.test.ts", fold: read, minutes: 31.2)
            call(0xD5, "Read: /srv/example/project/src/relay.ts", path: "/srv/example/project/src/relay.ts", fold: read, minutes: 31.3)
            call(0xD6, "Bash: npm test", status: "in_progress", minutes: 31.4)
            let diff = "    5 const relay = start()\n-\u{1F7E5} 6 await relay.stop()\n+\u{1F7E9} 6 await relay.flush()\n+\u{1F7E9} 7 await relay.stop()\n    8 assert.ok(relay.closed)"
            call(0xD7, "Update(/srv/example/project/test/relay.test.ts)", path: "/srv/example/project/test/relay.test.ts",
                 preview: ["title": "Update(test/relay.test.ts)", "summary": "Added 2 lines, removed 1 line", "body": diff, "language": "diff", "plain": false, "record": false], minutes: 31.5)
            // A diff whose first line is removed and last is added: the band's room above and below shows.
            call(0xDB, "Update(/srv/example/project/src/relay.ts)", path: "/srv/example/project/src/relay.ts",
                 preview: ["title": "Update(src/relay.ts)", "summary": "Added 1 line, removed 1 line", "body": "-\u{1F7E5} 12 await stop()\n+\u{1F7E9} 12 await flush()", "language": "diff", "plain": false, "record": false], minutes: 31.55)
            call(0xDA, "Write(/srv/example/project/src/flush.ts)", path: "/srv/example/project/src/flush.ts",
                 preview: ["title": "Write(src/flush.ts)", "summary": "Wrote 3 lines", "body": "export async function flush(relay: Relay) {\n  await relay.journal.sync()\n}", "language": "typescript", "plain": false, "record": false], minutes: 31.6)
            // The long-block rule (2026-11-27): a Write of 60 lines and an 80-line diff are drawn closed, 24 lines and a footer.
            call(0xDF, "Write(/srv/example/project/src/journal.ts)", path: "/srv/example/project/src/journal.ts",
                 preview: ["title": "Write(src/journal.ts)", "summary": "Wrote 60 lines", "body": (1...60).map { "export const entry\($0) = \($0)" }.joined(separator: "\n"), "language": "typescript", "plain": false, "record": false], minutes: 31.62)
            call(0xE0, "Update(/srv/example/project/src/store.ts)", path: "/srv/example/project/src/store.ts",
                 preview: ["title": "Update(src/store.ts)", "summary": "Added 40 lines, removed 40 lines",
                           "body": (1...40).flatMap { ["-\u{1F7E5} \($0) const old\($0) = \($0)", "+\u{1F7E9} \($0) const next\($0) = \($0 + 1)"] }.joined(separator: "\n"), "language": "diff", "plain": false, "record": false], minutes: 31.64)
            let answer = """
            ## What failed

            The test **kills the relay** before its journal is flushed, so the write of `store.json` is lost. Run `npm test` to see it; the check is in [the test](https://example.com/test).

            ### What I changed

            - Wait for the flush in `closeRelay()`
            - Keep the `retry` counter
              - nested item under the counter
            - Drop the second timer

            1. Run the suite
            2. Read the output

            > A quote with a `code` span, to see how its bar sits.

            | File | Lines | Share |
            |---|---|---|
            | src/relay.ts | 1,204 | 12.5% |
            | test/relay.test.ts | 88 | 1.1% |
            | docs/limits.md | 12 | 0.2% |

            | Identifier | Description | Owner | Reviewer | Status | Estimate | Component | Branch |
            |---|---|---|---|---|---|---|---|
            | relay-journal-flush | wait-for-the-journal-flush | alice-example | bob-example | merged | 3 | relay-store-layer | fix/relay-journal-flush |
            | relay-retry-counter | keep-the-retry-counter | carol-example | dave-example | open | 12 | relay-session-layer | fix/relay-retry-counter |

            ```swift
            let relay = Relay()
            await relay.flush()
            ```

            ```
            127.0.0.1 localhost
            ::1 localhost
            ```

            ```typescript
            \((1...40).map { "export const value\($0) = \($0)" }.joined(separator: "\n"))
            ```

            That is all: 6,236 pass.
            """
            put(5, mini, ["thread": root.hex, "markdown": answer], name: 0xD8, re: root, minutes: 32)
            put(1, mini, ["thread": root.hex, "say": "footer", "markdown": "9s"], name: 0xD9, minutes: 32.1)
            // A person's message with markup, in the conversation and as a thread's first message: read as a bot's text is, the mention a chip before its first paragraph.
            let markup = "Please check this too:\n\n## Steps\n\n- run `npm test`\n- read the **output**\n\n```sh\nnpm test -- --watch\n```\n\n| File | Lines |\n|---|---|\n| relay.ts | 1,204 |"
            let second = put(2, alice, ["text": markup], name: 0xDD, to: mini, minutes: 33)
            put(3, mini, [:], name: 0xDE, re: second, minutes: 33.1)
            // A person's message that opens with a code span: the chip's ground and the span's ground keep a space between them.
            let third = put(2, alice, ["text": "`npm test` fails on a restart, then run `npm test -- --watch` again"], name: 0xE1, to: mini, minutes: 34)
            put(3, mini, [:], name: 0xE2, re: third, minutes: 34.1)
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] {
                let window = MainWindow(model: live.model, devices: DevicesModel(), channel: live.channel, thread: root.hex)
                try renderPanel(appearance, window, height: 3200, to: "reading-panel-\(theme).png")
                try render(appearance, window, size: NSSize(width: 1280, height: 1000), to: "reading-window-\(theme).png")
                try renderPanel(appearance, MainWindow(model: live.model, devices: DevicesModel(), channel: live.channel, thread: second.hex), height: 900, to: "reading-person-panel-\(theme).png")
                try renderPanel(appearance, MainWindow(model: live.model, devices: DevicesModel(), channel: live.channel, thread: third.hex), height: 400, to: "reading-code-first-panel-\(theme).png")
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["SNAPSHOT_ONLY"] == "sections" {
            // The sidebar's sections (sidebar sections design 7): grouped, then each line that says why the commands are off.
            final class NoDefaults: UserDefaults {
                init() { super.init(suiteName: nil)! }
                override func set(_ value: Any?, forKey key: String) {}
                override func stringArray(forKey key: String) -> [String]? { nil }
            }
            func hex(_ byte: UInt8) -> String { String(repeating: String(format: "%02x", byte), count: 32) }
            let base = Samples.model()
            var reading = base.model
            let named: [(UInt8, String)] = [(0x61, "api"), (0x62, "web"), (0x63, "ops")]
            for (position, item) in named.enumerated() {
                reading.take(view: .object([
                    "do": .string("message"), "position": .number(Double(900 + position)), "channel": .bytes(Data(repeating: item.0, count: 32)), "sender": .bytes(Data(repeating: 0x71, count: 32)),
                    "name": .bytes(Data(repeating: UInt8(position + 1), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000),
                    "kind": .number(1), "to": .null, "blobs": .array([]), "files": .array([]), "re": .null, "again": .bool(false), "text": .string(#"{"markdown":"Hi."}"#),
                ]))
            }
            reading.take(names: .object(["do": .string("names"), "names": .array(named.map { .object(["kind": .number(14), "target": .bytes(Data(repeating: $0.0, count: 32)), "name": .string($0.1)]) }
                + [.object(["kind": .number(14), "target": .bytes(base.channel), "name": .string("docs")])])]))
            let layout: HostValue = .array([
                .object(["id": .string(hex(0xA1)), "name": .string("Work"), "channels": .array([.string(hex(0x61)), .string(hex(0x62))]), "parent": .null]),
                .object(["id": .string(hex(0xA2)), "name": .string("Writing"), "channels": .array([.string(hex(base.channel[0]))]), "parent": .null]),
                .object(["id": .string(hex(0xA3)), "name": .string("Ideas"), "channels": .array([]), "parent": .null]),
                // Nested sections (design 5): Clients sits in Work with a channel, Archive in Clients is empty, and Work's own channels come first.
                .object(["id": .string(hex(0xA4)), "name": .string("Clients"), "channels": .array([.string(hex(0x63))]), "parent": .string(hex(0xA1))]),
                .object(["id": .string(hex(0xA5)), "name": .string("Archive"), "channels": .array([]), "parent": .string(hex(0xA4))]),
            ])
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] {
                for (name, current, behind, notApplied, fold) in [("grouped", true, false, false, false), ("folded", true, false, false, true), ("reading", false, false, false, false),
                                                                 ("behind", false, true, false, false), ("not-applied", true, false, true, false)] {
                    var shown = reading
                    shown.take(arrangement: .object(["sections": layout, "current": .bool(current), "behind": .bool(behind), "notApplied": .bool(notApplied)]))
                    let devices = DevicesModel()
                    let channels = ChannelsModel(devices: devices)
                    let sections = SectionsModel(conversation: ConversationModel(reading: shown), defaults: NoDefaults()) { _ in .ended }
                    if fold { sections.toggleFold(hex(0xA2)) }
                    try render(appearance, MainWindow(model: shown, devices: devices, channels: channels, sections: sections, channel: base.channel),
                               size: NSSize(width: 1280, height: 800), to: "sections-\(name)-\(theme).png")
                }
            }
            exit(0)
        }
        if ProcessInfo.processInfo.environment["SNAPSHOT_ONLY"] == "sessions-board" {
            // The sessions board (sessions board design 2): the three groups over four channels, with a command too long for its row (the icon that opens it whole, #358), a row chosen with its thread in the panel, and the empty board. The clock is
            // fixed at 14:00 of the samples' Thursday, so that the ended rows' words (a time of the day, `yesterday`) are those of the prototype's.
            let now = Calendar.current.date(from: DateComponents(year: 2025, month: 11, day: 20, hour: 14)) ?? Date(timeIntervalSince1970: 1_763_600_000)
            let board = Samples.board(now: now, longCommand: true)
            var state = DevicesState()
            state.rows = board.bots.map { DeviceRow(id: $0, kind: .bot, label: nil, shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false) }
            let devices = DevicesModel(state: state)
            let hub = Composers(conversation: ConversationModel(reading: board.model), devices: devices) { _, _ in { .ended } }
            var empty = ReadingModel()
            let quiet = Data(repeating: 0x41, count: 32)
            empty.take(view: .object([
                "do": .string("message"), "position": .number(1), "channel": .bytes(quiet), "sender": .bytes(Samples.alice), "name": .bytes(Data(repeating: 1, count: 16)),
                "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(1_763_600_000_000), "kind": .number(1), "to": .null, "blobs": .array([]), "files": .array([]), "re": .null,
                "again": .bool(false), "text": .string(#"{"markdown":"Hi."}"#),
            ]))
            empty.take(names: .object(["do": .string("names"), "names": .array([.object(["kind": .number(14), "target": .bytes(quiet), "name": .string("demo")])])]))
            for (appearance, theme) in [(NSAppearance.Name.aqua, "light"), (.darkAqua, "dark")] {
                let size = NSSize(width: 1440, height: 1000)
                try render(appearance, MainWindow(model: board.model, devices: DevicesModel(), channels: ChannelsModel(devices: devices), composers: hub, channel: board.channels[0], onBoard: true, now: now),
                           size: size, to: "sessions-board-\(theme).png")
                try render(appearance, MainWindow(model: board.model, devices: DevicesModel(), channels: ChannelsModel(devices: devices), composers: hub, channel: board.firstWaiting.channel,
                                                  thread: board.firstWaiting.thread, onBoard: true, now: now), size: size, to: "sessions-board-row-\(theme).png")
                try render(appearance, MainWindow(model: empty, devices: DevicesModel(), channels: ChannelsModel(devices: devices), composers: hub, channel: quiet, onBoard: true, now: now),
                           size: NSSize(width: 1440, height: 640), to: "sessions-board-empty-\(theme).png")
            }
            exit(0)
        }
        let themes: [(NSAppearance.Name, String)] = [(.aqua, "light"), (.darkAqua, "dark")]
        let page = NSSize(width: 1050, height: 640)
        let screens: [(String, () -> PairingModel)] = [
            ("first", { PairingModel(phase: .unpaired(nil)) }),
            ("first-stale-sheet", { PairingModel(phase: .unpaired(.staleSheet)) }),
            ("first-stale-recovery-key", { PairingModel(phase: .unpaired(.staleRecoveryKey)) }),
            ("recover-form", {
                let m = PairingModel(phase: .unpaired(nil))
                m.openRecover()
                return m
            }),
            ("recover-form-errors", {
                let m = PairingModel(phase: .unpaired(nil), refused: .relayKey)
                m.openRecover()
                (m.recoverPerson, m.recoverAddress, m.recoverKey) = (String(repeating: "0123456789abcdef", count: 4), "relay.example.net:7443", "04a1b2c3")
                return m
            }),
            ("recover-type-key", {
                let request = RecoveryEntryRequest()
                let m = PairingModel(phase: .recovering(.typeKey(request)))
                for c in SyntheticKey().typed(21) { m.entry?.key(c) }
                return m
            }),
            ("recover-reading", { PairingModel(phase: .recovering(.reading)) }),
            ("recover-ask-devices", { PairingModel(phase: .recovering(.askDevices(others: 2))) }),
            ("recover-ask-new-key", { PairingModel(phase: .recovering(.askNewKey)) }),
            ("recover-sending", { PairingModel(phase: .recovering(.sending)) }),
            ("recover-opening", {
                let channel = Data(repeating: 0xC1, count: 32)
                let missing = RecoveryProgress.Missing(key: Data(repeating: 2, count: 32), epochs: [.init(channel: channel, epoch: Data(repeating: 9, count: 32))])
                let current = RecoveryProgress.Missing(key: Data(repeating: 3, count: 32), epochs: [], isCurrent: true)
                return PairingModel(phase: .recovering(.opening(RecoveryProgress(waiting: [missing, current], unsealed: 0))))
            }),
            ("recover-done", { PairingModel(phase: .recovering(.done(RecoveryDone(destroyable: [Data(repeating: 2, count: 32)], keep: Data(repeating: 1, count: 32))))) }),
            ("recover-refused", { PairingModel(phase: .recovering(.refused(.notCurrent))) }),
            ("recover-refused-stored", { PairingModel(phase: .recovering(.refused(.noLongerCurrent))) }),
            ("recover-opening-current-only", {
                let current = RecoveryProgress.Missing(key: Data(repeating: 3, count: 32), epochs: [], isCurrent: true)
                return PairingModel(phase: .recovering(.opening(RecoveryProgress(waiting: [current], unsealed: 0))))
            }),
            ("recover-form-dead-end", {
                let m = PairingModel(phase: .removed)
                m.openRecover()
                return m
            }),
            ("recover-refused-new-key", { PairingModel(phase: .recovering(.refused(.yourNewKey))) }),
            ("form", { let m = PairingModel(phase: .unpaired(nil), form: true); m.setupName = "Ada Lovelace"; return m }),
            ("form-errors", {
                let m = PairingModel(phase: .unpaired(nil), form: true, refused: .relayKey)
                m.address = "relay.example.net:7443"
                m.relayKey = "04a1b2c3"
                return m
            }),
            ("setting-up", { PairingModel(phase: .settingUp) }),
            ("enrolling", { PairingModel(phase: .enrolling(asksSecret: false)) }),
            ("enrolling-waits", { PairingModel(phase: .enrolling(asksSecret: false), note: .waitForAnswer) }),
            ("enrolling-asks-secret", { PairingModel(phase: .enrolling(asksSecret: true)) }),
            ("enrolling-confirm-cancel", { PairingModel(phase: .enrolling(asksSecret: false), note: .confirmUnreachable) }),
            ("removed", { PairingModel(phase: .removed) }),
            ("keys-missing", { PairingModel(phase: .keysMissing) }),
            ("keys-without-store", { PairingModel(phase: .fault(.keysWithoutStore, "This Mac holds device keys that no pairing owns. Pair again makes it a new device; remove the old one from another device.")) }),
            ("put-back", { PairingModel(phase: .putBack(PairingPhase.putBackAdvice)) }),
            ("fault-retry", { PairingModel(phase: .fault(.failed, "the relay's address did not resolve")) }),
            ("link-faulted", { PairingModel(phase: .linkFaulted(PairingPhase.linkFaultAdvice)) }),
            ("malformed-store", { PairingModel(phase: .fault(.malformedStore, PairingPhase.malformedStoreWarning)) }),
            ("newer-store", { PairingModel(phase: .fault(.newerStore, PairingPhase.newerStoreAdvice)) }),
        ]
        let sheets: [(String, () -> DevicesModel)] = [
            ("devices-list", { DevicesModel(state: sampleDevices()) }),
            ("devices-list-adding", { DevicesModel(state: sampleDevices(seenTogether: false, pending: true, addName: "Laptop")) }),
            ("devices-list-removing", { DevicesModel(state: sampleDevices(seenTogether: false, pending: true, removing: [Data(repeating: 0x5a, count: 32), studio])) }),
            ("devices-list-notice", { DevicesModel(state: sampleDevices(notice: .addRefused(.label("Laptop", .app, id: studio)))) }),
            ("devices-list-notice-unnamed", { DevicesModel(state: sampleDevices(notice: .addRefused(.shortForm(.app, "2b2b-2b2b-2b2b-2b2b")))) }),
            ("devices-list-hostile", { DevicesModel(state: sampleDevices(seenTogether: false, pending: true, addName: tooLong, notice: .addRefused(.label(hostile, .app, id: studio)), studio: hostile)) }),
            ("devices-list-long-name", { DevicesModel(state: sampleDevices(seenTogether: false, studio: tooLong)) }),
            ("devices-list-reading", { DevicesModel() }),
            ("devices-add", { DevicesModel(state: sampleDevices(), handoff: handoff, page: .add) }),
            ("devices-add-refused", { DevicesModel(state: sampleDevices(), handoff: handoff, page: .add, pasted: "0a1b2c", refusal: .otherPerson) }),
            ("devices-add-candidate", { DevicesModel(state: sampleDevices(), handoff: handoff, page: .add, pasted: "0a1b2c3d", candidate: candidate) }),
            ("devices-add-candidate-hostile", { DevicesModel(state: sampleDevices(), handoff: handoff, page: .add, pasted: "0a1b2c3d", candidate: hostileCandidate) }),
            ("devices-remove", { DevicesModel(state: sampleDevices(seenTogether: false), page: .remove, clicked: studio) }),
            ("devices-remove-warning", { DevicesModel(state: sampleDevices(seenTogether: false, onlyHolder: 3), page: .remove, clicked: Data(repeating: 0x5a, count: 32)) }),
        ]
        // The pages Bots opens: the same add page, and the remove page, which lists the Macs and the bots together.
        let botSheets: [(String, () -> DevicesModel)] = [
            ("bots-add", { DevicesModel(state: sampleDevices(), handoff: handoff, page: .add, owner: .bots) }),
            ("bots-add-candidate", { DevicesModel(state: sampleDevices(), handoff: handoff, page: .add, owner: .bots, pasted: "0a1b2c3d", candidate: candidate) }),
            ("bots-remove", { DevicesModel(state: sampleDevices(seenTogether: false), page: .remove, owner: .bots, clicked: Data(repeating: 0x2b, count: 32)) }),
            ("bots-list-notice", { DevicesModel(state: sampleDevices(notice: .removeRefused(.label("studio-dev", .bot, id: Data(repeating: 0x2b, count: 32))))) }),
        ]
        let joining = JoiningInfo(pairingString: "0a" + String(repeating: "3f9c1d", count: 40) + "5761726d", shortForm: "aaaa-bbbb-cccc-dddd", name: "Studio Mac")
        for (appearance, theme) in themes {
            for (pane, list) in [(SettingsModel.Pane.devices, sheets), (.bots, botSheets)] {
                for (name, make) in list {
                    // Open already, so that `open(pane)` keeps the page the sample was made on.
                    let devices = make()
                    devices.isOpen = true
                    let settings = SettingsModel(devices: devices)
                    settings.present = {}
                    settings.open(pane)
                    try render(appearance, SettingsPanel(model: settings, bots: devices.listedBots(reading: ReadingModel())), size: NSSize(width: 760, height: 560), to: "\(name)-\(theme).png")
                }
            }
            let joinForm = PairingModel(phase: .unpaired(nil), join: true)
            (joinForm.joinAddress, joinForm.joinName) = ("relay.example.net:7443", "Studio Mac")
            try render(appearance, PairingScreen(model: joinForm), size: page, to: "join-form-\(theme).png")
            let joinErrors = PairingModel(phase: .unpaired(nil), join: true, refused: .person)
            (joinErrors.joinAddress, joinErrors.joinKey, joinErrors.joinPerson, joinErrors.joinName) = ("relay.example.net:7443", "04" + String(repeating: "abcd", count: 32), "0123abcd", "Studio Mac")
            try render(appearance, PairingScreen(model: joinErrors), size: page, to: "join-form-errors-\(theme).png")
            try render(appearance, PairingScreen(model: PairingModel(phase: .unpaired(nil))), size: page, to: "first-join-\(theme).png")
            try render(appearance, PairingScreen(model: PairingModel(phase: .joining(joining))), size: page, to: "joining-\(theme).png")
            try render(appearance, PairingScreen(model: PairingModel(phase: .settingUp, join: true)), size: page, to: "setting-up-join-\(theme).png")
            try render(appearance, MainWindow(model: ReadingModel(), devices: DevicesModel()), size: NSSize(width: 1280, height: 800), to: "window-empty-\(theme).png")
            // The device list read: with no bot the window says to add one; with a bot whose profile no channel carries yet, it lists the
            // bot by its label and says to make a channel.
            var macOnly = sampleDevices()
            macOnly.rows = macOnly.rows.filter { $0.kind == .app }
            try render(appearance, MainWindow(model: ReadingModel(), devices: DevicesModel(state: macOnly)), size: NSSize(width: 1280, height: 800), to: "window-empty-no-bot-\(theme).png")
            var withBot = macOnly
            withBot.rows.append(DeviceRow(id: Data(repeating: 0x2b, count: 32), kind: .bot, label: "mini-dev", shortForm: "", adder: .none, position: 2, active: true,
                                           isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false))
            try render(appearance, MainWindow(model: ReadingModel(), devices: DevicesModel(state: withBot)), size: NSSize(width: 1280, height: 800), to: "window-empty-bot-\(theme).png")
            var waiting = joining
            waiting.waiting = true
            try render(appearance, PairingScreen(model: PairingModel(phase: .joining(waiting))), size: page, to: "joining-waits-\(theme).png")
            try render(appearance, PairingScreen(model: PairingModel(phase: .fault(.joinMismatch, PairingPhase.joinMismatchAdvice))), size: page, to: "join-mismatch-\(theme).png")
            try render(appearance, PairingScreen(model: PairingModel(phase: .fault(.joinUnmade, PairingPhase.joinUnmadeAdvice))), size: page, to: "join-unmade-\(theme).png")
            let channelSample = Samples.model()
            let busy = sampleDevices()
            let sheetStates: [(String, ChannelsModel)] = [
                ("channel-sheet-empty", ChannelsModel(devices: DevicesModel(state: busy), sheet: .create)),
                ("channel-sheet-not-saved", ChannelsModel(devices: DevicesModel(state: busy), sheet: .create, problem: "Pardner could not save the new channel. Try again.")),
                ("channel-sheet-busy", ChannelsModel(devices: DevicesModel(state: busy), sheet: .create, problem: "Another channel is being created.")),
            ]
            for (name, model) in sheetStates { try render(appearance, ChannelSheet(model: model), size: nil, to: "\(name)-\(theme).png") }
            // Channel Settings (bot setup design 3.5): two bots, a folder not trusted, and a channel no bot is set up in; then the setup window (3.4).
            let (alice, miniBot, studioBot) = (Data(repeating: 0x2a, count: 32), Data(repeating: 0x2b, count: 32), Data(repeating: 0x2c, count: 32))
            let setupModels: [HostValue] = [
                .object(["value": .string("default"), "name": .string("Default (recommended)"), "effort": .array([.string("low"), .string("high")])]),
                .object(["value": .string("opus"), "name": .string("Opus"), "effort": .array([.string("low"), .string("high")])]),
                .object(["value": .string("haiku"), "name": .string("Haiku")]),
            ]
            let setupFolders = ["personal", "personal/articles", "personal/pardner", "personal/pardner/demo", "personal/pardner/pardner-workspace", "personal/sidepad", "work/website"]
            /// The channel's reading: each bot (id, name) with its folder, the state of it and what its new threads start with (a model, an effort, a mode), if known.
            func channelModel(_ bots: [(id: Data, name: String, folder: String?, state: String, starts: (String, String, String)?)]) -> ReadingModel {
                var model = ReadingModel()
                model.setOwnDevices([alice])
                var position = 0
                func put(kind: Int, sender: Data, json: [String: Any], to: Data? = nil, re: Int? = nil) {
                    position += 1
                    model.take(view: .object([
                        "do": .string("message"), "position": .number(Double(position)), "channel": .bytes(channelSample.channel), "sender": .bytes(sender),
                        "name": .bytes(Data(repeating: UInt8(position), count: 16)), "epoch": .bytes(Data(repeating: 9, count: 32)),
                        "time": .number(1_763_600_000_000.0 + Double(position) * 60_000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
                        "blobs": .array([]), "files": .array([]), "again": .bool(false),
                        "re": re.map { .object(["device": .bytes(alice), "name": .bytes(Data(repeating: UInt8($0), count: 16))]) } ?? .null,
                        "text": .string(String(decoding: try! JSONSerialization.data(withJSONObject: json), as: UTF8.self)),
                    ]))
                }
                for bot in bots {
                    model.take(profile: .object(["bot": .bytes(bot.id), "profile": .object([
                        "name": .string(bot.name), "models": .array(setupModels), "root": .string("/srv/work"), "folders": .array(setupFolders.map { .string($0) })])]))
                    guard let folder = bot.folder else { continue }
                    put(kind: 2, sender: alice, json: ["text": "/bind \(folder)", "control": true], to: bot.id)
                    put(kind: 1, sender: bot.id, json: ["say": "notice", "markdown": "Bound.", "bind": ["folder": folder, "state": bot.state, "applied": true]], re: position)
                    if let (name, effort, mode) = bot.starts {
                        put(kind: 2, sender: alice, json: ["text": "/model", "control": true], to: bot.id)
                        put(kind: 1, sender: bot.id, json: ["say": "notice", "markdown": "New threads start with that.", "defaults": ["model": name, "effort": effort, "mode": mode]], re: position)
                    }
                }
                model.take(names: .object(["do": .string("names"), "names": .array([.object(["kind": .number(14), "target": .bytes(channelSample.channel), "name": .string("demo2")])])]))
                return model
            }
            let mini = (id: miniBot, name: "mini-dev", folder: Optional("/srv/work/personal/pardner/demo"), state: "usable", starts: Optional(("opus", "high", "normal")))
            let studio = (id: studioBot, name: "studio", folder: Optional("/srv/code/website"), state: "usable", starts: Optional(("default", "default", "plan")))
            let untrusted = (id: miniBot, name: "mini-dev", folder: Optional("/srv/work/personal/pardner/demo"), state: "untrusted", starts: Optional<(String, String, String)>.none)
            let panelStates: [(String, [(id: Data, name: String, folder: String?, state: String, starts: (String, String, String)?)])] = [
                ("channel-panel", [mini, studio]), ("channel-panel-untrusted", [untrusted]), ("channel-panel-empty", []),
            ]
            for (name, bots) in panelStates {
                let channels = ChannelsModel(devices: DevicesModel(state: busy), sheet: .settings(channel: channelSample.channel))
                try render(appearance, ChannelPanelView(model: channelModel(bots), channels: channels, id: channelSample.channel), size: nil, to: "\(name)-\(theme).png")
            }
            var setupDevices = DevicesState()
            setupDevices.rows = [DeviceRow(id: alice, kind: .app, label: nil, shortForm: "", adder: .none, position: 0, active: true, isThisMac: true, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false),
                                 DeviceRow(id: miniBot, kind: .bot, label: "mini-dev", shortForm: "", adder: .none, position: 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)]
            /// The setup window of mini-dev over `reading`, after `prepare` has run on its model.
            @MainActor func setupWindow(_ reading: ReadingModel, mode: BotSetupModel.Mode, message: String? = nil, prepare: (BotSetupModel) -> Void = { _ in }) throws -> some View {
                let hub = Composers(conversation: ConversationModel(reading: reading), devices: DevicesModel(state: setupDevices)) { _, _ in { .ended } }
                let channels = ChannelsModel(devices: DevicesModel(state: setupDevices))
                channels.composers = hub
                channels.present = {}
                if let message {
                    let composer = hub.composer(channel: channelSample.channel)
                    composer.edited("@")
                    composer.pick(miniBot)
                    composer.edited(message)
                }
                guard channels.openSetup(channel: channelSample.channel, bot: miniBot, mode: mode), let model = channels.setup else { throw SnapshotTimeout(waitedFor: "the setup window to open") }
                prepare(model)
                return BotSetupView(model: model)
            }
            let first = try setupWindow(channelModel([(miniBot, "mini-dev", nil, "usable", nil)]), mode: .first, message: "fix the build") { $0.pick(folder: "/srv/work/personal/pardner/demo") }
            let changing = try setupWindow(channelModel([mini]), mode: .change)
            let noModels = try setupWindow(ReadingModel(), mode: .first)
            let changingUnknown = try setupWindow(channelModel([(miniBot, "mini-dev", "/srv/work/personal/pardner/demo", "usable", nil)]), mode: .change)
            try render(appearance, first, size: nil, to: "bot-setup-first-\(theme).png")
            try render(appearance, changing, size: nil, to: "bot-setup-change-\(theme).png")
            try render(appearance, noModels, size: nil, to: "bot-setup-models-unknown-\(theme).png")
            try render(appearance, changingUnknown, size: nil, to: "bot-setup-change-waiting-\(theme).png")
            // The name sheets (names design 4.1 and 4.3), and the window with the names the link shows.
            let nameSheets: [(String, ChannelsModel.NameTarget, String, String?)] = [
                ("name-sheet-channel", .channel(channelSample.channel), "docs", nil),
                ("name-sheet-channel-refused", .channel(channelSample.channel), "Docs & Notes", "Use only lowercase letters, digits, - and _, up to 80 characters."),
                ("name-sheet-device", .device, "Mac mini", nil),
            ]
            for (name, target, text, problem) in nameSheets {
                let model = ChannelsModel(devices: DevicesModel(state: busy), sheet: .rename(target), problem: problem)
                model.nameText = text
                try render(appearance, NameSheet(model: model), size: nil, to: "\(name)-\(theme).png")
            }
            // A bot's Edit form (bot display name design 4): set, cleared (the handle shows as the placeholder) and a name and a line the rules refuse.
            let editSheets: [(String, String, String, String?)] = [
                ("bots-edit", "Study", "The Mac mini in the study", nil),
                ("bots-edit-empty", "", "", nil),
                ("bots-edit-refused", "Claude Code", "Two\nlines", nil),
                ("bots-edit-not-saved", "Study", "", "Pardner could not save the changes. Try again."),
            ]
            for (name, text, description, problem) in editSheets {
                let model = ChannelsModel(devices: DevicesModel(state: busy), sheet: .editBot(bot: miniBot), problem: problem)
                (model.nameText, model.descriptionText) = (text, description)
                try render(appearance, BotEditSheet(model: model, handle: "mini"), size: nil, to: "\(name)-\(theme).png")
            }
            // The avatar row (bot avatar design 4): a chosen image with Remove, and the line of a refused file over the last choice.
            let chosen = sampleAvatar(red: 0.16, green: 0.45, blue: 0.62)
            let avatarSheets: [(String, AvatarChange, NSImage?, String?)] = [
                ("bots-edit-avatar", .set(chosen), NSImage(data: chosen), nil),
                ("bots-edit-avatar-refused", .set(chosen), NSImage(data: chosen), AvatarImport.Refusal.notAnImage.line),
            ]
            for (name, change, image, problem) in avatarSheets {
                let model = ChannelsModel(devices: DevicesModel(state: busy), sheet: .editBot(bot: miniBot), avatar: change, avatarImage: image, avatarProblem: problem)
                (model.nameText, model.descriptionText) = ("Study", "The Mac mini in the study")
                try render(appearance, BotEditSheet(model: model, handle: "mini"), size: nil, to: "\(name)-\(theme).png")
            }
            // The channel's name at its creation, with what the field left out and the warning that another channel has the name.
            let sameName = ChannelsModel(devices: DevicesModel(state: busy), sheet: .create)
            sameName.nameText = "docs"
            let leftOut = ChannelsModel(devices: DevicesModel(state: busy), sheet: .create)
            leftOut.nameText = "docs"
            leftOut.nameText = "docs!"
            leftOut.channelNameEdited()
            for (name, model) in [("channel-sheet-name-duplicate", sameName), ("channel-sheet-name-left-out", leftOut)] {
                try render(appearance, ChannelSheet(model: model, channelNames: [Data(repeating: 0x33, count: 32): "docs"]), size: nil, to: "\(name)-\(theme).png")
            }
            var shown = channelSample.model
            let (me, thisMac) = (Data(repeating: 0x11, count: 32), Data(repeating: 0x12, count: 32))
            shown.take(names: .object(["do": .string("names"), "names": .array([
                .object(["kind": .number(14), "target": .bytes(channelSample.channel), "name": .string("docs")]),
                .object(["kind": .number(15), "target": .bytes(me), "name": .string("Ada Lovelace")]),
                .object(["kind": .number(16), "target": .bytes(thisMac), "name": .string("Mac mini")]),
            ])]))
            try render(appearance, MainWindow(model: shown, devices: DevicesModel(), channels: ChannelsModel(state: ChannelsState(), devices: DevicesModel(state: busy)),
                                              channel: channelSample.channel), size: NSSize(width: 1280, height: 800), to: "window-names-\(theme).png")
            var creating = ChannelsState()
            creating.creating = PendingChannel(channel: Data(repeating: 0x77, count: 32))
            var refused = ChannelsState()
            refused.refusal = CreationRefusal(channel: Data(repeating: 0x77, count: 32), code: 7)
            var faulted = ChannelsState()
            faulted.faulted = [channelSample.channel]
            for (name, state) in [("window-creating", creating), ("window-refused", refused), ("window-faulted", faulted), ("window-channels", ChannelsState())] {
                try render(appearance, MainWindow(model: channelSample.model, devices: DevicesModel(), channels: ChannelsModel(state: state, devices: DevicesModel(state: busy)),
                                                  channel: channelSample.channel), size: NSSize(width: 1280, height: 800), to: "\(name)-\(theme).png")
            }
            // The composer (composer design 4): over the same conversation, with this person's two bots as devices.
            let live = Samples.model()
            let miniID = Data([0x4D, 0x14, 0x10, 0x03] + Array(repeating: 3, count: 28)), studioID = Data([0x57, 0x0D, 0x10, 0x04] + Array(repeating: 4, count: 28))
            var composing = DevicesState()
            composing.rows = [miniID, studioID].enumerated().map { index, id in
                DeviceRow(id: id, kind: .bot, label: nil, shortForm: "", adder: .none, position: index + 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
            }
            let composingDevices = DevicesModel(state: composing)
            @MainActor func hub() -> Composers { Composers(conversation: ConversationModel(reading: live.model), devices: composingDevices) { _, _ in { .ended } } }
            func item(_ n: UInt8, _ state: OutboxItemState, _ text: String) -> OutboxItemRow {
                OutboxItemRow(name: Data(repeating: n, count: 16), kind: 1, to: nil, re: nil, content: "{\"markdown\":\"\(text)\"}", state: state)
            }
            let big = NSSize(width: 1280, height: 800)
            @MainActor func window(_ hub: Composers, thread: String? = nil) -> MainWindow {
                MainWindow(model: live.model, devices: DevicesModel(), channels: ChannelsModel(devices: composingDevices), composers: hub, channel: live.channel, thread: thread)
            }
            let labelled = hub()
            labelled.composer(channel: live.channel).edited("@")
            labelled.composer(channel: live.channel).pick(miniID)
            labelled.composer(channel: live.channel).edited("Run the failing relay test again and tell me which line breaks.")
            try render(appearance, window(labelled), size: big, to: "composer-label-\(theme).png")
            let listing = hub()
            listing.composer(channel: live.channel).edited("@")
            try render(appearance, window(listing), size: big, to: "composer-bot-list-\(theme).png")
            let sending = hub()
            var queuedState = ChannelsState()
            queuedState.outboxes[live.channel] = [item(0xC1, .waiting, "I will look at it after lunch.")]
            sending.take(queuedState)
            try render(appearance, window(sending), size: big, to: "composer-sending-\(theme).png")
            let refusedHub = hub()
            var refusedState = ChannelsState()
            refusedState.outboxes[live.channel] = [item(0xC2, .refused, "I will look at it after lunch.")]
            refusedHub.take(refusedState)
            try render(appearance, window(refusedHub), size: big, to: "composer-not-delivered-\(theme).png")
            // The notice in the composer's box (#199): a command with no bot in the channel (two lines), a paste refused in the thread.
            let noticed = hub()
            noticed.composer(channel: live.channel).edited("/review")
            noticed.composer(channel: live.channel).submit()
            try render(appearance, window(noticed), size: big, to: "composer-notice-\(theme).png")
            let threadNoticed = hub()
            let threadComposer = threadNoticed.composer(channel: live.channel, thread: live.queuedThread)
            threadComposer.attach([.file(URL(fileURLWithPath: "/nonexistent/notes.txt"))])
            try spin("the thread composer's notice") { threadComposer.notice != nil }
            try render(appearance, window(threadNoticed, thread: live.queuedThread), size: big, to: "composer-notice-thread-\(theme).png")
            // The files of a message (attachments design 3.1): chips above the field, and the row of a message of files alone while it is sent.
            let attaching = hub()
            let folder = FileManager.default.temporaryDirectory.appendingPathComponent("pardner-snapshot-\(UUID().uuidString)")
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            let report = folder.appendingPathComponent("quarterly-report-final-v2.pdf")
            try Data("%PDF".utf8).write(to: report)
            let picture = CGContext(data: nil, width: 600, height: 400, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
            picture.setFillColor(red: 0.2, green: 0.5, blue: 0.8, alpha: 1)
            picture.fill(CGRect(x: 0, y: 0, width: 600, height: 400))
            picture.setFillColor(red: 0.95, green: 0.7, blue: 0.2, alpha: 1)
            picture.fillEllipse(in: CGRect(x: 350, y: 120, width: 180, height: 180))
            let tiff = NSBitmapImageRep(cgImage: picture.makeImage()!).tiffRepresentation!
            let attachingComposer = attaching.composer(channel: live.channel)
            attachingComposer.attach([.image(tiff), .file(report)])
            try spin("the attaching composer to hold 2 files") { attachingComposer.attachments.count == 2 }
            attachingComposer.edited("Here is the screenshot and the report.")
            try render(appearance, window(attaching), size: big, to: "composer-attachments-\(theme).png")
            let filesOnly = hub()
            var filesState = ChannelsState()
            filesState.outboxes[live.channel] = [OutboxItemRow(name: Data(repeating: 0xC3, count: 16), kind: 1, to: nil, re: nil, content: "{\"markdown\":\"\"}", state: .waiting,
                                                                files: [OutboxFile(name: "image-1.png", type: "image/png"), OutboxFile(name: "quarterly-report-final-v2.pdf", type: "application/pdf")], sent: 42, size: 100)]
            filesOnly.take(filesState)
            try render(appearance, window(filesOnly), size: big, to: "composer-sending-files-\(theme).png")
            try? FileManager.default.removeItem(at: folder)
            let threaded = hub()
            threaded.composer(channel: live.channel, thread: live.queuedThread).edited("And add the new folder to the guide.")
            try render(appearance, window(threaded, thread: live.queuedThread), size: big, to: "composer-thread-queued-\(theme).png")
            let sample = Samples.model()
            let paired = DevicesModel()
            try render(appearance, MainWindow(model: sample.model, devices: paired, settings: SettingsModel(devices: paired), channel: sample.channel, thread: sample.thread), size: NSSize(width: 1280, height: 800), to: "window-devices-\(theme).png")
            try render(appearance, MainWindow(model: sample.model, devices: paired, settings: SettingsModel(devices: paired), channel: sample.channel, thread: sample.thread), size: NSSize(width: 1900, height: 1050), to: "window-wide-\(theme).png")
            let settings = SettingsModel(devices: paired)
            settings.present = {}
            settings.open(.general)
            try render(appearance, SettingsPanel(model: settings), size: NSSize(width: 760, height: 560), to: "settings-general-\(theme).png")
            settings.open(.profile)
            try render(appearance, SettingsPanel(model: settings, profile: ShownProfile(name: "Ada Lovelace", icon: nil, current: true, behind: false, base: true, notApplied: false)), size: NSSize(width: 760, height: 560), to: "settings-profile-\(theme).png")
            settings.present = {}
            settings.open(.bots)
            // The samples' two bots carry a profile; a third, with a label alone, has not been seen in a channel yet.
            let profiles = Samples.model().model.profiles
            let unseenBot = Data(repeating: 0x2c, count: 32)
            var threeBots = sampleDevices()
            threeBots.rows = threeBots.rows.filter { $0.kind == .app }
            for (n, botId) in (profiles.keys.sorted { $0.lexicographicallyPrecedes($1) } + [unseenBot]).enumerated() {
                threeBots.rows.append(DeviceRow(id: botId, kind: .bot, label: botId == unseenBot ? "studio-dev" : nil, shortForm: "", adder: .none, position: (threeBots.rows.map(\.position).max() ?? 0) + 1 + n, active: true, isThisMac: false,
                                                seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false))
            }
            // One bot has a display name and a description, one a description alone, the third (a label only) neither.
            let shownBots = profiles.keys.sorted { $0.lexicographicallyPrecedes($1) }
            threeBots.notes = [shownBots[0]: BotNote(name: "Study", description: "The Mac mini in the study"), shownBots[1]: BotNote(description: "Runs the nightly builds")]
            var botReading = Samples.model().model
            botReading.setBotNames(threeBots.notes.compactMapValues(\.name))
            let botDevices = DevicesModel(state: threeBots)
            botDevices.reading = { botReading }
            let botSettings = SettingsModel(devices: botDevices)
            botSettings.present = {}
            botSettings.open(.bots)
            let listed = botDevices.listedBots(reading: botReading)
            let icons = Naming.botIcons(botReading)
            try render(appearance, SettingsPanel(model: botSettings, bots: listed, icons: icons, editBot: { _ in }), size: NSSize(width: 760, height: 560), to: "settings-bots-\(theme).png")
            // The same list with the avatars the owner set for two of the bots: one wins over a profile's icon, the third bot keeps its initial.
            botReading.setBotAvatars([shownBots[0]: sampleAvatar(red: 0.16, green: 0.45, blue: 0.62), shownBots[1]: sampleAvatar(red: 0.74, green: 0.32, blue: 0.2)])
            try render(appearance, SettingsPanel(model: botSettings, bots: botDevices.listedBots(reading: botReading), icons: Naming.botIcons(botReading), editBot: { _ in }), size: NSSize(width: 760, height: 560), to: "settings-bots-avatars-\(theme).png")
            let noBots = DevicesModel(state: sampleDevices().withoutBots)
            let emptyBots = SettingsModel(devices: noBots)
            emptyBots.present = {}
            emptyBots.open(.bots)
            try render(appearance, SettingsPanel(model: emptyBots), size: NSSize(width: 760, height: 560), to: "settings-bots-empty-\(theme).png")
        }
        for (appearance, theme) in themes {
            let sample = Samples.model()
            // The usage boxes (visual pass, #174): each bot's thread ends a work with its account's numbers, the studio's read 25 minutes ago.
            var shown = sample.model
            // A fixed clock, so that `Resets in` reads the same in every run.
            let now = Date(timeIntervalSince1970: 1_764_000_000), nowMs = now.timeIntervalSince1970 * 1000
            let botIDs = [Data([0x4D, 0x14, 0x10, 0x03] + Array(repeating: 3, count: 28)), Data([0x57, 0x0D, 0x10, 0x04] + Array(repeating: 4, count: 28))]
            for (n, (bot, minutesAgo, session, week)) in [(botIDs[0], 3.0, 40.0, 35.0), (botIDs[1], 25.0, 62.0, 18.0)].enumerated() {
                guard let thread = shown.channels[sample.channel]?.threads.sorted(by: { $0.key < $1.key }).map(\.value).first(where: { $0.bot == bot }), let root = thread.root else { continue }
                let usage: [String: Any] = ["at": nowMs - minutesAgo * 60_000, "session": ["percent": session, "resetsAt": nowMs + 2.5 * 3_600_000] as [String: Any],
                                            "week": ["percent": week, "resetsAt": nowMs + 87 * 3_600_000] as [String: Any]]
                let body: [String: Any] = ["thread": root.ref.hex, "say": "footer", "markdown": "9s", "usage": usage,
                                           "session": "Sonnet \u{B7} effort low \u{B7} main (+0,-0) \u{B7} ctx 7% \u{B7} 457.4k tokens"]
                shown.take(view: .object([
                    "do": .string("message"), "position": .number(Double(2000 + n)), "channel": .bytes(sample.channel), "sender": .bytes(bot), "name": .bytes(Data(repeating: UInt8(0xE0 + n), count: 16)),
                    "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(nowMs), "kind": .number(1), "to": .null, "blobs": .array([]), "files": .array([]),
                    "re": .null, "again": .bool(false), "text": .string(String(decoding: try JSONSerialization.data(withJSONObject: body), as: UTF8.self)),
                ]))
            }
            // The thread's content column (visual pass #174, unit B): calls with a path inside and outside the bound folder, a stopped call, a failed one, an
            // agent's reply with markup, a system event, a denied permission, and two messages of one author.
            let alice = Data([0xA1, 0x1C, 0xE0, 0x01] + Array(repeating: 1, count: 28)), mini = botIDs[0]
            guard let fixRoot = shown.channels[sample.channel]?.threads[sample.thread]?.root?.ref else { fatalError("the sample thread has a root") }
            var next = 3000
            @discardableResult
            func put(_ kind: Int, _ sender: Data, _ body: [String: Any], to: Data? = nil, re: MessageRef? = nil, seconds: Double) throws -> MessageRef {
                next += 1
                let name = Data(repeating: UInt8(next & 0xFF), count: 16)
                shown.take(view: .object([
                    "do": .string("message"), "position": .number(Double(next)), "channel": .bytes(sample.channel), "sender": .bytes(sender), "name": .bytes(name),
                    "epoch": .bytes(Data(repeating: 9, count: 32)), "time": .number(nowMs + seconds * 1000), "kind": .number(Double(kind)), "to": to.map { .bytes($0) } ?? .null,
                    "blobs": .array([]), "files": .array([]), "again": .bool(false),
                    "re": re.map { .object(["device": .bytes($0.device), "name": .bytes($0.name)]) } ?? .null,
                    "text": .string(String(decoding: try JSONSerialization.data(withJSONObject: body), as: UTF8.self)),
                ]))
                return MessageRef(device: sender, name: name)
            }
            // The channel's folder, as the bot's answer to `/bind` says it.
            let bind = try put(2, alice, ["text": "/bind /srv/example/project"], to: mini, seconds: 1)
            try put(1, mini, ["markdown": "Bound.", "say": "notice", "bind": ["folder": "/srv/example/project", "state": "usable"]], re: bind, seconds: 2)
            func call(_ title: String, status: String = "complete", path: String? = nil, output: String? = nil, message: Bool = false, agent: String? = nil, preview: [String: Any]? = nil,
                      background: Bool = false, fold: [String]? = nil, in root: MessageRef? = nil, seconds: Double) throws {
                var task: [String: Any] = ["title": title, "status": status, "details": NSNull(), "output": output as Any? ?? NSNull(), "task": background, "message": message, "calls": 0,
                                           "preview": preview ?? NSNull(), "startedAt": NSNull()]
                if let path { task["path"] = path }
                if let agent { task["agent"] = agent }
                if let fold { task["fold"] = fold }
                let root = root ?? fixRoot
                try put(1, mini, ["thread": root.hex, "say": "task", "task": task], re: root, seconds: seconds)
            }
            try call("Read: /srv/example/project/src/relay.ts", path: "/srv/example/project/src/relay.ts", seconds: 10)
            try call("Read: /srv/example/other/notes.md", path: "/srv/example/other/notes.md", seconds: 11)
            try call("Bash: sleep 180", status: "error", output: "Stopped", seconds: 12)
            try call("Bash: cat missing.txt", status: "error", output: "cat: missing.txt: No such file or directory", seconds: 13)
            try call("Agent(look)", output: "**Counts**: 3 files\nthe rest", message: true, agent: "look", seconds: 14)
            // An Edit's diff as the daemon writes it (`<sign><square> <number> <text>`), and an answer with every component of the visual pass (unit C).
            let diff = ["    5 node cli.js Alex", "-\u{1F7E5} 6 old line", "+\u{1F7E9} 6 ", "+\u{1F7E9} 7 Test of November 25"].joined(separator: "\n")
            try call("Edit: /srv/example/project/README.md", path: "/srv/example/project/README.md", preview: ["title": "Update(README.md)", "summary": "Added 2 lines, removed 1 line", "body": diff,
                                                                                                          "language": "diff", "plain": false, "record": false], seconds: 14.5)
            let answer = ["Here is what I found in [Example link](https://example.com/docs), run by @mini:", "", "## Results", "",
                          "| Name | Type | Size | Modified |", "|---|---|---:|---|", "| `README.md` | file | 100 B | Nov 26 00:31 |", "| `cli.js` | file | 2.4 KB | Nov 25 23:55 |",
                          "| `test` | directory | \u{2014} | Oct 29 22:41 |", "", "```swift", "let x = 1", "```", "", "```", "127.0.0.1 localhost", "```"].joined(separator: "\n")
            try put(5, mini, ["thread": fixRoot.hex, "markdown": answer], re: fixRoot, seconds: 14.7)
            try put(1, mini, ["thread": fixRoot.hex, "say": "notice", "markdown": "Background command completed"], seconds: 15)
            let asked = try put(9, mini, ["thread": fixRoot.hex, "title": "Allow Bash?", "request": ["type": "permission", "toolName": "Bash", "title": NSNull(), "description": NSNull(), "plan": NSNull(),
                                                                                            "input": ["command": "mkdir deny-test"]]], re: fixRoot, seconds: 16)
            let denied = try put(10, alice, ["answer": ["type": "permission", "allow": false]], to: mini, re: asked, seconds: 17)
            try put(5, mini, ["thread": "", "markdown": ""], re: denied, seconds: 18)
            try put(2, alice, ["text": "Thanks. Run it once more.", "thread": fixRoot.hex], to: mini, seconds: 30)
            try put(2, alice, ["text": "And tell me when it ends.", "thread": fixRoot.hex], to: mini, seconds: 31)
            try render(appearance, MainWindow(model: shown, channel: sample.channel, thread: sample.thread), size: NSSize(width: 1280, height: 800), to: "window-\(theme).png")
            // The same window with this person's two bots as devices: both composers, the person's row and the boxes.
            var bots = DevicesState()
            bots.rows = botIDs.enumerated().map { index, id in
                DeviceRow(id: id, kind: .bot, label: nil, shortForm: "", adder: .none, position: index + 1, active: true, isThisMac: false, seenAt: nil, onlyHolderEpochs: 0, addedWhileRemoving: false)
            }
            let botDevices = DevicesModel(state: bots)
            let boxesHub = Composers(conversation: ConversationModel(reading: shown), devices: botDevices) { _, _ in { .ended } }
            try render(appearance, MainWindow(model: shown, devices: botDevices, channels: ChannelsModel(devices: botDevices), composers: boxesHub, channel: sample.channel, thread: sample.thread, now: now),
                       size: NSSize(width: 1280, height: 800), to: "window-boxes-\(theme).png")
            // Tall, so that the whole thread shows: the diff, the answer's table and its code blocks (unit C).
            try render(appearance, MainWindow(model: shown, devices: botDevices, channels: ChannelsModel(devices: botDevices), composers: boxesHub, channel: sample.channel, thread: sample.thread, now: now),
                       size: NSSize(width: 1280, height: 1500), to: "window-tall-\(theme).png")
            // The thread's calls folded into one line (#27): finished calls run together, a failed one, a background command and a running one keep their rows; inline code
            // with its border, between the texts. Written to `window-folds-<theme>.png`.
            let foldRoot = try put(2, alice, ["text": "What does this project hold?"], to: mini, seconds: 40)
            try put(3, mini, [:], re: foldRoot, seconds: 41)
            func say(_ markdown: String, seconds: Double) throws { try put(1, mini, ["thread": foldRoot.hex, "markdown": markdown], seconds: seconds) }
            let read = ["Read {n} file", "Read {n} files"], ran = ["Ran {n} shell command", "Ran {n} shell commands"]
            try say("I read the README first.", seconds: 42)
            try call("Read: /srv/example/project/README.md", path: "/srv/example/project/README.md", fold: read, in: foldRoot, seconds: 43)
            try call("Read: /srv/example/project/package.json", path: "/srv/example/project/package.json", fold: read, in: foldRoot, seconds: 44)
            try say("Then I listed the folder with `ls -la` and ran `npm test`.", seconds: 45)
            // A span that opens its line, and one that wraps over two lines.
            try say("`npm test` passed. Its output shows that the relay and the protocol suites ran together, and that the one command to start them is `npm run check -- --reporter=spec --test-timeout=30000 --no-warnings --experimental-test-coverage`, which is what CI runs.", seconds: 45.5)
            try call("Bash: ls -la", fold: ran, in: foldRoot, seconds: 46)
            try call("Bash: npm test", fold: ran, in: foldRoot, seconds: 47)
            try call("Bash: cat missing.txt", status: "error", output: "cat: missing.txt: No such file or directory", fold: ran, in: foldRoot, seconds: 48)
            try call("Bash: sleep 30", background: true, fold: ran, in: foldRoot, seconds: 49)
            try call("Bash: git status", fold: ran, in: foldRoot, seconds: 50)
            try call("Bash: npm run build", status: "in_progress", fold: ran, in: foldRoot, seconds: 51)
            try render(appearance, MainWindow(model: shown, devices: botDevices, channels: ChannelsModel(devices: botDevices), composers: boxesHub, channel: sample.channel, thread: foldRoot.hex, now: now),
                       size: NSSize(width: 1280, height: 800), to: "window-folds-\(theme).png")
            for (name, make) in screens { try render(appearance, PairingScreen(model: make()), size: page, to: "\(name)-\(theme).png") }
            let source = SyntheticKey()
            let empty = RecoverySheetModel(source: source)
            try render(appearance, RecoverySheetView(model: empty), size: nil, to: "recovery-sheet-\(theme).png")
            let recovering = RecoverySheetModel(source: source)
            recovering.isRecovery = true
            try render(appearance, RecoverySheetView(model: recovering), size: nil, to: "recovery-sheet-recovery-\(theme).png")
            let partial = RecoverySheetModel(source: source)
            source.typed(31).forEach { partial.key($0) }
            try render(appearance, RecoverySheetView(model: partial), size: nil, to: "recovery-sheet-typing-\(theme).png")
            let full = RecoverySheetModel(source: source)
            source.typed(53).forEach { full.key($0) }
            try render(appearance, RecoverySheetView(model: full), size: nil, to: "recovery-sheet-matched-\(theme).png")
        }
    } catch {
        FileHandle.standardError.write(Data("\(error)\n".utf8))
        exit(1)
    }
}
