import XCTest

/// `linkHost.disk` (interface 3.3): the outcomes the shared stores turn into their errors.
final class DiskTests: XCTestCase {
    private var harness: Harness!
    private var link: TestContext!

    override func setUpWithError() throws {
        harness = try Harness()
        link = harness.context()
        link.run("var disk = linkHost.disk; var p = (name) => dir + '/' + name")
    }

    override func tearDown() {
        link = nil
        harness = nil
    }

    private func mode(_ path: String) -> Int {
        var info = stat()
        return lstat(path, &info) == 0 ? Int(info.st_mode & 0o777) : -1
    }

    private func contents(_ path: String) -> String? { try? String(contentsOfFile: path, encoding: .utf8) }

    func testAFolderIsMadeOwnerOnlyAndHasOneHolder() throws {
        link.run("var first = disk.takeFolder(p('a b/é/keys'))")
        XCTAssertEqual(link.string("first.is"), "ok")
        XCTAssertEqual(mode(harness.path("a b")), 0o700)
        XCTAssertEqual(mode(harness.path("a b/é/keys")), 0o700)
        XCTAssertEqual(link.string("disk.takeFolder(p('a b/é/keys')).is"), "busy", "the same context")
        let other = harness.context()
        other.run("var disk = linkHost.disk")
        XCTAssertEqual(other.string("disk.takeFolder(\(quoted(harness.path("a b/é/keys")))).is"), "busy", "another context")
        XCTAssertEqual(link.string("first.folder.sync().is"), "ok")
        link.run("first.folder.release(); first.folder.release()")
        XCTAssertEqual(link.value("first.folder.sync()") as? [String: String], ["is": "failed", "code": "EBADF"])
        XCTAssertEqual(other.string("disk.takeFolder(\(quoted(harness.path("a b/é/keys")))).is"), "ok")
    }

    func testAFolderThatIsNotPrivateIsRefused() throws {
        let open = harness.path("open")
        try FileManager.default.createDirectory(atPath: open, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o755])
        XCTAssertEqual(link.string("disk.takeFolder(p('open')).is"), "not-private")
        // Refused, so not held: made private, it can be taken.
        chmod(open, 0o700)
        XCTAssertEqual(link.string("disk.takeFolder(p('open')).is"), "ok")
        try FileManager.default.createDirectory(atPath: harness.path("real"), withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
        symlink(harness.path("real"), harness.path("link"))
        XCTAssertEqual(link.string("disk.takeFolder(p('link')).is"), "not-private")
        FileManager.default.createFile(atPath: harness.path("file"), contents: Data(), attributes: [.posixPermissions: 0o700])
        XCTAssertEqual(link.string("disk.takeFolder(p('file')).is"), "not-private")
        // The codes of Node's recursive `mkdirSync`, which the Mac's `prepareStore` words.
        XCTAssertEqual(link.value("disk.takeFolder(p('file/below'))") as? [String: String], ["is": "not-made", "code": "EEXIST"])
        XCTAssertEqual(link.value("disk.takeFolder(p('file/below/it'))") as? [String: String], ["is": "not-made", "code": "ENOTDIR"])
    }

    func testListExistsAndLstat() throws {
        XCTAssertEqual(link.string("disk.list(p('none')).is"), "absent")
        mkdir(harness.path("d"), 0o700)
        XCTAssertEqual(link.value("disk.list(p('d'))") as? [String: AnyHashable], ["is": "ok", "names": [String]()])
        FileManager.default.createFile(atPath: harness.path("d/.tmp-1"), contents: Data())
        FileManager.default.createFile(atPath: harness.path("d/name é"), contents: Data())
        XCTAssertEqual(link.strings("disk.list(p('d')).names.sort()"), [".tmp-1", "name é"])
        XCTAssertEqual(link.value("disk.list(p('d/.tmp-1'))") as? [String: String], ["is": "failed", "code": "ENOTDIR"])
        symlink(harness.path("nowhere"), harness.path("dangling"))
        XCTAssertEqual(link.value("[disk.exists(p('d')), disk.exists(p('d/.tmp-1')), disk.exists(p('dangling')), disk.exists(p('none')), disk.exists(p('d/.tmp-1/x'))]") as? [Bool], [true, true, false, false, false])
        XCTAssertEqual(link.value("[disk.lstat(p('d')).is, disk.lstat(p('dangling')).is, disk.lstat(p('none')).is, disk.lstat(p('d/.tmp-1/x')).is]") as? [String], ["present", "present", "absent", "failed"])
    }

