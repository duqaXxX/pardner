// Test-only: the stand-ins of the connection fetch nothing, delete nothing and page nothing. The app's `RelayLinking` has no default, so a link that forgot `fetch` does not build.
import Foundation
@testable import Relay

extension RelayLinking {
    func fetch(channel: Data, blob: Data) async -> FetchOutcome { .ended }
    func deleteMessages(channel: Data, targets: [MessageReference]) async throws -> SendOutcome { .ended }
    func deleteChannel(channel: Data) async throws -> SendOutcome { .ended }
    func page(channel: Data, root: MessageReference?) async -> PageOutcome { .ended }
    func floor(channel: Data, root: MessageReference?) async -> Int? { nil }
    func drop(channel: Data, upTo: Int, keep: [MessageReference]) async {}
}
