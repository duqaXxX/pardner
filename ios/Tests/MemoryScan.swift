import Darwin

/// How often a pattern of bytes is in the memory this process can write. It is given XOR 0x5a, so
/// that the search holds no copy of what it looks for. Each page, paged out ones included, is read
/// through the kernel, which answers an error for one that another thread unmapped, into the second
/// page of a buffer that the search leaves out. Its first page ends with the bytes before, so that a
/// match across two pages is found.
func occurrences(masked: [UInt8]) -> Int {
    let page = Int(getpagesize())
    let buffer = UnsafeMutableRawPointer.allocate(byteCount: 2 * page, alignment: page)
    defer {
        _ = memset_s(buffer, 2 * page, 0, 2 * page)
        buffer.deallocate()
    }
    let into = buffer + page
    let own = mach_vm_address_t(UInt(bitPattern: buffer))
    let kept = masked.count - 1
    var carried = 0
    var next: mach_vm_address_t = 0
    var found = 0
    var address: mach_vm_address_t = 0
    while true {
        var size: mach_vm_size_t = 0
        var info = vm_region_basic_info_data_64_t()
        var count = mach_msg_type_number_t(MemoryLayout<vm_region_basic_info_data_64_t>.size / 4)
        var name: mach_port_t = 0
        let answer = withUnsafeMutablePointer(to: &info) {
            $0.withMemoryRebound(to: Int32.self, capacity: Int(count)) {
                mach_vm_region(mach_task_self_, &address, &size, VM_REGION_BASIC_INFO_64, $0, &count, &name)
            }
        }
        if answer != KERN_SUCCESS { return found }
        if info.protection & VM_PROT_READ != 0 && info.protection & VM_PROT_WRITE != 0 && size < 4 << 30 {
            for at in stride(from: address, to: address + size, by: page) where at < own || at >= own + mach_vm_address_t(2 * page) {
                var disposition: Int32 = 0, references: Int32 = 0
                guard mach_vm_page_query(mach_task_self_, at, &disposition, &references) == KERN_SUCCESS,
                      disposition & (VM_PAGE_QUERY_PAGE_PRESENT | VM_PAGE_QUERY_PAGE_PAGED_OUT) != 0 else { continue }
                var read: mach_vm_size_t = 0
                guard mach_vm_read_overwrite(mach_task_self_, at, mach_vm_size_t(page), mach_vm_address_t(UInt(bitPattern: into)), &read) == KERN_SUCCESS else { continue }
                if at != next { carried = 0 }
                var from = into - carried
                let end = into + Int(read) - kept
                while from < end, let hit = memchr(from, Int32(masked[0] ^ 0x5a), end - from) {
                    var matched = 1
                    while matched < masked.count && hit.load(fromByteOffset: matched, as: UInt8.self) ^ 0x5a == masked[matched] { matched += 1 }
                    if matched == masked.count { found += 1 }
                    from = hit + 1
                }
                memmove(into - kept, into + Int(read) - kept, kept)
                carried = kept
                next = at + mach_vm_address_t(page)
            }
        }
        address += size
    }
}
