import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// Flips Electron's fuses the way its page "Electron Fuses" describes under "The hard way"
// (electronjs.org/docs/latest/tutorial/fuses, read 2026-12-07): the framework binary holds a
// sentinel, a version byte, a length byte and one character for each fuse, in the order below
// ('0' off, '1' on, 'r' removed from this build).
const SENTINEL = Buffer.from("dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX");
const NAMES = [
  "runAsNode",
  "cookieEncryption",
  "nodeOptions",
  "nodeCliInspect",
  "embeddedAsarIntegrityValidation",
  "onlyLoadAppFromAsar",
  "loadBrowserProcessSpecificV8Snapshot",
  "grantFileProtocolExtraPrivileges",
  "wasmTrapHandlers",
] as const;

export type FuseName = (typeof NAMES)[number];
export type FuseState = "on" | "off" | "removed";

/** The four the design turns off (4.1, layer 7): no Node mode, no Node options, no inspector, no file privileges. */
export const RELEASE_FUSES: Partial<Record<FuseName, false>> = {
  runAsNode: false,
  nodeOptions: false,
  nodeCliInspect: false,
  grantFileProtocolExtraPrivileges: false,
};

/** The binary that holds the fuse wire in a packed or unpacked Electron app. */
export function frameworkBinary(app: string): string {
  return join(
    app,
    "Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework",
  );
}

/** Where each fuse wire starts: just past a sentinel, at the version byte. */
function wires(binary: Buffer): number[] {
  const found: number[] = [];
  for (let at = binary.indexOf(SENTINEL); at !== -1; at = binary.indexOf(SENTINEL, at + 1)) {
    found.push(at + SENTINEL.length);
  }
  if (found.length === 0) throw new Error("no fuse sentinel in the framework binary");
  for (const at of found) {
    // An unknown schema is not flipped blind: the names above would point at the wrong bytes.
    if (binary[at] !== 1)
      throw new Error(`fuse schema version ${binary[at]} is not the one known (1)`);
    if ((binary[at + 1] ?? 0) < NAMES.length)
      throw new Error("the fuse wire is shorter than the schema");
  }
  return found;
}

/** The state of every fuse, read from the file on disk; the file's wires must all say the same. */
export function readFuses(binaryPath: string): Record<FuseName, FuseState> {
  const binary = readFileSync(binaryPath);
  const state = { "0": "off", "1": "on", r: "removed" } as const;
  const [first, ...others] = wires(binary).map(
    (at) =>
      Object.fromEntries(
        NAMES.map((name, index) => {
          const character = String.fromCharCode(binary[at + 2 + index] ?? 0) as keyof typeof state;
          if (!(character in state))
            throw new Error(`fuse ${name} holds ${JSON.stringify(character)}`);
          return [name, state[character]];
        }),
      ) as Record<FuseName, FuseState>,
  );
  // Electron reads the first wire it finds: a second one that says otherwise is not a state to trust.
  for (const other of others) {
    if (JSON.stringify(other) !== JSON.stringify(first))
      throw new Error("the fuse wires of the file differ");
  }
  return first as Record<FuseName, FuseState>;
}

/**
 * Sets the fuses named in `wanted` in every wire of the file, then reads the file back and throws
 * unless each one holds the value asked for.
 */
export function setFuses(binaryPath: string, wanted: Partial<Record<FuseName, boolean>>): void {
  const binary = readFileSync(binaryPath);
  const entries = Object.entries(wanted) as [FuseName, boolean][];
  for (const at of wires(binary)) {
    for (const [name, value] of entries) {
      const index = NAMES.indexOf(name);
      if (index === -1) throw new Error(`no fuse is named ${name}`);
      if (binary[at + 2 + index] === 0x72)
        throw new Error(`fuse ${name} was removed from this build`);
      binary[at + 2 + index] = value ? 0x31 : 0x30;
    }
  }
  writeFileSync(binaryPath, binary);
  const state = readFuses(binaryPath);
  for (const [name, value] of entries) {
    if (state[name] !== (value ? "on" : "off"))
      throw new Error(`fuse ${name} reads ${state[name]} after the flip`);
  }
}
