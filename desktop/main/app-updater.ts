/**
 * The app's own update (self-update design, section 7, steps 0 to 4): the manifest is fetched and opened with the carried keys, an
 * offer is held for About, and a press downloads the zip, extracts it beside the app, checks the staged bundle and hands it to the swap
 * helper. Every failure is one state of About's, left as it is: nothing retries by itself. Every outside effect (the network, the
 * tools, the swap) is a dependency, so a test runs it against a local server and scratch folders.
 */
import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { mkdir, open, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";
import type { AppUpdate } from "../../app/host-interface.ts";
import { type AppManifest, keyIdOf, MAX_MANIFEST_BYTES, openManifest } from "./app-manifest.ts";

/** The identifier of the release app: the development app has another, and no updater. */
export const RELEASE_IDENTIFIER = "io.github.duqaxxx.pardner.desktop";

/** Where the latest release's manifest is, and where the zip of a signed version is: both built from signed fields only. */
export const MANIFEST_URL =
  "https://github.com/duqaXxX/pardner/releases/latest/download/app-manifest-arm64.bin";
export const zipUrl = (version: string) =>
  `https://github.com/duqaXxX/pardner/releases/download/v${version}/Pardner-${version}-arm64.zip`;

/** The names the swap and the launch cleanup share: beside the app, and under the data folder. */
export const STAGING = ".pardner-update";
export const OLD = ".pardner-old";
export const UPDATES = "updates";
export const RESULT = "swap-result";

const MAX_REDIRECTS = 3;
const MANIFEST_MS = 30_000;
const DOWNLOAD_MS = 15 * 60_000;

export type Failure = NonNullable<AppUpdate["failure"]>;

/** What the swap helper is given: the bundle in place, the staged one, where the old one goes, the file that gets its word. */
export interface SwapPaths {
  readonly bundle: string;
  readonly staged: string;
  readonly old: string;
  readonly result: string;
}

export type Tool = (file: string, args: readonly string[]) => Promise<string>;

export interface AppUpdaterDeps {
  /** The running app's bundle. */
  readonly bundle: string;
  readonly userData: string;
  /** The carried keys, base64 SPKI DER. */
  readonly keys: readonly string[];
  readonly manifestUrl?: string;
  readonly zipUrl?: (version: string) => string;
  readonly fetch: typeof fetch;
  /** `process.arch`. */
  readonly arch: string;
  readonly manifestMs?: number;
  readonly downloadMs?: number;
  /** Runs `ditto`, `codesign`, `xattr` and `plutil`; resolves with what the tool printed. */
  readonly run?: Tool;
  /** Starts the swap helper, waits until it runs and quits the app: called once, after the staged bundle has passed every check. */
  readonly swap: (paths: SwapPaths) => void | Promise<void>;
  /** Each new state, for About. */
  readonly publish: (state: AppUpdate) => void;
  /** `fs.promises.open` and `fs.promises.rm`, for a test that makes a write short or a removal slow. */
  readonly open?: typeof open;
  readonly rm?: typeof rm;
}

const execute = promisify(execFile);
const runTool: Tool = async (file, args) => (await execute(file, [...args])).stdout;

/** A step that ended in a state of About's; `restored` is the swap's own word, for a helper that could not start. */
class Failed extends Error {
  readonly state: Failure | "restored";
  constructor(state: Failure | "restored") {
    super(state);
    this.state = state;
  }
}

/** `work`, with any error it throws turned into `state`. */
async function within<T>(state: Failure | "restored", work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    throw error instanceof Failed ? error : new Failed(state);
  }
}

/** Whether plain `x.y.z` `a` is above `b`; both were read by a rule that allows nothing else. */
function isAbove(a: string, b: string): boolean {
  const [left, right] = [a, b].map((version) => version.split(".").map(Number));
  for (let at = 0; at < 3; at++) {
    const [x = 0, y = 0] = [left?.[at], right?.[at]];
    if (x !== y) return x > y;
  }
  return false;
}

/** The chunks of a body, ending the read (and the connection) with an error once it holds more than `most` bytes. */
async function* chunks(response: Response, most: number): AsyncGenerator<Uint8Array> {
  let total = 0;
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    total += chunk.length;
    if (total > most) throw new RangeError("a body longer than it may be");
    yield chunk;
  }
}

