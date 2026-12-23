import CryptoKit
import JavaScriptCore
import XCTest

/// The typed-array bridge (design M2, interface R5 and R6): what crosses, and as what.
final class BridgeTests: XCTestCase {
    func testAViewCrossesAsItsOwnBytesAlone() throws {
        let link = try Harness().context()
        link.run("var whole = ascii('xxabcxx'); var view = whole.subarray(2, 5)")
        let abc = SHA256.hash(data: Data("abc".utf8)).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(link.string("hex(linkHost.crypto.sha256(view))"), abc)
        XCTAssertEqual(link.string("hex(whole)"), "78786162637878", "the argument is not written")
    }

    func testAnEmptyArrayCrosses() throws {
        let link = try Harness().context()
        let empty = SHA256.hash(data: Data()).map { String(format: "%02x", $0) }.joined()
        XCTAssertEqual(link.string("hex(linkHost.crypto.sha256(new Uint8Array(0)))"), empty)
        XCTAssertEqual(link.string("hex(linkHost.crypto.sha256(new Uint8Array(8).subarray(8)))"), empty)
    }

    /// The primitives' contract: what the script erases is in no second place. JavaScriptCore keeps
    /// an array of up to 1,000 bytes without a buffer, and moves its bytes to one when asked: the
    /// script's own `subarray` or `.buffer` asks too, so the secret here meets neither.
    func testAnArrayTheScriptZeroesLeavesNoCopyBehind() throws {
        let link = try Harness().context()
        let uses = [
            "linkHost.crypto.hmacSha256(secret, new Uint8Array(1))",
            "linkHost.crypto.aesGcmSeal(new Uint8Array(32), new Uint8Array(12), new Uint8Array(0), secret)",
        ]
        for count in [32, 1000, 1001, 4096] {
            for use in uses {
                let masked = (0..<32).map { _ in UInt8.random(in: 0...255) }
                link.run("var mask = \(masked), secret = new Uint8Array(\(count)); for (let i = 0; i < 32; i++) secret[i] = mask[i] ^ 0x5a;")
                XCTAssertGreaterThan(occurrences(masked: masked), 0, "the search sees the array")
                link.run("\(use); secret.fill(0)")
                XCTAssertEqual(occurrences(masked: masked), 0, "\(count) bytes, \(use)")
            }
        }
    }

    func testAnArrayThatCannotBeCopiedIsAFaultAndNotZeros() throws {
        let link = try Harness().context()
        link.run("Uint8Array.prototype.set = () => { throw new Error('no') }")
        link.run("var went = 'ran'; try { linkHost.crypto.sha256(new Uint8Array([1, 2, 3])) } catch { went = 'refused' }")
        XCTAssertEqual(link.string("went"), "refused")
    }

    func testWhatTheHostReturnsIsFreshMemoryTheContextCanZero() throws {
        let harness = try Harness()
        let link = harness.context()
        link.run("var first = linkHost.crypto.random(32); var second = linkHost.crypto.random(32)")
        XCTAssertEqual(link.int("first.byteOffset + second.byteOffset"), 0)
        XCTAssertTrue(link.bool("first.buffer !== second.buffer && first.buffer.byteLength === 32"))
        // The memory the host wrote is the memory the script zeroes. Asking for the buffer moves
        // nothing: the host made this array over one.
        let (pointer, before) = harness.shell.sync { [host = link.host] () -> (UInt, [UInt8]) in
            let ref = host.context!.jsGlobalContextRef
            let array = JSValueToObject(ref, host.context!.objectForKeyedSubscript("first").jsValueRef, nil)!
            let base = JSObjectGetArrayBufferBytesPtr(ref, JSObjectGetTypedArrayBuffer(ref, array, nil)!, nil)!
            return (UInt(bitPattern: base), Array(UnsafeRawBufferPointer(start: base, count: 32)))
        }
        XCTAssertNotEqual(before, [UInt8](repeating: 0, count: 32))
        link.run("first.fill(0)")
        let after = harness.shell.sync { Array(UnsafeRawBufferPointer(start: UnsafeRawPointer(bitPattern: pointer), count: 32)) }
        XCTAssertEqual(after, [UInt8](repeating: 0, count: 32))
    }

    func testAValueThatIsNoUint8ArrayThrowsAPlainError() throws {
        let link = try Harness().context()
        for call in ["sha256('abc')", "sha256([1, 2])", "sha256(new Uint16Array(2))", "sha256(new ArrayBuffer(2))", "sha256()", "random(-1)", "random(1.5)", "random('2')"] {
            XCTAssertEqual(link.string("thrown(() => linkHost.crypto.\(call))"), "Error", call)
        }
    }

    func testTextKeepsItsCodeUnits() throws {
        let link = try Harness().context()
        XCTAssertEqual(link.string("hex(linkHost.crypto.utf8Encode('a\\u0000b\\ud800c\\ufeff'))"), "610062efbfbd63efbbbf")
        XCTAssertEqual(link.string("JSON.stringify(Array.from(linkHost.crypto.utf8Decode(unhex('efbbbf610062f09f9880')), (c) => c.codePointAt(0)))"), "[65279,97,0,98,128512]")
    }

    /// Interface 3.1: a host throw that the script catches is no exit of the link.
    func testACaughtThrowDoesNotFaultTheContext() throws {
        let harness = try Harness()
        let link = harness.context()
        let faults = Recorder<Bool>()
        harness.shell.sync { [host = link.host] in host.onFault = { faults.append(true) } }
        link.run("""
        const key = new Uint8Array(32), nonce = new Uint8Array(12), off = new Uint8Array(65); off[0] = 4; off[1] = 1;
        events.push(thrown(() => linkHost.crypto.p256Agree(linkHost.crypto.p256Make().sk, off)));
        events.push(thrown(() => linkHost.crypto.aesGcmOpen(key, nonce, new Uint8Array(0), new Uint8Array(20))));
        """)
        XCTAssertEqual(link.strings("events"), ["Error", "Error"])
        XCTAssertEqual(faults.all.count, 0)
    }
}
