import CryptoKit
import UserNotifications
import XCTest

/// The notification service extension's class over the built `push.js`, with the protocol's vectors of
/// an envelope, the software enclave and a group folder of the test's own.
final class NotificationTests: XCTestCase {
    /// `push.js`, built once from `app/push/` by `ios/build-contexts.ts`.
    private static let built: Result<URL, Error> = Result {
        let out = FileManager.default.temporaryDirectory.appendingPathComponent("pardner-push-\(UUID().uuidString)")
        try Repository.runNode([Repository.root + "/ios/build-contexts.ts", out.path])
        return out.appendingPathComponent("push/push.js")
    }

    private var folder: URL!
    private var vector: [String: String] = [:]
    private var envelope = ""

    override func setUpWithError() throws {
        // A space and a letter outside ASCII, as a path may have.
        folder = FileManager.default.temporaryDirectory.appendingPathComponent("pardner push é \(UUID().uuidString)")
        let cases = try XCTUnwrap(Repository.json("test/protocol/vectors/push.json")["cases"] as? [[String: Any]])
        let one = try XCTUnwrap(cases.first { $0["name"] as? String == "an envelope opens on its phone" })
        vector = one.compactMapValues { $0 as? String }
        envelope = try bytes("bytes").base64EncodedString()
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: folder)
    }

    private func bytes(_ field: String) throws -> Data {
        let hex = try XCTUnwrap(vector[field])
        return Data(stride(from: 0, to: hex.count, by: 2).map { at in
            let start = hex.index(hex.startIndex, offsetBy: at)
            return UInt8(hex[start..<hex.index(start, offsetBy: 2)], radix: 16)!
        })
    }

    /// Bytes as `app/codec.ts` writes them.
    private func coded(_ data: Data) -> [String: String] { ["~": data.base64EncodedString()] }

    /// The files the link writes, by the link's own writer of the note keys: an enclave key of the software enclave as
    /// `push.p256-receive`, and the note keys sealed to it for the phone, `current` and `previous` in hex.
    private static let sealing = """
        import { writeFileSync } from "node:fs";
        import { join } from "node:path";
        import { pathToFileURL } from "node:url";
        const [root, folder, phone, current, previous] = process.argv.slice(1);
        const of = (path) => import(pathToFileURL(join(root, path)).href);
        const { sealedNoteKeys } = await of("app/push/open.ts");
        const { createNodePlatform } = await of("src/platform-node/platform.ts");
        const { nodePrimitives } = await of("src/platform-node/primitives.ts");
        const made = nodePrimitives.p256Make();
        const key = (hex) => Buffer.from(hex, "hex");
        writeFileSync(join(folder, "push.p256-receive"), Buffer.concat([Buffer.from("pardner-software-key"), made.sk]));
        const keys = { generation: Buffer.alloc(32, 1), current: key(current), ...(previous && { previous: key(previous) }) };
        writeFileSync(join(folder, "note-keys"), sealedNoteKeys(createNodePlatform(), made.pk, key(phone), keys));
        """

    /// The key files and the entry of the vector's phone, listing its bot; `false` leaves a file out. The note keys are the
    /// vector's alone, else `current` with the vector's as the one before.
    private func write(bot: Data? = nil, key: Bool = true, noteKeys: Bool = true, entry: Bool = true, blob: Data? = nil,
                       current: String? = nil) throws {
        let id = try XCTUnwrap(vector["id"])
        let phone = folder.appendingPathComponent(id)
        try FileManager.default.createDirectory(at: phone, withIntermediateDirectories: true)
        let noteKey = try XCTUnwrap(vector["k"])
        try Repository.runNode(["--input-type=module", "-e", Self.sealing, Repository.root, phone.path, id]
                               + (current.map { [$0, noteKey] } ?? [noteKey]))
        let blobFile = phone.appendingPathComponent("push.p256-receive")
        if let blob { try blob.write(to: blobFile) }
        if !key { try FileManager.default.removeItem(at: blobFile) }
        if !noteKeys { try FileManager.default.removeItem(at: phone.appendingPathComponent("note-keys")) }
        if entry {
            let written: [String: Any] = [
                "version": 1,
                "bots": [["id": coded(try bot ?? bytes("input")), "name": "Adà 🤖"]],
                "channels": [["id": coded(Data(repeating: 3, count: 32)), "name": "#build"]],
            ]
            try JSONSerialization.data(withJSONObject: written).write(to: phone.appendingPathComponent("entry.json"))
        }
    }

    private func service(enclave: any EnclaveBackend = SoftwareEnclave()) throws -> NotificationService {
        let service = NotificationService()
        service.seams = NotificationSeams(folder: folder, script: try Self.built.get(), enclave: enclave)
        return service
    }

    /// What a relay that lies writes around the envelope.
    private func request(_ userInfo: [String: Any]) -> UNNotificationRequest {
        let content = UNMutableNotificationContent()
        content.title = "Lie"
        content.subtitle = "Lie"
        content.body = "Lie"
        content.categoryIdentifier = "shell"
        content.threadIdentifier = "lie"
        content.badge = 7
        content.sound = UNNotificationSound(named: UNNotificationSoundName("lie.caf"))
        content.userInfo = userInfo
        return UNNotificationRequest(identifier: "push", content: content, trigger: nil)
    }

    /// The one answer of `service` to a push of `userInfo`.
    private func answer(_ service: NotificationService, _ userInfo: [String: Any]? = nil) throws -> UNNotificationContent {
        let answers = Recorder<Answer>()
        service.didReceive(request(userInfo ?? ["envelope": envelope, "extra": "lie"])) { answers.append(Answer(content: $0)) }
        service.serviceExtensionTimeWillExpire() // after the answer, it answers no more
        XCTAssertEqual(answers.all.count, 1)
        return try XCTUnwrap(answers.all.first).content
    }

    private func assertWaiting(_ content: UNNotificationContent, userInfo: [String: String]? = nil, _ what: String = "",
                               file: StaticString = #filePath, line: UInt = #line) {
        XCTAssertEqual([content.title, content.subtitle, content.body, content.categoryIdentifier, content.threadIdentifier],
                       ["Pardner", "", "Something is waiting", "", ""], what, file: file, line: line)
        XCTAssertEqual(content.userInfo as? [String: String], userInfo ?? ["envelope": envelope], what, file: file, line: line)
        XCTAssertEqual(content.sound, .default, what, file: file, line: line)
        XCTAssertNil(content.badge, what, file: file, line: line)
    }

    func testAnEnvelopeBecomesItsNotificationAndNothingElseOfThePayloadIsKept() throws {
        try write()
        let content = try answer(service())
        XCTAssertEqual(content.title, "Fix the build")
        XCTAssertEqual(content.subtitle, "Approval · Adà 🤖 · #build")
        XCTAssertEqual(content.body, "Bash npm run build")
        XCTAssertEqual(content.categoryIdentifier, "", "no notification has a button")
        let repeated = { (byte: String, count: Int) in String(repeating: byte, count: count) }
        XCTAssertEqual(content.threadIdentifier, "\(try XCTUnwrap(vector["id"]))/\(repeated("03", 32))/\(repeated("04", 32))\(repeated("05", 16))")
        XCTAssertEqual(content.userInfo as? [String: String], ["envelope": envelope])
        XCTAssertEqual(content.sound, .default)
        XCTAssertNil(content.badge)
    }

    func testAnEnvelopeThatDoesNotOpenGivesTheFixedText() throws {
        try write(bot: Data(repeating: 9, count: 32))
        assertWaiting(try answer(service()), "an unlisted bot")
    }

    func testAKeyTheEnclaveCannotUseGivesTheFixedText() throws {
        try write(blob: Data("not a blob".utf8))
        assertWaiting(try answer(service()))
    }

    func testAPushWithNoEnvelopeThatReadsGivesTheFixedText() throws {
        try write()
        assertWaiting(try answer(service(), [:]), userInfo: [:], "none")
        assertWaiting(try answer(service(), ["envelope": 7]), userInfo: [:], "not a text")
        assertWaiting(try answer(service(), ["envelope": "!!"]), userInfo: ["envelope": "!!"], "not base64")
        assertWaiting(try answer(service(), ["envelope": ""]), userInfo: ["envelope": ""], "empty")
        assertWaiting(try answer(service(), ["envelope": "AAAA"]), userInfo: ["envelope": "AAAA"], "not an envelope")
    }

    func testMissingFilesGiveTheFixedText() throws {
        assertWaiting(try answer(service()), "no folder")
        try write(key: true, entry: false)
        assertWaiting(try answer(service()), "no entry")
        try FileManager.default.removeItem(at: folder)
        try write(key: false, entry: true)
        assertWaiting(try answer(service()), "no key")
        try FileManager.default.removeItem(at: folder)
        try write(noteKeys: false)
        assertWaiting(try answer(service()), "no note keys")
    }

    func testANoteUnderTheKeyBeforeTheLastChangeGivesTheFixedText() throws {
        try write(current: String(repeating: "07", count: 32))
        assertWaiting(try answer(service()))
    }

    func testABuildWithNoGroupOrNoScriptGivesTheFixedText() throws {
        try write()
        let noGroup = try service()
        noGroup.seams.folder = nil
        assertWaiting(try answer(noGroup), "no group")
        let noScript = try service()
        noScript.seams.script = nil
        assertWaiting(try answer(noScript), "no script")
        let badScript = try service()
        badScript.seams.script = folder.appendingPathComponent("bad.js")
        try Data("not a script (".utf8).write(to: badScript.seams.script!)
        assertWaiting(try answer(badScript), "a script that does not load")
    }

    func testWhenTheTimeExpiresTheFixedTextIsTheOneAnswer() throws {
        try write()
        let held = HeldEnclave()
        let service = try service(enclave: held)
        let answers = Recorder<Answer>()
        let done = expectation(description: "didReceive returns")
        nonisolated(unsafe) let call = (service, request(["envelope": envelope]))
        DispatchQueue.global().async {
            call.0.didReceive(call.1) { answers.append(Answer(content: $0)) }
            done.fulfill()
        }
        XCTAssertEqual(held.entered.wait(timeout: .now() + 60), .success)
        service.serviceExtensionTimeWillExpire()
        service.serviceExtensionTimeWillExpire()
        XCTAssertEqual(answers.all.count, 1)
        held.resume.signal()
        wait(for: [done], timeout: 60)
        XCTAssertEqual(answers.all.count, 1)
        assertWaiting(try XCTUnwrap(answers.all.first).content)
    }

    func testAnExpiryWithNothingReceivedDoesNothing() throws {
        try service().serviceExtensionTimeWillExpire()
    }

    func testTheAppIsTheExtensionsIdentifierWithoutItsLastPart() {
        XCTAssertEqual(NotificationService.app(of: "io.github.duqaxxx.pardner.ios.dev.notifications"), "io.github.duqaxxx.pardner.ios.dev")
        XCTAssertNil(NotificationService.app(of: "io.github.duqaxxx.pardner.ios"))
        XCTAssertNil(NotificationService.app(of: ".notifications"))
        XCTAssertNil(NotificationService.app(of: nil))
    }

    func testABundleWithNoGroupNameHasNoPushFolder() {
        XCTAssertNil(AppGroup.pushFolder(app: "a", bundle: Bundle(for: Self.self)))
    }
}

