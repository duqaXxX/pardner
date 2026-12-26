/**
 * The second run of the protocol, platform and relay-client tests on Electron's own Node
 * (`npm run test:electron-node`). The repository runs on Node 26 with OpenSSL, the app on Node 24
 * with BoringSSL. A test that cannot pass there for a cause in the test, not in the code it tests,
 * says so with `skipOnElectronNode`; the skip names the cause. Never widen an assertion to pass.
 */

/** True when the tests run on Electron's Node (the development binary with `ELECTRON_RUN_AS_NODE`). */
export const ON_ELECTRON_NODE = process.versions.electron !== undefined;

/** The cause for a test that measures what array buffers take. */
export const BUFFERS_NOT_COUNTED =
  "`process.memoryUsage().arrayBuffers` does not count the buffers Electron allocates";

/** The `skip` option of a test that cannot run on Electron's Node, with the cause. */
export function skipOnElectronNode(cause: string): string | false {
  return ON_ELECTRON_NODE && `Electron's Node: ${cause}`;
}
