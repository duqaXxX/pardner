import Foundation
import JavaScriptCore

/// The least length of an array that is large, as `BESIDE` of `app/codec.ts`: its bytes are read
/// where they are, and they cross between contexts beside a message's text.
private let large = 65_536

/// Bytes on their way into a context, from another one or from the page: memory of the host's own,
/// freed here unless a context adopts it, which then views it as it is and frees it with its array.
final class Carried: @unchecked Sendable {
    let count: Int
    private(set) var base: UnsafeMutableRawPointer?

    init?(count: Int) {
        guard count > 0, let base = malloc(count) else { return nil }
        self.count = count
        self.base = base
    }

    /// The memory, whose owner the caller becomes; `nil` once taken.
    func take() -> UnsafeMutableRawPointer? {
        defer { base = nil }
        return base
    }

    deinit { if let base { free(base) } }
}

/// A programmer error of a host method (interface R4): it reaches the script as a plain `Error`.
struct HostFault: Error {
    let message: String
    init(_ message: String) { self.message = message }
}

/// The values of one context, for one call. Bytes cross as `Uint8Array` through the C typed-array
/// functions: the Objective-C bridge would turn them into dictionaries or `NSData`.
struct Values {
    let context: JSContext
    private var ref: JSContextRef { context.jsGlobalContextRef }
    private let copies = Copies()

    /// The copies `view` made, each an array of the host's own with its memory.
    private final class Copies {
        var held: [(array: JSValue, bytes: UnsafeMutableRawBufferPointer)] = []
    }

    /// Where an empty view points: CryptoKit of iOS 26.0 traps on an AES-GCM seal or open whose text
    /// or authenticated data is empty and has no address. Never read or written.
    private nonisolated(unsafe) static let nothing = UnsafeRawPointer(UnsafeMutableRawPointer.allocate(byteCount: 1, alignment: 1))

    init(context: JSContext) { self.context = context }

    var undefined: JSValue { JSValue(undefinedIn: context) }
    func bool(_ value: Bool) -> JSValue { JSValue(bool: value, in: context) }
    func number(_ value: Double) -> JSValue { JSValue(double: value, in: context) }

    /// A `Uint8Array` as an object, with the length of the bytes it views.
    private func bytes(_ value: JSValue) throws -> (array: JSObjectRef, count: Int) {
        guard JSValueGetTypedArrayType(ref, value.jsValueRef, nil) == kJSTypedArrayTypeUint8Array,
              let array = JSValueToObject(ref, value.jsValueRef, nil)
        else { throw HostFault("not a Uint8Array") }
        return (array, JSObjectGetTypedArrayByteLength(ref, array, nil))
    }

    /// The bytes a `Uint8Array` views, at its offset, in a copy of the host's own: valid until the
    /// host method returns, when it is erased, so never kept (R5).
    ///
    /// The script's array is never asked for its buffer, which is what every C function that gives
    /// its bytes does: JavaScriptCore then moves a small array's bytes into a new buffer and leaves
    /// the old storage, which the script's `fill(0)` no longer reaches. So an array made here is
    /// filled by the context's own `set`, and its memory is read.
    ///
    /// For `function`'s block alone, whose end erases. A `deinit` could not: Swift may release a
    /// `Values` before its caller is done with the pointer.
    func view(_ value: JSValue) throws -> UnsafeRawBufferPointer {
        let (_, count) = try bytes(value)
        guard count > 0 else { return UnsafeRawBufferPointer(start: Self.nothing, count: 0) }
        let copy = try make(count)
        copies.held.append(copy)
        try fill(copy.array, with: value)
        return UnsafeRawBufferPointer(copy.bytes)
    }