export function createAppUpdater(deps: AppUpdaterDeps) {
  const { bundle, userData, publish } = deps;
  const get = deps.fetch;
  const openFile = deps.open ?? open;
  const remove = deps.rm ?? rm;
  const run = deps.run ?? runTool;
  const ids = (() => {
    try {
      return deps.keys.map((key) =>
        keyIdOf(Buffer.from(key, "base64")).toString("hex").slice(0, 8),
      );
    } catch {
      return [];
    }
  })();
  let state: AppUpdate = { keys: ids, working: false };
  let offered: AppManifest | undefined;
  // One update at a time (design, section 7, step 0): set by a check and by a press, released by any failure, and kept once the swap has
  // started, since the app is then on its way out.
  let busy = false;

  const set = (next: Partial<AppUpdate>) => {
    state = { ...state, ...next };
    publish(state);
  };

  /** Follows at most 3 redirects by hand, https only on every hop, and answers the first 200. */
  async function fetchChecked(first: string, signal: AbortSignal): Promise<Response> {
    let url = first;
    for (let hops = 0; ; hops++) {
      if (new URL(url).protocol !== "https:") throw new Error("not https");
      const response = await get(url, { redirect: "manual", signal });
      if (response.status >= 300 && response.status < 400) {
        const to = response.headers.get("location");
        await response.body?.cancel();
        if (to === null || hops === MAX_REDIRECTS) throw new Error("too many redirects");
        url = new URL(to, url).href;
        continue;
      }
      if (response.status !== 200) {
        await response.body?.cancel();
        throw new Error(`status ${response.status}`);
      }
      return response;
    }
  }

  /** A plist value of the bundle at `app`. */
  const plist = async (app: string, key: string) =>
    (
      await run("/usr/bin/plutil", [
        "-extract",
        key,
        "raw",
        "-o",
        "-",
        join(app, "Contents", "Info.plist"),
      ])
    ).trim();

  async function fetchManifest(): Promise<Buffer> {
    const signal = AbortSignal.timeout(deps.manifestMs ?? MANIFEST_MS);
    const response = await fetchChecked(deps.manifestUrl ?? MANIFEST_URL, signal);
    const parts: Uint8Array[] = [];
    for await (const chunk of chunks(response, MAX_MANIFEST_BYTES)) parts.push(chunk);
    return Buffer.concat(parts);
  }

  /** Steps 1: the manifest, its signature, the architecture and a version above the running one. */
  async function verified(): Promise<AppManifest> {
    const bytes = await within("manifest", fetchManifest);
    const opened = await within("signature", async () => openManifest(bytes, deps.keys));
    if (!opened.ok)
      throw new Failed(
        opened.reason === "arch" || opened.reason === "version" ? "version" : "signature",
      );
    const { manifest } = opened;
    const running = await within("version", () => plist(bundle, "CFBundleShortVersionString"));
    if (manifest.arch !== 1 || deps.arch !== "arm64" || !isAbove(manifest.version, running))
      throw new Failed("version");
    return manifest;
  }

  /** Step 2: the zip into a folder of its own, counted, hashed as it comes and cut at one byte over the signed size. */
  async function download(manifest: AppManifest, folder: string): Promise<string> {
    const zip = join(folder, "update.zip");
    await within("download", async () => {
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const signal = AbortSignal.timeout(deps.downloadMs ?? DOWNLOAD_MS);
      const response = await fetchChecked((deps.zipUrl ?? zipUrl)(manifest.version), signal);
      const hash = createHash("sha256");
      const file = await openFile(zip, "wx", 0o600);
      let total = 0;
      try {
        // A byte over the signed size is the end of the read: nothing past it is written.
        for await (const chunk of chunks(response, manifest.size)) {
          total += chunk.length;
          hash.update(chunk);
          // `writeFile` loops until the whole chunk is written; `write` may take less and says so only in its result.
          await file.writeFile(chunk);
        }
      } finally {
        await file.close();
      }
      if (total !== manifest.size || !hash.digest().equals(manifest.sha256))
        throw new Error("not the signed archive");
    });
    return zip;
  }

  /** Step 3: the staging folder removed, and the zip extracted into a new one beside the app. */
  async function extract(zip: string): Promise<string> {
    const stage = join(dirname(bundle), STAGING);
    await within("folder", async () => {
      await remove(stage, { recursive: true, force: true });
      // `ditto -x -k` merges into a folder that is there, so none may be: `rm` throws when it cannot remove one, which is a refusal.
      await run("/usr/bin/ditto", ["-x", "-k", zip, stage]);
    });
    return stage;
  }

  /** Step 4: one `.app`, the release identifier, the signed version, a signature that verifies; then, and only then, no quarantine. */
  async function checkStaged(stage: string, version: string): Promise<string> {
    return within("bundle", async () => {
      const entries = await readdir(stage);
      const [name, ...more] = entries;
      if (name === undefined || more.length > 0 || !name.endsWith(".app"))
        throw new Error("not one app");
      const app = join(stage, name);
      if ((await plist(app, "CFBundleIdentifier")) !== RELEASE_IDENTIFIER)
        throw new Error("another app");
      if ((await plist(app, "CFBundleShortVersionString")) !== version)
        throw new Error("another version");
      await run("/usr/bin/codesign", ["--verify", "--strict", app]);
      await run("/usr/bin/xattr", ["-dr", "com.apple.quarantine", app]);
      return app;
    });
  }

  return {
    get: (): AppUpdate => state,

    /**
     * What the last swap left, told at launch: `done` shows the version now running, any other word says it did not install. A word
     * that is none of ours, or a version that cannot be read, adds nothing. The state is told once in any case.
     */
    async settle(word: string | undefined): Promise<void> {
      let next: Partial<AppUpdate> = {};
      if (word === "done") {
        const running = await plist(bundle, "CFBundleShortVersionString").catch(() => undefined);
        if (running) next = { done: running };
      } else if (
        word === "blocked" ||
        word === "permission" ||
        word === "restored" ||
        word === "lost"
      ) {
        next = { swap: word };
      }
      // Told once whatever the word: the release app shows its keys, and the line of a build with no key, from the first moment.
      set(next);
    },

    /** Reads the manifest and offers the update it signs, if it is for this Mac and newer than the running app. */
    async check(): Promise<void> {
      if (busy) return;
      busy = true;
      try {
        offered = await verified();
        const { version, botMin, relayMin } = offered;
        set({
          offer: { version, ...(botMin && { botMin }), ...(relayMin && { relayMin }) },
          failure: undefined,
        });
      } catch (error) {
        offered = undefined;
        const state =
          error instanceof Failed && error.state !== "restored" ? error.state : "manifest";
        set({ offer: undefined, failure: state });
      } finally {
        busy = false;
      }
    },

    /** The owner's press on the button: steps 2 to 4, then the swap, which quits the app. */
    async press(): Promise<void> {
      const manifest = offered;
      if (busy || manifest === undefined) return;
      busy = true;
      set({ working: true, failure: undefined, swap: undefined });
      const folder = join(userData, UPDATES, randomBytes(16).toString("hex"));
      const stage = join(dirname(bundle), STAGING);
      try {
        const zip = await download(manifest, folder);
        await extract(zip);
        const staged = await checkStaged(stage, manifest.version);
        // The helper could not start: nothing moved, the old version runs on.
        await within("restored", async () =>
          deps.swap({
            bundle,
            staged,
            old: join(dirname(bundle), OLD),
            result: join(userData, UPDATES, RESULT),
          }),
        );
      } catch (error) {
        // Released last: until the staging folder is gone and the state is told, a second press would find its folder deleted.
        try {
          await remove(stage, { recursive: true, force: true }).catch(() => {});
          const state = error instanceof Failed ? error.state : "bundle";
          set({ working: false, ...(state === "restored" ? { swap: state } : { failure: state }) });
        } finally {
          busy = false;
        }
      } finally {
        await remove(folder, { recursive: true, force: true }).catch(() => {});
      }
    },
  };
}

export type AppUpdater = ReturnType<typeof createAppUpdater>;