    func testReadIsBoundedAndFollowsNoLink() throws {
        try Data("content".utf8).write(to: URL(fileURLWithPath: harness.path("f")))
        link.run("var all = disk.read(p('f')), some = disk.read(p('f'), 3), more = disk.read(p('f'), 100), none = disk.read(p('f'), 0)")
        XCTAssertEqual(link.value("[all, some, more, none].map((r) => r.is + ':' + hex(r.bytes))") as? [String], ["ok:636f6e74656e74", "ok:636f6e", "ok:636f6e74656e74", "ok:"])
        XCTAssertEqual(link.value("disk.read(p('absent'))") as? [String: String], ["is": "absent"])
        symlink(harness.path("f"), harness.path("l"))
        XCTAssertEqual(link.value("disk.read(p('l'))") as? [String: String], ["is": "failed", "step": "open", "code": "ELOOP"])
        XCTAssertEqual(link.value("disk.read(dir)") as? [String: String], ["is": "failed", "step": "read", "code": "EISDIR"])
        XCTAssertEqual(link.string("hex(disk.read(p('f'), Infinity).bytes)"), "636f6e74656e74")
        for upTo in ["-1", "'Infinity'", "1.5"] {
            XCTAssertEqual(link.string("thrown(() => disk.read(p('f'), \(upTo)))"), "Error", upTo)
        }
        XCTAssertEqual(link.value("disk.read(p('f\\u0000g'))") as? [String: String], ["is": "failed", "step": "open", "code": "EINVAL"])
    }

    /// Design M10: the drafts read while the phone is locked say so.
    func testAReadOfProtectedDataSaysSo() throws {
        let path = harness.path("sealed")
        FileManager.default.createFile(atPath: path, contents: Data("x".utf8), attributes: [.posixPermissions: 0])
        XCTAssertEqual(link.string("disk.read(p('sealed')).code"), "EACCES", "a plain permission is no protection")
        harness.shell.setProtectedData(available: false)
        XCTAssertEqual(link.value("disk.read(p('sealed'))") as? [String: String], ["is": "protected"])
        XCTAssertEqual(link.value("disk.read(p('absent'))") as? [String: String], ["is": "absent"])
        harness.shell.setProtectedData(available: true)
    }

    /// A refusal is `protected` only while the data is: an `EPERM` of its own is a failure.
    func testAnEpermIsProtectedOnlyWhileTheDataIs() {
        let protected = { (errno: Int32, available: Bool) in DiskObject.isProtected(DiskError(errno: errno), dataAvailable: available) }
        XCTAssertFalse(protected(EPERM, true))
        XCTAssertTrue(protected(EPERM, false))
        XCTAssertFalse(protected(EACCES, true))
        XCTAssertTrue(protected(EACCES, false))
        XCTAssertFalse(protected(ELOOP, false), "a link is a link, locked or not")
    }

