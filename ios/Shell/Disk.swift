// The disk of `LinkHost` (interface 3.3) over POSIX, as the old app's `StoreDisk.swift` did: one
// function for each operation of the shared stores, so that the order of the flushes and the words
// of each failure stay in the shared code.
import Darwin
import Foundation

/// Flushes a descriptor; 0, or the `errno`.
typealias DiskFlush = @Sendable (Int32) -> Int32

/// A failed call, by its `errno`.
struct DiskError: Error {
    let errno: Int32
    static var last: DiskError { DiskError(errno: Darwin.errno) }

    /// The system's name of the error, as Node's `code`.
    var code: String {
        let names: [Int32: String] = [
            EPERM: "EPERM", ENOENT: "ENOENT", EIO: "EIO", EACCES: "EACCES", EEXIST: "EEXIST", ENOTDIR: "ENOTDIR",
            EINVAL: "EINVAL", EMFILE: "EMFILE", ENOSPC: "ENOSPC", EROFS: "EROFS", EDQUOT: "EDQUOT", ELOOP: "ELOOP",
            EAGAIN: "EAGAIN", EBADF: "EBADF", EBUSY: "EBUSY", EISDIR: "EISDIR", ENAMETOOLONG: "ENAMETOOLONG",
            ENFILE: "ENFILE", ENOTEMPTY: "ENOTEMPTY",
        ]
        return names[errno] ?? "errno \(errno)"
    }
}

/// The identity of a folder's descriptor, which the store lock is kept by.
struct FolderKey: Hashable {
    let device: dev_t
    let inode: ino_t
}

/// The store locks, held in the process and not on the file (design M3): iOS ends a suspended app
/// that holds a file lock. The contexts' thread's alone.
final class StoreLocks {
    private var held: Set<FolderKey> = []
    func take(_ key: FolderKey) -> Bool { held.insert(key).inserted }
    func release(_ key: FolderKey) { held.remove(key) }
}

/// A folder opened, checked and locked.
final class HeldFolder {
    private(set) var descriptor: Int32?
    let key: FolderKey

    init(descriptor: Int32, key: FolderKey) {
        self.descriptor = descriptor
        self.key = key
    }

    func closeDescriptor() {
        if let descriptor { close(descriptor) }
        descriptor = nil // a second close would close whatever took the number since
    }
}

enum TakeOutcome {
    case ok(HeldFolder)
    case busy, notPrivate
    case notMade(DiskError), notOpened(DiskError)
}

struct Disk {
    let flush: DiskFlush

    /// libuv 1.52.1's order in `uv__fs_fsync`: the drive's cache too where the file system can.
    static let fullFlush: DiskFlush = { fd in
        if fcntl(fd, F_FULLFSYNC) == 0 { return 0 }
        if fcntl(fd, F_BARRIERFSYNC) == 0 { return 0 }
        return fsync(fd) == 0 ? 0 : Darwin.errno
    }

    /// A path with a NUL would be read as the path before it.
    private static func check(_ paths: String...) throws {
        if paths.contains(where: { $0.utf8.contains(0) }) { throw DiskError(errno: EINVAL) }
    }

    private func flushed(_ fd: Int32) throws {
        let failure = flush(fd)
        if failure != 0 { throw DiskError(errno: failure) }
    }

    /// `folder` and the parents it lacks, 0700. From the last one up, as Node's recursive `mkdirSync`
    /// goes: the sandbox may refuse a `mkdir` of a folder above the app's own before saying it is
    /// there.
    private static func makeFolders(_ folder: String) throws {
        if folder.isEmpty || folder == "/" || mkdir(folder, 0o700) == 0 { return }
        var failure = Darwin.errno
        if failure == ENOENT {
            try makeFolders((folder as NSString).deletingLastPathComponent)
            if mkdir(folder, 0o700) == 0 { return }
            failure = Darwin.errno
        }
        var info = stat()
        if stat(folder, &info) == 0 && info.st_mode & S_IFMT == S_IFDIR { return }
        throw DiskError(errno: failure)
    }

