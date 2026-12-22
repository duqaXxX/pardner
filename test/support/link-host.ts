/** The link's host on this Mac over a stand-in enclave, for the tests of the link. */
import type { Addon } from "../../desktop/link-node/enclave.ts";
import { nodeServices } from "../../desktop/link-node/host.ts";
import { fakeAddon } from "./fake-enclave.ts";

/** `addon` is the enclave's: the fake's by default. */
export const testHost = (addon: Addon = fakeAddon()) => nodeServices(() => addon);
