import CryptoKit
import JavaScriptCore
import XCTest

/// The typed-array bridge (design M2, interface R5 and R6): what crosses, and as what.
final class BridgeTests: XCTestCase {
    func testAViewCrossesAsItsOwnBytesAlone() throws {
        let link = try Harness().context()
        link.run("var whole = ascii('xxabcxx'); var view = whole.subarray(2, 5)")
        let abc = sha256Hex(Data("abc".utf8))
        XCTAssertEqual(link.string("hex(linkHost.crypto.sha256(view))"), abc)
        XCTAssertEqual(link.string("hex(whole)"), "78786162637878", "the argument is not written")
    }

    func testAnEmptyArrayCrosses() throws {
        let link = try Harness().context()
        let empty = sha256Hex(Data())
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

    func testALargeArrayIsReadWhereItIsAndASmallOneFromACopy() throws {
        let context = try XCTUnwrap(JSContext())
        let values = Values(context: context)
        defer { values.erase() }
        context.evaluateScript("var whole = new Uint8Array(200000).map((_, i) => i % 251)")
        let whole = address(of: "whole", context)
        for (from, count) in [(0, 65_536), (3, 100_000), (100_000, 100_000)] {
            let view = try values.borrow(XCTUnwrap(context.evaluateScript("whole.subarray(\(from), \(from + count))")))
            XCTAssertEqual(view.baseAddress.map { UInt(bitPattern: $0) }, whole + UInt(from), "\(count) at \(from)")
            XCTAssertEqual(Array(view), (from..<from + count).map { UInt8($0 % 251) })
        }
        let small = try values.borrow(XCTUnwrap(context.evaluateScript("whole.subarray(3, 3 + 65535)")))
        XCTAssertNotEqual(small.baseAddress.map { UInt(bitPattern: $0) }, whole + 3)
        XCTAssertEqual(Array(small), (3..<65_538).map { UInt8($0 % 251) })
        XCTAssertThrowsError(try values.borrow(XCTUnwrap(context.evaluateScript("new Uint16Array(65536)"))))
    }

    func testArraysAreCarriedOutOfOneContextAndAdoptedByAnother() throws {
        let (from, to) = (try XCTUnwrap(JSContext()), try XCTUnwrap(JSContext()))
        let source = Values(context: from)
        defer { source.erase() }
        from.evaluateScript("var whole = new Uint8Array(100010).map((_, i) => i % 251), small = new Uint8Array([7, 8])")
        let carried = try source.carried(XCTUnwrap(from.evaluateScript("[whole.subarray(5, 100005), small]")))
        XCTAssertEqual(carried.map(\.count), [100_000, 2])
        // Copied before the call returns: what the source writes after does not reach it.
        from.evaluateScript("whole.fill(0); small.fill(0)")
        let memory = carried.map { $0.base.map { UInt(bitPattern: $0) } }
        to.setObject(Values(context: to).adopt(carried), forKeyedSubscript: "got" as NSString)
        XCTAssertEqual(to.evaluateScript("got.length === 2 && got.every((b) => b instanceof Uint8Array && b.byteOffset === 0)")?.toBool(), true)
        XCTAssertEqual(to.evaluateScript("got[0].length === 100000 && got[0].every((x, i) => x === (i + 5) % 251)")?.toBool(), true)
        XCTAssertEqual(to.evaluateScript("got[1].join()")?.toString(), "7,8")
        // The context views the carried memory itself, and owns it now.
        XCTAssertEqual(address(of: "got[0]", to), memory[0])
        XCTAssertTrue(carried.allSatisfy { $0.base == nil })

        XCTAssertEqual(try source.carried(source.undefined).count, 0)
        XCTAssertEqual(try source.carried(XCTUnwrap(from.evaluateScript("[]"))).count, 0)
        XCTAssertThrowsError(try source.carried(XCTUnwrap(from.evaluateScript("['text']"))))
        XCTAssertNil(Carried(count: 0))
    }

    /// The seal, the open and the hash of a large view read it in place: what they give is CryptoKit's.
    func testALargeViewIsSealedOpenedAndHashedAsItsOwnBytes() throws {
        let link = try Harness().context()
        link.run("""
        var c = linkHost.crypto, key = new Uint8Array(32).fill(1), nonce = new Uint8Array(12).fill(2), aad = new Uint8Array([3]);
        var whole = new Uint8Array(150000).map((_, i) => i % 251), view = whole.subarray(7, 7 + 100000);
        var sealed = c.aesGcmSeal(key, nonce, aad, view);
        var around = new Uint8Array(sealed.length + 9); around.set(sealed, 9);
        var opened = c.aesGcmOpen(key, nonce, aad, around.subarray(9));
        """)
        let plain = Data((7..<100_007).map { UInt8($0 % 251) })
        let box = try AES.GCM.seal(plain, using: SymmetricKey(data: Data(repeating: 1, count: 32)),
                                   nonce: AES.GCM.Nonce(data: Data(repeating: 2, count: 12)), authenticating: Data([3]))
        XCTAssertEqual(link.int("sealed.length"), 100_016)
        XCTAssertEqual(link.string("hex(c.sha256(sealed))"), sha256Hex(box.ciphertext + box.tag))
        XCTAssertEqual(link.string("hex(c.sha256(view))"), sha256Hex(plain))
        XCTAssertEqual(link.string("hex(c.sha256(opened))"), sha256Hex(plain))
        XCTAssertTrue(link.bool("whole.every((x, i) => x === i % 251)"), "the argument is not written")
    }

    func testArraysCrossToTheLinkAndBackBesideTheText() throws {
        // It listens a turn late: what was posted meanwhile is held with its arrays.
        let echo = """
        linkHost.timer(1, () => linkHost.port.listen((text, beside) => linkHost.port.post(text + " " + beside.length, beside)));
        """
        let main = try Harness(scripts: ShellScripts(main: "", link: echo)).context(.main)
        main.run("""
        var got = [];
        const fork = mainHost.forkLink({ message: (text, beside) => got.push([text, beside]), exit: () => got.push("exit") });
        const whole = new Uint8Array(70010).map((_, i) => i % 251);
        fork.post("first", [whole.subarray(10), new Uint8Array([9])]);
        fork.post("second");
        whole.fill(0);
        """)
        main.until("got.length === 2")
        XCTAssertEqual(main.strings("got.map((one) => one[0])"), ["first 2", "second 0"])
        XCTAssertTrue(main.bool("got[0][1][0].length === 70000 && got[0][1][0].every((x, i) => x === (i + 10) % 251) && got[0][1][1].join() === '9'"))
        XCTAssertEqual(main.int("got[1][1].length"), 0)
    }

    private func address(of expression: String, _ context: JSContext) -> UInt {
        let ref = context.jsGlobalContextRef
        let array = JSValueToObject(ref, context.evaluateScript(expression).jsValueRef, nil)!
        return UInt(bitPattern: JSObjectGetTypedArrayBytesPtr(ref, array, nil)!) + UInt(JSObjectGetTypedArrayByteOffset(ref, array, nil))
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