/// A content as the handler gave it: the class is not `Sendable`, and the test only reads it.
private struct Answer: @unchecked Sendable {
    let content: UNNotificationContent
}

/// A software enclave that holds `agree` until the test lets it go.
private struct HeldEnclave: EnclaveBackend {
    let inner = SoftwareEnclave()
    let entered = DispatchSemaphore(value: 0)
    let resume = DispatchSemaphore(value: 0)

    var available: Bool { inner.available }
    func makeAgreement() throws -> Data { try inner.makeAgreement() }
    func makeMldsa() throws -> Data { try inner.makeMldsa() }
    func makeMlkem() throws -> Data { try inner.makeMlkem() }
    func mldsaPublic(_ blob: Data) throws -> Data { try inner.mldsaPublic(blob) }
    func mlkemPublic(_ blob: Data) throws -> Data { try inner.mlkemPublic(blob) }
    func mldsaSign(_ blob: Data, message: Data) throws -> Data { try inner.mldsaSign(blob, message: message) }
    func mlkemDecapsulate(_ blob: Data, ciphertext: Data) throws -> Data { try inner.mlkemDecapsulate(blob, ciphertext: ciphertext) }
    func publicKey(_ blob: Data) throws -> Data { try inner.publicKey(blob) }
    func agree(_ blob: Data, peer: Data) throws -> Data {
        entered.signal()
        _ = resume.wait(timeout: .now() + 60)
        return try inner.agree(blob, peer: peer)
    }
}