    /// Makes `folder` 0700, and its parent, when absent, and takes it: not a link, this user's, mode
    /// 0700, and held by no other. The check is made on the descriptor that holds the lock.
    func takeFolder(_ folder: String, locks: StoreLocks) -> TakeOutcome {
        do {
            try Self.check(folder)
            try Self.makeFolders((folder as NSString).deletingLastPathComponent)
            if mkdir(folder, 0o700) != 0 && Darwin.errno != EEXIST { throw DiskError.last }
        } catch {
            return .notMade(error as! DiskError)
        }
        let fd = open(folder, O_RDONLY | O_DIRECTORY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else {
            return Darwin.errno == ELOOP || Darwin.errno == ENOTDIR ? .notPrivate : .notOpened(.last)
        }
        var info = stat()
        guard fstat(fd, &info) == 0 else {
            let failure = DiskError.last
            close(fd)
            return .notOpened(failure)
        }
        let key = FolderKey(device: info.st_dev, inode: info.st_ino)
        guard locks.take(key) else {
            close(fd)
            return .busy
        }
        guard info.st_uid == getuid(), info.st_mode & 0o777 == 0o700 else {
            close(fd)
            locks.release(key)
            return .notPrivate
        }
        return .ok(HeldFolder(descriptor: fd, key: key))
    }

    func sync(_ descriptor: Int32) throws { try flushed(descriptor) }

    /// The names in `folder`; `nil` when there is none.
    func list(_ folder: String) throws -> [String]? {
        try Self.check(folder)
        guard let directory = opendir(folder) else {
            if Darwin.errno == ENOENT { return nil }
            throw DiskError.last
        }
        defer { closedir(directory) }
        var names: [String] = []
        while true {
            Darwin.errno = 0
            guard let entry = readdir(directory) else {
                if Darwin.errno != 0 { throw DiskError.last }
                return names
            }
            let name = withUnsafeBytes(of: entry.pointee.d_name) { String(decoding: $0.prefix(Int(entry.pointee.d_namlen)), as: UTF8.self) }
            if name != "." && name != ".." { names.append(name) }
        }
    }

    func exists(_ path: String) -> Bool {
        var info = stat()
        return (try? Self.check(path)) != nil && stat(path, &info) == 0
    }

    /// Whether something is at `path`, a link not followed.
    func present(_ path: String) throws -> Bool {
        try Self.check(path)
        var info = stat()
        if Darwin.lstat(path, &info) == 0 { return true }
        if Darwin.errno == ENOENT { return false }
        throw DiskError.last
    }

    enum ReadFailure: Error {
        case open(DiskError), read(DiskError)
    }

    /// The first `upTo` bytes of the file; `nil` when there is none. A symbolic link is a failure.
    func read(_ path: String, upTo: Int) throws -> [UInt8]? {
        do { try Self.check(path) } catch { throw ReadFailure.open(error as! DiskError) }
        let fd = open(path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        if fd < 0 && Darwin.errno == ENOENT { return nil }
        guard fd >= 0 else { throw ReadFailure.open(.last) }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0 else { throw ReadFailure.open(.last) }
        var bytes = [UInt8](repeating: 0, count: min(Int(info.st_size), upTo))
        var done = 0
        while done < bytes.count {
            let got = bytes.withUnsafeMutableBytes { Darwin.read(fd, $0.baseAddress! + done, $0.count - done) }
            if got < 0 && Darwin.errno == EINTR { continue }
            if got < 0 { throw ReadFailure.read(.last) }
            if got == 0 { break } // shorter than its size said
            done += got
        }
        bytes.removeLast(bytes.count - done)
        return bytes
    }

    private static func write(_ fd: Int32, _ bytes: UnsafeRawBufferPointer, at offset: off_t) throws {
        var done = 0
        while done < bytes.count {
            let wrote = pwrite(fd, bytes.baseAddress! + done, bytes.count - done, offset + off_t(done))
            if wrote < 0 && Darwin.errno == EINTR { continue }
            if wrote < 0 { throw DiskError.last }
            if wrote == 0 { throw DiskError(errno: EIO) } // no progress
            done += wrote
        }
    }

    /// The POSIX error under a Foundation one.
    private static func posix(_ error: Error) -> DiskError {
        let under = (error as NSError).userInfo[NSUnderlyingErrorKey] as? NSError
        return DiskError(errno: under?.domain == NSPOSIXErrorDomain ? Int32(under!.code) : EIO)
    }

    /// The whole file replaced, under `<path>.tmp`, renamed. With `durable`, the file and then its
    /// folder are flushed; `false` when the file is in place and the folder's flush failed. A failure
    /// leaves `path` as it was and no temporary.
    func writeAtomic(_ path: String, _ bytes: UnsafeRawBufferPointer, durable: Bool, protected: Bool, excluded: Bool) throws -> Bool {
        try Self.check(path)
        let temporary = path + ".tmp"
        unlink(temporary)
        let fd = open(temporary, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw DiskError.last }
        do {
            defer { close(fd) }
            // Both before the content: the renamed file keeps its own class, and a write the app is
            // ended in leaves the temporary.
            if protected {
                do { try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: temporary) } catch { throw Self.posix(error) }
            }
            // At each write: a replaced file does not keep the mark.
            if excluded {
                var url = URL(fileURLWithPath: temporary)
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                do { try url.setResourceValues(values) } catch { throw Self.posix(error) }
            }
            try Self.write(fd, bytes, at: 0)
            if durable { try flushed(fd) }
            if rename(temporary, path) != 0 { throw DiskError.last }
        } catch {
            unlink(temporary)
            throw error
        }
        guard durable else { return true }
        let folder = open((path as NSString).deletingLastPathComponent, O_RDONLY | O_DIRECTORY | O_CLOEXEC)
        guard folder >= 0 else { return false }
        defer { close(folder) }
        return flush(folder) == 0
    }

    enum CreateFailure: Error {
        case write(DiskError), place(DiskError)
    }

    /// A new file at `path` through `temporary`, renamed with `RENAME_EXCL`, which is atomic and never
    /// puts it over another; `false` when the name is taken. The caller flushes the folder.
    func createExclusive(_ path: String, _ temporary: String, _ bytes: UnsafeRawBufferPointer) throws -> Bool {
        do { try Self.check(path, temporary) } catch { throw CreateFailure.write(error as! DiskError) }
        let fd = open(temporary, O_WRONLY | O_CREAT | O_EXCL | O_NOFOLLOW | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw CreateFailure.write(.last) } // not ours to remove
        var placed = false
        defer { if !placed { unlink(temporary) } }
        do {
            defer { close(fd) }
            try Self.write(fd, bytes, at: 0)
            try flushed(fd)
        } catch {
            throw CreateFailure.write(error as! DiskError)
        }
        if renamex_np(temporary, path, UInt32(RENAME_EXCL)) == 0 {
            placed = true
            return true
        }
        if Darwin.errno == EEXIST { return false }
        throw CreateFailure.place(.last)
    }

    enum WriteAtFailure: Error {
        case open(DiskError), write(DiskError)
    }

    /// `bytes` at `offset`, flushed; a file longer than their end is then cut to it and flushed again,
    /// as `#append` of `app/link/link-store.ts` does. `false`, and nothing written, for a file shorter
    /// than `offset`.
    func writeAt(_ path: String, _ offset: Int, _ bytes: UnsafeRawBufferPointer) throws -> Bool {
        do { try Self.check(path) } catch { throw WriteAtFailure.open(error as! DiskError) }
        let fd = open(path, O_WRONLY | O_CREAT | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC, 0o600)
        guard fd >= 0 else { throw WriteAtFailure.open(.last) }
        defer { close(fd) }
        var info = stat()
        guard fstat(fd, &info) == 0 else { throw WriteAtFailure.open(.last) }
        if info.st_size < offset { return false }
        do {
            try Self.write(fd, bytes, at: off_t(offset))
            try flushed(fd)
            let end = off_t(offset + bytes.count)
            var written = stat()
            if fstat(fd, &written) != 0 { throw DiskError.last }
            if written.st_size > end {
                if ftruncate(fd, end) != 0 { throw DiskError.last }
                try flushed(fd)
            }
        } catch {
            throw WriteAtFailure.write(error as! DiskError)
        }
        return true
    }

    /// `false` when there was none.
    func remove(_ path: String) throws -> Bool {
        try Self.check(path)
        if unlink(path) == 0 { return true }
        if Darwin.errno == ENOENT { return false }
        throw DiskError.last
    }

    /// A folder and what it holds, a link removed and not followed; nothing to do when there is none.
    func removeTree(_ path: String) throws {
        try Self.check(path)
        do { try FileManager.default.removeItem(atPath: path) } catch CocoaError.fileNoSuchFile {} catch { throw Self.posix(error) }
    }
}
