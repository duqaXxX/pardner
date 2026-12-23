/**
 * The real addon, built from `desktop/native/` into a scratch folder for the test process (never a
 * stale build in `desktop/out/`), or `undefined` where the tests of the Secure Enclave are skipped:
 * off macOS and where `available()` is false. A build that fails throws.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { type Addon, loadAddon } from "../../desktop/link-node/enclave.ts";
import { tempDirSync } from "./temp.ts";

const BUILD = join(import.meta.dirname, "..", "..", "desktop", "native", "build.sh");
let built: Addon | undefined | null = null;

/** The addon, or `undefined` when there is no Secure Enclave here. */
export function enclaveAddon(): Addon | undefined {
  if (built !== null) return built;
  built = undefined;
  if (process.platform === "darwin") {
    const folder = tempDirSync("pardner-test-addon-");
    // `build.sh` compiles both addons: the bound is for a slow runner.
    execFileSync(BUILD, [folder], { stdio: "pipe", timeout: 300_000 });
    const addon = loadAddon(join(folder, "keystore.node"));
    if (addon.available()) built = addon;
  }
  return built;
}

/** The `skip` option of a test that needs the enclave. */
export const NO_ENCLAVE = "this machine has no Secure Enclave";