    /// A large array's bytes where they are, at its offset, for a method that only reads them: no
    /// copy. A smaller one is copied as `view` does, so that what the script erases stays in one place.
    ///
    /// The pointer is temporary (`JSTypedArray.h`): nothing calls JavaScriptCore while it is in use.
    func borrow(_ value: JSValue) throws -> UnsafeRawBufferPointer {
        let (array, count) = try bytes(value)
        guard count >= large else { return try view(value) }
        // The offset first: the pointer, asked last, is the buffer's start and not the view's.
        let offset = JSObjectGetTypedArrayByteOffset(ref, array, nil)
        guard let base = JSObjectGetTypedArrayBytesPtr(ref, array, nil) else { throw HostFault("out of memory") }
        return UnsafeRawBufferPointer(start: base + offset, count: count)
    }

    /// Copies of the arrays of bytes beside a message, out of this context; none for `undefined`.
    func carried(_ value: JSValue) throws -> [Carried] {
        if value.isUndefined { return [] }
        let length = try count(record(value).forProperty("length"))
        return try (0..<length).map { at in
            let from = try borrow(value.atIndex(at))
            guard let carried = Carried(count: from.count), let base = carried.base else { throw HostFault("out of memory") }
            base.copyMemory(from: from.baseAddress!, byteCount: from.count)
            return carried
        }
    }

    /// The carried arrays as an array of this context's `Uint8Array`s over their own memory, which
    /// this context then owns.
    func adopt(_ carried: [Carried]) -> JSValue {
        let list = JSValue(newArrayIn: context)!
        for (at, one) in carried.enumerated() {
            guard let base = one.take() else { continue }
            // A refusal calls the deallocator too (`JSTypedArray.h`): the memory is not ours either way.
            if let array = JSObjectMakeTypedArrayWithBytesNoCopy(ref, kJSTypedArrayTypeUint8Array, base, one.count, { bytes, _ in free(bytes) }, nil, nil) {
                list.setValue(JSValue(jsValueRef: array, in: context), at: at)
            }
        }
        return list
    }

    /// Sets `copy` to `source` by the context's own `set`, through the C API so that a `set` that
    /// throws is a fault here: a call that went on would read the copy's zeros.
    private func fill(_ copy: JSValue, with source: JSValue) throws {
        let name = JSStringCreateWithUTF8CString("set")
        defer { JSStringRelease(name) }
        var thrown: JSValueRef?
        let target = JSValueToObject(ref, copy.jsValueRef, &thrown)
        let set = JSValueToObject(ref, JSObjectGetProperty(ref, target, name, &thrown), &thrown)
        if thrown == nil, let set, JSObjectIsFunction(ref, set) {
            var argument: JSValueRef? = source.jsValueRef
            JSObjectCallAsFunction(ref, set, target, 1, &argument, &thrown)
            if thrown == nil { return }
        }
        throw HostFault("the bytes could not be read")
    }

    /// Erases every copy `view` made: the end of the call.
    func erase() {
        for copy in copies.held { _ = memset_s(copy.bytes.baseAddress, copy.bytes.count, 0, copy.bytes.count) }
        copies.held = []
    }

    /// A new `Uint8Array` of `count` bytes over a buffer of its own, and that buffer's memory.
    private func make(_ count: Int) throws -> (array: JSValue, bytes: UnsafeMutableRawBufferPointer) {
        guard let array = JSObjectMakeTypedArray(ref, kJSTypedArrayTypeUint8Array, count, nil) else { throw HostFault("out of memory") }
        var base: UnsafeMutableRawPointer?
        if count > 0 {
            guard let buffer = JSObjectGetTypedArrayBuffer(ref, array, nil), let bytes = JSObjectGetArrayBufferBytesPtr(ref, buffer, nil)
            else { throw HostFault("out of memory") }
            base = bytes
        }
        return (JSValue(jsValueRef: array, in: context), UnsafeMutableRawBufferPointer(start: base, count: count))
    }

