import XCTest

/// The cost of one drafts write per change (design M10), through `mainHost.disk.writeAtomic`. Run
/// with `TEST_RUNNER_PARDNER_MEASURE=1`; the figures are those of the machine that runs it.
final class MeasureTests: XCTestCase {
    func testTheCostOfADraftsWrite() throws {
        try XCTSkipUnless(ProcessInfo.processInfo.environment["PARDNER_MEASURE"] == "1", "a measurement")
        let harness = try Harness()
        let main = harness.context(.main)
        for (size, options) in [1, 20, 200].flatMap({ size in ["{ durable: false, protection: 'complete', excludeFromBackup: true }", "{ durable: false }", "{}"].map { (size, $0) } }) {
            let count = options == "{}" ? 100 : 1000
            main.run("""
            var bytes = new Uint8Array(\(size) * 1024).fill(65), took = [];
            for (let i = 0; i < \(count); i++) {
              const at = mainHost.monotonic();
              const answer = mainHost.disk.writeAtomic(dir + "/drafts.json", bytes, \(options));
              took.push(mainHost.monotonic() - at);
              if (answer.is !== "ok") throw new Error(answer.is);
            }
            took.sort((a, b) => a - b);
            var report = [took[took.length >> 1], took[Math.floor(took.length * 0.95)], took[took.length - 1]].map((t) => t.toFixed(2)).join(" / ");
            """)
            print("MEASURE drafts \(size) KB \(options) x\(count): median / p95 / max ms = \(main.string("report"))")
        }
    }
}
