/**
 * The real addon, built from `desktop/native/` into a scratch folder for the test process, or once for a whole
 * run that names it (never a stale build in `desktop/out/`). The tests of the Secure Enclave are skipped off macOS and where
 * `available()` is false. A build that fails throws.
 */
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { type Addon, loadAddon } from "../../desktop/link-node/enclave.ts";
import { tempDirSync } from "./temp.ts";

const BUILD = join(import.meta.dirname, "..", "..", "desktop", "native", "build.sh");
let built: Addon | undefined | null = null;
/** The variable naming a key store addon a run built once for all its test processes. */
export const BUILT_ADDON = "PARDNER_TEST_ADDON";

/** Builds the addons into a folder of this process and gives the key store's path. */
export function buildAddon(): string {
  const folder = tempDirSync("pardner-test-addon-");
  // `build.sh` compiles both addons: the bound is for a slow runner.
  execFileSync(BUILD, [folder], { stdio: "pipe", timeout: 300_000 });
  return join(folder, "keystore.node");
}

/** The addon, with or without a Secure Enclave, or `undefined` off macOS. */
export function builtAddon(): Addon | undefined {
  if (built !== null) return built;
  built = undefined;
  if (process.platform === "darwin") built = loadAddon(process.env[BUILT_ADDON] ?? buildAddon());
  return built;
}

/** The addon, or `undefined` when there is no Secure Enclave here. */
export function enclaveAddon(): Addon | undefined {
  const addon = builtAddon();
  return addon?.available() ? addon : undefined;
}

/** The `skip` option of a test that needs the enclave. */
export const NO_ENCLAVE = "this machine has no Secure Enclave";
/** The `skip` option of a test that needs the addon alone. */
export const NOT_MACOS = "the addon is built on macOS alone";
