import Foundation
import JavaScriptCore

/// `disk` of `LinkHost`, and the three operations of it `MainHost` has.
enum DiskObject {
    static func make(_ values: Values, _ host: ContextHost) -> JSValue {
        let disk = Disk(flush: host.shell.seams.flush)
        let object = values.object()

        /// Arguments are read first, so that a wrong type throws; an ended context does nothing and
        /// answers its failure.
        func method(_ name: String, step: String? = nil, _ body: @escaping (Values, Arguments, ContextHost?) throws -> JSValue) {
            values.method(object, name) { [weak host] v, a in
                do {
                    return try body(v, a, host?.live)
                } catch Ended.context {
                    return failed(v, "ENDED", step: step)
                } catch let failure as DiskError {
                    return failed(v, failure.code, step: step)
                }
            }
        }
        func running(_ host: ContextHost?) throws -> ContextHost {
            guard let host else { throw Ended.context }
            return host
        }

        values.method(object, "takeFolder") { [weak host] v, a in
            let path = try v.string(a[0])
            guard let host = host?.live else { return v.outcome("not-opened", [("code", v.text("ENDED"))]) }
            switch disk.takeFolder(path, locks: host.shell.locks) {
            case .ok(let folder):
                let id = host.nextId()
                host.folders[id] = folder
                return v.outcome("ok", [("folder", handle(v, host, disk, id))])
            case .busy: return v.outcome("busy")
            case .notPrivate: return v.outcome("not-private")
            case .notMade(let failure): return v.outcome("not-made", [("code", v.text(failure.code))])
            case .notOpened(let failure): return v.outcome("not-opened", [("code", v.text(failure.code))])
            }
        }
        method("list") { v, a, host in
            let path = try v.string(a[0])
            _ = try running(host)
            guard let names = try disk.list(path) else { return v.outcome("absent") }
            let list = JSValue(newArrayIn: v.context)!
            for (index, name) in names.enumerated() { list.setValue(v.text(name), at: index) }
            return v.outcome("ok", [("names", list)])
        }
        values.method(object, "exists") { [weak host] v, a in
            let path = try v.string(a[0])
            return v.bool(host?.live != nil && disk.exists(path))
        }
        method("lstat") { v, a, host in
            let path = try v.string(a[0])
            _ = try running(host)
            return v.outcome(try disk.present(path) ? "present" : "absent")
        }
        method("read", step: "open") { v, a, host in
            let path = try v.string(a[0])
            let upTo = a[1].isUndefined || (a[1].isNumber && a[1].toDouble() == .infinity) ? Int.max : try v.count(a[1])
            let host = try running(host)
            do {
                guard var bytes = try disk.read(path, upTo: upTo) else { return v.outcome("absent") }
                defer { bytes.resetBytes() }
                return try v.outcome("ok", [("bytes", v.bytes(bytes))])
            } catch Disk.ReadFailure.open(let failure) {
                return refused(v, failure, step: "open", host)
            } catch Disk.ReadFailure.read(let failure) {
                return refused(v, failure, step: "read", host)
            }
        }
        method("writeAtomic") { v, a, host in
            let path = try v.string(a[0])
            let bytes = try v.view(a[1])
            var (durable, protected, excluded) = (true, false, false)
            if !a[2].isUndefined {
                let options = try v.record(a[2])
                let flag = { (name: String, otherwise: Bool) throws -> Bool in
                    let value = options.forProperty(name)!
                    if value.isUndefined { return otherwise }
                    guard value.isBoolean else { throw HostFault("\(name) is not a boolean") }
                    return value.toBool()
                }
                durable = try flag("durable", true)
                excluded = try flag("excludeFromBackup", false)
                let class_ = options.forProperty("protection")!
                if !class_.isUndefined {
                    guard try v.string(class_) == "complete" else { throw HostFault("a protection other than complete") }
                    protected = true
                }
            }
            _ = try running(host)
            let flushed = try disk.writeAtomic(path, bytes, durable: durable, protected: protected, excluded: excluded)
            return v.outcome(flushed ? "ok" : "not-flushed")
        }
        method("createExclusive", step: "write") { v, a, host in
            let (path, temporary, bytes) = (try v.string(a[0]), try v.string(a[1]), try v.view(a[2]))
            _ = try running(host)
            do {
                return v.outcome(try disk.createExclusive(path, temporary, bytes) ? "ok" : "exists")
            } catch Disk.CreateFailure.write(let failure) {
                return failed(v, failure.code, step: "write")
            } catch Disk.CreateFailure.place(let failure) {
                return failed(v, failure.code, step: "place")
            }
        }
        method("writeAt", step: "open") { v, a, host in
            let (path, offset, bytes) = (try v.string(a[0]), try v.count(a[1]), try v.view(a[2]))
            _ = try running(host)
            do {
                return v.outcome(try disk.writeAt(path, offset, bytes) ? "ok" : "past-end")
            } catch Disk.WriteAtFailure.open(let failure) {
                return failed(v, failure.code, step: "open")
            } catch Disk.WriteAtFailure.write(let failure) {
                return failed(v, failure.code, step: "write")
            }
        }
        method("remove") { v, a, host in
            let path = try v.string(a[0])
            _ = try running(host)
            return v.outcome(try disk.remove(path) ? "ok" : "absent")
        }
        method("removeTree") { v, a, host in
            let path = try v.string(a[0])
            _ = try running(host)
            try disk.removeTree(path)
            return v.outcome("ok")
        }
        return object
    }

    private enum Ended: Error { case context }

    private static func failed(_ values: Values, _ code: String, step: String?) -> JSValue {
        values.outcome("failed", (step.map { [("step", values.text($0))] } ?? []) + [("code", values.text(code))])
    }

    private static func refused(_ values: Values, _ failure: DiskError, step: String, _ host: ContextHost) -> JSValue {
        isProtected(failure, dataAvailable: host.shell.protectedDataAvailable) ? values.outcome("protected") : failed(values, failure.code, step: step)
    }

    /// Whether a refused read is one of a locked phone (design M10). The `errno` iOS gives is
    /// unverified (expected `EPERM`), so while protected data is unavailable any refusal of a file
    /// that is there counts. While it is available none does, an `EPERM` included. The shell's flag
    /// reads unavailable from before the files lock until after they open: iOS tells the app
    /// shortly before it locks them, and after it has opened them.
    static func isProtected(_ failure: DiskError, dataAvailable: Bool) -> Bool {
        !dataAvailable && ![ELOOP, EISDIR, ENOTDIR, EINVAL].contains(failure.errno)
    }

    /// The `HeldFolder` a `takeFolder` answers.
    private static func handle(_ values: Values, _ host: ContextHost, _ disk: Disk, _ id: Int) -> JSValue {
        let handle = values.object()
        values.method(handle, "sync") { [weak host] v, _ in
            guard let host = host?.live else { return failed(v, "ENDED", step: nil) }
            guard let descriptor = host.folders[id]?.descriptor else { return failed(v, "EBADF", step: nil) }
            do { try disk.sync(descriptor) } catch { return failed(v, (error as! DiskError).code, step: nil) }
            return v.outcome("ok")
        }
        values.method(handle, "release") { [weak host] v, _ in
            if let host = host?.live, let folder = host.folders.removeValue(forKey: id) {
                folder.closeDescriptor()
                host.shell.locks.release(folder.key)
            }
            return v.undefined
        }
        return handle
    }
}

private extension [UInt8] {
    mutating func resetBytes() {
        withUnsafeMutableBytes { _ = memset_s($0.baseAddress, $0.count, 0, $0.count) }
    }
}