    /// A new `Uint8Array` of `count` bytes in the context's own memory, which the script can zero
    /// (R6), filled by `fill`.
    func array(_ count: Int, _ fill: (UnsafeMutableRawBufferPointer) throws -> Void) throws -> JSValue {
        let made = try make(count)
        if count > 0 { try fill(made.bytes) }
        return made.array
    }

    /// A new `Uint8Array` holding `source`, copied straight into the context's memory.
    func bytes(_ source: some ContiguousBytes) throws -> JSValue {
        try source.withUnsafeBytes { from in
            try array(from.count) { $0.copyMemory(from: from) }
        }
    }

    /// A JavaScript string's text; a lone surrogate reads as U+FFFD. Not `toString()`, which would
    /// turn a missing argument into "undefined".
    func string(_ value: JSValue) throws -> String {
        guard value.isString, let text = JSValueToStringCopy(ref, value.jsValueRef, nil) else { throw HostFault("not a string") }
        defer { JSStringRelease(text) }
        return String(decoding: UnsafeBufferPointer(start: JSStringGetCharactersPtr(text), count: JSStringGetLength(text)), as: UTF16.self)
    }

    /// `text` with every code unit, a NUL and a byte order mark included.
    func text(_ text: String) -> JSValue {
        let units = Array(text.utf16)
        let string = units.withUnsafeBufferPointer { JSStringCreateWithCharacters($0.baseAddress, $0.count) }
        defer { JSStringRelease(string) }
        return JSValue(jsValueRef: JSValueMakeString(ref, string), in: context)
    }

    func double(_ value: JSValue) throws -> Double {
        guard value.isNumber else { throw HostFault("not a number") }
        return value.toDouble()
    }

    /// A whole number from 0 up to what a `Uint8Array` or a file may reach.
    func count(_ value: JSValue) throws -> Int {
        let number = try double(value)
        guard number >= 0, number <= 9_007_199_254_740_991, number == number.rounded() else { throw HostFault("not a count") }
        return Int(number)
    }

    func function(_ value: JSValue) throws -> JSValue {
        guard value.isObject, let object = JSValueToObject(ref, value.jsValueRef, nil), JSObjectIsFunction(ref, object)
        else { throw HostFault("not a function") }
        return value
    }

    func record(_ value: JSValue) throws -> JSValue {
        guard value.isObject else { throw HostFault("not an object") }
        return value
    }

    func object(_ fields: [(String, JSValue)] = []) -> JSValue {
        let object = JSValue(newObjectIn: context)!
        for (name, value) in fields { object.setValue(value, forProperty: name) }
        return object
    }

    /// `{ is: <kind>, ... }`, the shape of every outcome.
    func outcome(_ kind: String, _ fields: [(String, JSValue)] = []) -> JSValue {
        object([("is", text(kind))] + fields)
    }

    /// Defines `object[name]` as a function running `body` on its arguments. The block captures no
    /// context: a `JSValue` or a `JSContext` held by an exported block is a retain cycle.
    func method(_ object: JSValue, _ name: String, _ body: @escaping (Values, Arguments) throws -> JSValue) {
        object.setValue(function(body), forProperty: name)
    }

    func function(_ body: @escaping (Values, Arguments) throws -> JSValue) -> JSValue {
        let block: @convention(block) () -> JSValue = {
            let values = Values(context: JSContext.current())
            defer { values.erase() }
            do {
                return try body(values, Arguments(all: JSContext.currentArguments() as? [JSValue] ?? [], missing: values.undefined))
            } catch {
                // A CryptoKit error's description holds no input; only the fault's own words go up.
                values.context.exception = JSValue(newErrorFromMessage: (error as? HostFault)?.message ?? "the operation failed", in: values.context)
                return values.undefined
            }
        }
        return JSValue(object: block, in: context)
    }
}

/// A host method's arguments; one not given is `undefined`.
struct Arguments {
    let all: [JSValue]
    let missing: JSValue
    subscript(index: Int) -> JSValue { index < all.count ? all[index] : missing }
}
