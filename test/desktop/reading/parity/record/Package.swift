// swift-tools-version: 6.0
// The recorder of the reading model's parity oracle (R2 trial plan, 1): it folds every case of `../cases/` with the frozen Swift app's
// `ReadingModel` and writes what it holds, normalized, to `../expected/`. Run by hand, never by CI. `@testable` reaches the internal state
// a later fold reads back (`owners`, `replied`, `sentWords`, ...), which the page's model must keep alike.
import PackageDescription

let package = Package(
    name: "parity-record",
    platforms: [.macOS(.v15)],
    dependencies: [.package(path: "../../../../../app")],
    targets: [
        .executableTarget(
            name: "record",
            dependencies: [.product(name: "Conversation", package: "app"), .product(name: "ProtocolHost", package: "app")],
            path: "Sources/record",
            swiftSettings: [.swiftLanguageMode(.v5)]),
    ]
)