    func testWriteAtomicReplacesTheWholeFile() throws {
        XCTAssertEqual(link.value("disk.writeAtomic(p('f'), ascii('xxoldxx').subarray(2, 5))") as? [String: String], ["is": "ok"])
        XCTAssertEqual(contents(harness.path("f")), "old")
        XCTAssertEqual(mode(harness.path("f")), 0o600)
        FileManager.default.createFile(atPath: harness.path("f.tmp"), contents: Data("left over".utf8))
        XCTAssertEqual(link.string("disk.writeAtomic(p('f'), ascii('new'), {}).is"), "ok")
        XCTAssertEqual(contents(harness.path("f")), "new")
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path("f.tmp")))
        XCTAssertEqual(link.string("disk.writeAtomic(p('f'), new Uint8Array(0)).is"), "ok")
        XCTAssertEqual(contents(harness.path("f")), "")
    }

    func testAWriteThatFailsLeavesTheOldContent() throws {
        link.run("disk.writeAtomic(p('f'), ascii('old'))")
        mkdir(harness.path("f.tmp"), 0o700)
        XCTAssertEqual(link.value("disk.writeAtomic(p('f'), ascii('new'))") as? [String: String], ["is": "failed", "code": "EEXIST"])
        XCTAssertEqual(contents(harness.path("f")), "old")
        rmdir(harness.path("f.tmp"))
        XCTAssertEqual(link.value("disk.writeAtomic(p('none/f'), ascii('new'))") as? [String: String], ["is": "failed", "code": "ENOENT"])
    }

    func testTheFlushesOfADurableWriteAndOfOneThatIsNot() throws {
        let flushed = Recorder<Bool>()
        let failing = Recorder<Bool>()
        let harness = try Harness(flush: { fd in
            var info = stat()
            fstat(fd, &info)
            let folder = info.st_mode & S_IFMT == S_IFDIR
            flushed.append(folder)
            return failing.all.isEmpty ? 0 : (failing.all.last! == folder ? EIO : 0)
        })
        let link = harness.context()
        link.run("var disk = linkHost.disk; var p = (name) => dir + '/' + name")
        XCTAssertEqual(link.string("disk.writeAtomic(p('f'), ascii('one')).is"), "ok")
        XCTAssertEqual(flushed.all, [false, true], "the file, then its folder")
        XCTAssertEqual(link.string("disk.writeAtomic(p('f'), ascii('two'), { durable: false }).is"), "ok")
        XCTAssertEqual(flushed.all.count, 2)
        failing.append(true)
        XCTAssertEqual(link.value("disk.writeAtomic(p('f'), ascii('three'))") as? [String: String], ["is": "not-flushed"])
        XCTAssertEqual(contents(harness.path("f")), "three")
        failing.append(false)
        XCTAssertEqual(link.value("disk.writeAtomic(p('f'), ascii('four'))") as? [String: String], ["is": "failed", "code": "EIO"])
        XCTAssertEqual(contents(harness.path("f")), "three")
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path("f.tmp")))
        XCTAssertEqual(link.value("disk.createExclusive(p('n'), p('.tmp-n'), ascii('n'))") as? [String: String], ["is": "failed", "step": "write", "code": "EIO"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path(".tmp-n")))
    }

    /// Design M10: no backup, at each write.
    func testTheDraftsAreLeftOutOfTheBackupAtEveryWrite() throws {
        let path = harness.path("drafts.json")
        for text in ["one", "two"] {
            XCTAssertEqual(link.string("disk.writeAtomic(p('drafts.json'), ascii('\(text)'), { durable: false, excludeFromBackup: true }).is"), "ok")
            let values = try URL(fileURLWithPath: path).resourceValues(forKeys: [.isExcludedFromBackupKey])
            XCTAssertEqual(values.isExcludedFromBackup, true, text)
        }
        XCTAssertEqual(contents(path), "two")
        XCTAssertEqual(link.string("thrown(() => disk.writeAtomic(p('f'), ascii('x'), { protection: 'none' }))"), "Error")
    }

    /// Design M10: complete protection, at each write.
    func testTheDraftsHaveCompleteProtectionAtEveryWrite() throws {
        // CI's virtual machine has no data protection and refuses the class: asked of the system, not of our code.
        let probe = harness.path("probe")
        FileManager.default.createFile(atPath: probe, contents: Data())
        do { try FileManager.default.setAttributes([.protectionKey: FileProtectionType.complete], ofItemAtPath: probe) } catch {
            throw XCTSkip("this Mac refuses a protection class: \(error.localizedDescription)")
        }
        let path = harness.path("drafts.json")
        for text in ["one", "two"] {
            XCTAssertEqual(link.string("disk.writeAtomic(p('drafts.json'), ascii('\(text)'), { durable: false, protection: 'complete', excludeFromBackup: true }).is"), "ok")
            XCTAssertEqual(try FileManager.default.attributesOfItem(atPath: path)[.protectionKey] as? FileProtectionType, .complete, text)
            // The two together, as the drafts are written.
            XCTAssertEqual(try URL(fileURLWithPath: path).resourceValues(forKeys: [.isExcludedFromBackupKey]).isExcludedFromBackup, true, text)
        }
        XCTAssertEqual(contents(path), "two")
    }

    /// A write the app is ended in leaves the temporary: it is marked before it holds anything. Seen
    /// at the flush of a durable write, which follows the content.
    func testTheTemporaryIsMarkedByTheTimeItIsFlushed() throws {
        let marked = Recorder<Bool>()
        let harness = try Harness(flush: { fd in
            var path = [CChar](repeating: 0, count: Int(PATH_MAX))
            guard fcntl(fd, F_GETPATH, &path) == 0 else { return Darwin.errno }
            let file = String(decoding: path.prefix(while: { $0 != 0 }).map { UInt8(bitPattern: $0) }, as: UTF8.self)
            if file.hasSuffix(".tmp") {
                marked.append((try? URL(fileURLWithPath: file).resourceValues(forKeys: [.isExcludedFromBackupKey]))?.isExcludedFromBackup == true)
            }
            return 0
        })
        let link = harness.context()
        link.run("var disk = linkHost.disk; var p = (name) => dir + '/' + name")
        XCTAssertEqual(link.string("disk.writeAtomic(p('f'), ascii('x'), { excludeFromBackup: true }).is"), "ok")
        XCTAssertEqual(marked.all, [true])
    }

    func testCreateExclusiveNeverReplaces() throws {
        link.run("var create = (text) => disk.createExclusive(p('k.sign'), p('.tmp-1'), ascii(text))")
        XCTAssertEqual(link.value("create('first')") as? [String: String], ["is": "ok"])
        XCTAssertEqual(link.value("create('second')") as? [String: String], ["is": "exists"])
        XCTAssertEqual(contents(harness.path("k.sign")), "first")
        XCTAssertEqual(mode(harness.path("k.sign")), 0o600)
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path(".tmp-1")))
        // A temporary that is there is not ours to remove.
        FileManager.default.createFile(atPath: harness.path(".tmp-2"), contents: Data("theirs".utf8))
        XCTAssertEqual(link.value("disk.createExclusive(p('k2'), p('.tmp-2'), ascii('x'))") as? [String: String], ["is": "failed", "step": "write", "code": "EEXIST"])
        XCTAssertEqual(contents(harness.path(".tmp-2")), "theirs")
        XCTAssertEqual(link.value("disk.createExclusive(p('none/k'), p('.tmp-3'), ascii('x'))") as? [String: String], ["is": "failed", "step": "place", "code": "ENOENT"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path(".tmp-3")))
        // Whatever holds the name stays: a link that leads nowhere, an empty folder.
        symlink(harness.path("nowhere"), harness.path("dangling"))
        mkdir(harness.path("empty"), 0o700)
        for name in ["dangling", "empty"] {
            XCTAssertEqual(link.value("disk.createExclusive(p('\(name)'), p('.tmp-4'), ascii('x'))") as? [String: String], ["is": "exists"], name)
            XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path(".tmp-4")), name)
        }
        XCTAssertEqual(try FileManager.default.destinationOfSymbolicLink(atPath: harness.path("dangling")), harness.path("nowhere"))
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path("nowhere")))
        XCTAssertEqual(mode(harness.path("empty")), 0o700)
    }

    func testWriteAtCutsTheFileAtTheEndOfItsBytes() throws {
        XCTAssertEqual(link.value("disk.writeAt(p('r'), 0, ascii('0123456789'))") as? [String: String], ["is": "ok"])
        XCTAssertEqual(mode(harness.path("r")), 0o600)
        XCTAssertEqual(link.string("disk.writeAt(p('r'), 2, ascii('..ab..').subarray(2, 4)).is"), "ok")
        XCTAssertEqual(contents(harness.path("r")), "01ab")
        XCTAssertEqual(link.value("disk.writeAt(p('r'), 5, ascii('z'))") as? [String: String], ["is": "past-end"])
        XCTAssertEqual(contents(harness.path("r")), "01ab")
        XCTAssertEqual(link.string("disk.writeAt(p('r'), 4, ascii('cd')).is"), "ok")
        XCTAssertEqual(contents(harness.path("r")), "01abcd")
        XCTAssertEqual(link.string("disk.writeAt(p('r'), 1, new Uint8Array(0)).is"), "ok")
        XCTAssertEqual(contents(harness.path("r")), "0")
        symlink(harness.path("r"), harness.path("l"))
        XCTAssertEqual(link.value("disk.writeAt(p('l'), 0, ascii('z'))") as? [String: String], ["is": "failed", "step": "open", "code": "ELOOP"])
        for offset in ["-1", "0.5", "NaN"] {
            XCTAssertEqual(link.string("thrown(() => disk.writeAt(p('r'), \(offset), ascii('z')))"), "Error", offset)
        }
    }

    /// As `#append` of `app/link/link-store.ts`: the cut and its flush only for a file that is longer
    /// than the new end.
    func testWriteAtFlushesAgainOnlyWhenItCuts() throws {
        let flushed = Recorder<Bool>()
        let harness = try Harness(flush: { _ in
            flushed.append(true)
            return 0
        })
        let link = harness.context()
        link.run("var at = (offset, text) => linkHost.disk.writeAt(dir + '/r', offset, ascii(text)).is")
        let flushes = { (call: String) -> Int in
            let before = flushed.all.count
            XCTAssertEqual(link.string(call), "ok", call)
            return flushed.all.count - before
        }
        XCTAssertEqual(flushes("at(0, '0123')"), 1, "a new file")
        XCTAssertEqual(flushes("at(4, '45')"), 1, "an append")
        XCTAssertEqual(flushes("at(2, 'abcd')"), 1, "over the tail, to the same end")
        XCTAssertEqual(flushes("at(1, 'x')"), 2, "a cut")
        XCTAssertEqual(contents(harness.path("r")), "0x")
    }

    func testRemoveAndRemoveTree() throws {
        FileManager.default.createFile(atPath: harness.path("f"), contents: Data())
        XCTAssertEqual(link.value("[disk.remove(p('f')).is, disk.remove(p('f')).is]") as? [String], ["ok", "absent"])
        mkdir(harness.path("kept"), 0o700)
        FileManager.default.createFile(atPath: harness.path("kept/file"), contents: Data())
        mkdir(harness.path("tree"), 0o700)
        mkdir(harness.path("tree/sub"), 0o700)
        FileManager.default.createFile(atPath: harness.path("tree/sub/file"), contents: Data(), attributes: [.posixPermissions: 0o400])
        symlink(harness.path("kept"), harness.path("tree/sub/link"))
        XCTAssertEqual(link.string("disk.removeTree(p('tree')).is"), "ok")
        XCTAssertFalse(FileManager.default.fileExists(atPath: harness.path("tree")))
        XCTAssertTrue(FileManager.default.fileExists(atPath: harness.path("kept/file")))
        symlink(harness.path("kept"), harness.path("top"))
        XCTAssertEqual(link.string("disk.removeTree(p('top')).is"), "ok")
        XCTAssertTrue(FileManager.default.fileExists(atPath: harness.path("kept/file")))
        XCTAssertFalse(link.bool("disk.lstat(p('top')).is === 'present'"))
        XCTAssertEqual(link.string("disk.removeTree(p('absent')).is"), "ok")
        XCTAssertEqual(link.value("disk.remove(p('kept'))") as? [String: String], ["is": "failed", "code": "EPERM"])
    }
}
