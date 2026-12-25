/**
 * The app's updater (`desktop/main/app-updater.ts`, self-update design, section 7 steps 0 to 4 and the failure states) against a local
 * HTTP server, a key made here and bundles that are scratch folders signed ad hoc: the real `ditto`, `codesign`, `xattr` and `plutil`
 * run, on files under the temp folder only. The updater's `fetch` is the test's: it sends each `https://releases.test` address to the
 * local server, so the updater's own rule (every hop is https) is the one under test. No swap runs: the helper is a recorder.
 * This folder also runs on Electron's Node (`npm run test:electron-node`).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, generateKeyPairSync } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { open, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { AppUpdate } from "../../../app/host-interface.ts";
import {
  type AppManifest,
  keyIdOf,
  MAX_MANIFEST_BYTES,
  signManifest,
} from "../../../desktop/main/app-manifest.ts";
import {
  type AppUpdaterDeps,
  createAppUpdater,
  RELEASE_IDENTIFIER,
  STAGING,
  type SwapPaths,
} from "../../../desktop/main/app-updater.ts";
import { tempDir } from "../../support/temp.ts";

const mac = process.platform === "darwin";
const HOST = "https://releases.test";

const newKey = () => {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const spki = publicKey.export({ type: "spki", format: "der" });
  return { privateKey, spki, carried: spki.toString("base64") };
};
const key = newKey();
const stranger = newKey();
const sha = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest();

/** An `.app` that is a signed shell script: the folder shape and the plist are what the updater reads. */
function makeBundle(
  parent: string,
  options: { name?: string; id?: string; version?: string; sign?: boolean } = {},
): string {
  const { name = "Pardner", id = RELEASE_IDENTIFIER, version = "0.19.0", sign = true } = options;
  const app = join(parent, `${name}.app`);
  mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
  writeFileSync(join(app, "Contents", "MacOS", "run"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  const entries = {
    CFBundleExecutable: "run",
    CFBundleIdentifier: id,
    CFBundleName: name,
    CFBundlePackageType: "APPL",
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
  };
  writeFileSync(
    join(app, "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>${Object.entries(entries)
      .map(([k, v]) => `<key>${k}</key><string>${v}</string>`)
      .join("")}</dict></plist>\n`,
  );
  if (sign) execFileSync("/usr/bin/codesign", ["--force", "--sign", "-", app], { stdio: "ignore" });
  return app;
}

const zipOf = (zip: string, source: string, keepParent: boolean) =>
  execFileSync("/usr/bin/ditto", [
    "-c",
    "-k",
    ...(keepParent ? ["--keepParent"] : []),
    source,
    zip,
  ]);

interface World {
  /** What `/manifest` answers; a function takes the whole answer. */
  manifest: Buffer | ((request: IncomingMessage, response: ServerResponse) => void);
  zip: Buffer | ((request: IncomingMessage, response: ServerResponse) => void);
  hits: string[];
  server: Server;
  port: number;
}

async function serve(): Promise<World> {
  const world = { hits: [] as string[] } as World;
  world.server = createServer((request, response) => {
    const url = request.url ?? "";
    world.hits.push(url);
    const answer =
      url.split("?")[0] === "/manifest"
        ? world.manifest
        : url.startsWith("/zip/")
          ? world.zip
          : null;
    if (answer === null) {
      response.writeHead(404).end();
    } else if (typeof answer === "function") {
      answer(request, response);
    } else {
      response.writeHead(200, { "content-length": answer.length }).end(answer);
    }
  });
  await new Promise<void>((resolve) => world.server.listen(0, "127.0.0.1", resolve));
  world.port = (world.server.address() as { port: number }).port;
  return world;
}

/** A body that never ends, a chunk at a time, until the client goes away. */
const endless =
  (chunk: number, sent: { bytes: number }, onClose?: () => void) =>
  (request: IncomingMessage, response: ServerResponse) => {
    response.writeHead(200, { "content-length": 2 ** 40 });
    const timer = setInterval(() => {
      sent.bytes += chunk;
      response.write(Buffer.alloc(chunk));
    }, 10);
    request.on("close", () => {
      clearInterval(timer);
      onClose?.();
    });
  };

interface Rig {
  world: World;
  root: string;
  apps: string;
  bundle: string;
  data: string;
  updater: ReturnType<typeof createAppUpdater>;
  states: AppUpdate[];
  swaps: SwapPaths[];
  tools: string[];
  /** The addresses the updater asked for, as it wrote them. */
  asked: string[];
  zipOf: (version: string, tweak?: (manifest: AppManifest) => AppManifest) => void;
}

const worlds: World[] = [];
after(() => {
  for (const world of worlds) world.server.closeAllConnections?.();
  for (const world of worlds) world.server.close();
});

/** A running app, of 0.18.0 unless a test says, beside nothing, and a world that serves a signed 0.19.0 unless a test changes it. */
async function rig(
  options: {
    deps?: Partial<AppUpdaterDeps>;
    /** Makes what is zipped under `scratch`; `parent: false` zips the folder's contents. */
    build?: (scratch: string) => string;
    parent?: boolean;
    /** The running app's version; `0.18.0` without it. */
    running?: string;
  } = {},
): Promise<Rig> {
  const world = await serve();
  worlds.push(world);
  const root = await tempDir("pardner-test-updater-");
  const apps = join(root, "apps");
  mkdirSync(apps);
  const bundle = makeBundle(apps, { version: options.running ?? "0.18.0" });
  const data = join(root, "data");
  mkdirSync(data);
  const states: AppUpdate[] = [];
  const swaps: SwapPaths[] = [];
  const tools: string[] = [];
  const asked: string[] = [];
  const updater = createAppUpdater({
    bundle,
    userData: data,
    keys: [key.carried],
    manifestUrl: `${HOST}/manifest`,
    zipUrl: (version) => `${HOST}/zip/${version}`,
    fetch: (input, init) => {
      asked.push(String(input));
      return fetch(String(input).replace(HOST, `http://127.0.0.1:${world.port}`), init);
    },
    arch: "arm64",
    manifestMs: 5000,
    downloadMs: 20_000,
    run: async (file, args) => {
      tools.push(`${file.split("/").pop()} ${args[0]}`);
      return execFileSync(file, args, { encoding: "utf8" });
    },
    swap: (paths) => void swaps.push(paths),
    publish: (state) => states.push(state),
    ...options.deps,
  });
  const built = options.build ?? ((scratch: string) => makeBundle(scratch, { version: "0.19.0" }));
  const staging = join(root, "staging");
  mkdirSync(staging);
  const zip = join(root, "release.zip");
  zipOf(zip, built(staging), options.parent ?? true);
  const body = readFileSync(zip);
  world.zip = body;
  const signed = (manifest: Partial<AppManifest> = {}, signer = key) =>
    signManifest(
      {
        keyId: keyIdOf(signer.spki),
        version: "0.19.0",
        arch: 1,
        size: body.length,
        sha256: sha(body),
        botMin: "0.18.0",
        relayMin: "",
        ...manifest,
      },
      signer.privateKey,
    );
  world.manifest = signed();
  return {
    world,
    root,
    apps,
    bundle,
    data,
    updater,
    states,
    swaps,
    tools,
    asked,
    zipOf: (version, tweak = (manifest) => manifest) => {
      world.manifest = signManifest(
        tweak({
          keyId: keyIdOf(key.spki),
          version,
          arch: 1,
          size: body.length,
          sha256: sha(body),
          botMin: "",
          relayMin: "",
        }),
        key.privateKey,
      );
    },
  };
}

const last = (r: Rig) => r.updater.get();
const noOffer = (r: Rig) => assert.equal(last(r).offer, undefined);
const staged = (r: Rig) => join(r.apps, ".pardner-update");
const downloads = (r: Rig) => {
  const folder = join(r.data, "updates");
  return existsSync(folder) ? readdirSync(folder) : [];
};

describe("the check", { skip: !mac }, () => {
  test("a manifest signed by a carried key offers its version, the minimums and the key ids", async () => {
    const r = await rig();
    await r.updater.check();
    const state = last(r);
    assert.deepEqual(state.offer, { version: "0.19.0", botMin: "0.18.0" });
    assert.equal(state.failure, undefined);
    assert.equal(state.working, false);
    assert.deepEqual(state.keys, [keyIdOf(key.spki).toString("hex").slice(0, 8)]);
  });

  test("an empty carried list ends as signature: nothing is offered", async () => {
    const r = await rig({ deps: { keys: [] } });
    await r.updater.check();
    assert.equal(last(r).failure, "signature");
    noOffer(r);
    assert.deepEqual(last(r).keys, []);
  });

  test("a manifest signed by another key ends as signature", async () => {
    const r = await rig();
    r.zipOf("0.19.0");
    r.world.manifest = signManifest(
      {
        keyId: keyIdOf(stranger.spki),
        version: "0.19.0",
        arch: 1,
        size: 1,
        sha256: sha(Buffer.alloc(1)),
        botMin: "",
        relayMin: "",
      },
      stranger.privateKey,
    );
    await r.updater.check();
    assert.equal(last(r).failure, "signature");
    noOffer(r);
  });

  test("one flipped byte of a signed manifest ends as signature", async () => {
    const r = await rig();
    const bytes = Buffer.from(r.world.manifest as Buffer);
    bytes[40] = (bytes[40] ?? 0) ^ 1;
    r.world.manifest = bytes;
    await r.updater.check();
    assert.equal(last(r).failure, "signature");
  });

  test("the same version, an older one and a release for another architecture end as version", async () => {
    for (const version of ["0.18.0", "0.17.9"]) {
      const r = await rig();
      r.zipOf(version);
      await r.updater.check();
      assert.equal(last(r).failure, "version", version);
      noOffer(r);
    }
    const r = await rig({ deps: { arch: "x64" } });
    await r.updater.check();
    assert.equal(last(r).failure, "version");
  });

  test("a newer version compares by number, not by text: 0.100.0 is newer than 0.18.0", async () => {
    const r = await rig();
    r.zipOf("0.100.0");
    await r.updater.check();
    assert.equal(last(r).offer?.version, "0.100.0");
  });

  test("a release follows its candidates, and a running version that is none is offered nothing", async () => {
    for (const [offered, running, offers] of [
      ["0.10.0", "0.9.9", true],
      ["1.0.0", "1.0.0-rc.1", true],
      ["1.0.0", "", false],
      ["1.0.0", "unknown", false],
    ] as const) {
      const r = await rig({ running });
      r.zipOf(offered);
      await r.updater.check();
      const what = `${offered} over ${JSON.stringify(running)}`;
      assert.equal(last(r).offer?.version, offers ? offered : undefined, what);
      assert.equal(last(r).failure, offers ? undefined : "version", what);
    }
  });

  test("a manifest that fails to answer, or answers with an error, ends as manifest", async () => {
    const r = await rig();
    r.world.manifest = (_request, response) => response.writeHead(500).end();
    await r.updater.check();
    assert.equal(last(r).failure, "manifest");
    r.world.manifest = (_request, response) => response.destroy();
    await r.updater.check();
    assert.equal(last(r).failure, "manifest");
  });

  test("a manifest over 1 MiB is cut off and ends as manifest", async () => {
    const r = await rig();
    r.world.manifest = Buffer.alloc(MAX_MANIFEST_BYTES + 1);
    await r.updater.check();
    assert.equal(last(r).failure, "manifest");
  });

  test("a manifest that trickles a byte at a time ends as manifest by its deadline", async () => {
    const r = await rig({ deps: { manifestMs: 700 } });
    r.world.manifest = (request, response) => {
      response.writeHead(200, { "content-length": 1000 });
      const timer = setInterval(() => response.write("x"), 100);
      request.on("close", () => clearInterval(timer));
    };
    await r.updater.check();
    assert.equal(last(r).failure, "manifest");
  });

  test("two redirects are followed, as the latest-asset address does", async () => {
    const r = await rig();
    const real = r.world.manifest as Buffer;
    r.world.manifest = (request, response) => {
      const hop = Number(new URL(request.url ?? "", HOST).searchParams.get("hop") ?? 0);
      if (hop < 2)
        return void response.writeHead(302, { location: `${HOST}/manifest?hop=${hop + 1}` }).end();
      response.writeHead(200, { "content-length": real.length }).end(real);
    };
    await r.updater.check();
    assert.equal(last(r).offer?.version, "0.19.0");
    assert.equal(r.asked.length, 3);
  });

  test("a redirect to a plain http address is refused, and that address is never asked", async () => {
    const r = await rig();
    r.world.manifest = (_request, response) =>
      response.writeHead(302, { location: "http://127.0.0.1:1/manifest" }).end();
    await r.updater.check();
    assert.equal(last(r).failure, "manifest");
    assert.deepEqual(r.asked, [`${HOST}/manifest`]);
  });

  test("a redirect to another scheme or with no address ends as manifest", async () => {
    const r = await rig();
    for (const location of ["ftp://releases.test/manifest", "file:///etc/hosts", undefined]) {
      r.world.manifest = (_request, response) =>
        response.writeHead(302, location === undefined ? {} : { location }).end();
      await r.updater.check();
      assert.equal(last(r).failure, "manifest", String(location));
    }
    assert.ok(r.asked.every((url) => url.startsWith("https://")));
  });

  test("an endless chain of redirects ends as manifest after three", async () => {
    const r = await rig();
    r.world.manifest = (_request, response) =>
      response.writeHead(302, { location: `${HOST}/manifest` }).end();
    await r.updater.check();
    assert.equal(last(r).failure, "manifest");
    assert.equal(r.asked.length, 4);
  });

  test("three redirects are still followed", async () => {
    const r = await rig();
    const real = r.world.manifest as Buffer;
    r.world.manifest = (request, response) => {
      const hop = Number(new URL(request.url ?? "", HOST).searchParams.get("hop") ?? 0);
      if (hop < 3)
        return void response.writeHead(302, { location: `${HOST}/manifest?hop=${hop + 1}` }).end();
      response.writeHead(200, { "content-length": real.length }).end(real);
    };
    await r.updater.check();
    assert.equal(last(r).offer?.version, "0.19.0");
  });

  test("a check does not run while an update is on its way", async () => {
    const r = await rig();
    await r.updater.check();
    const pressed = r.updater.press();
    await r.updater.check();
    await pressed;
    assert.equal(r.world.hits.filter((hit) => hit === "/manifest").length, 1);
  });
});

describe("the press", { skip: !mac }, () => {
  test("downloads, extracts beside the app, checks the bundle and hands the paths to the swap", async () => {
    const r = await rig();
    await r.updater.check();
    await r.updater.press();
    assert.equal(r.swaps.length, 1);
    const swap = r.swaps[0] as SwapPaths;
    assert.equal(swap.bundle, r.bundle);
    assert.equal(swap.staged, join(staged(r), "Pardner.app"));
    assert.equal(swap.old, join(r.apps, ".pardner-old"));
    assert.equal(swap.result, join(r.data, "updates", "swap-result"));
    assert.ok(existsSync(join(swap.staged, "Contents", "MacOS", "run")));
    assert.equal(last(r).working, true);
    assert.equal(last(r).failure, undefined);
    // The zip is gone as soon as it is extracted; only the staged bundle is left for the helper.
    assert.deepEqual(downloads(r), []);
    assert.deepEqual(
      r.tools.map((tool) => tool.split(" ")[0]),
      ["plutil", "ditto", "plutil", "plutil", "codesign", "xattr"],
    );
  });

  test("a press with nothing offered does nothing", async () => {
    const r = await rig();
    await r.updater.press();
    assert.equal(r.swaps.length, 0);
    assert.deepEqual(r.world.hits, []);
  });

  test("a press while one runs is ignored, and one after the swap started is too: one update at a time", async () => {
    const r = await rig();
    await r.updater.check();
    await Promise.all([r.updater.press(), r.updater.press()]);
    await r.updater.press();
    assert.equal(r.swaps.length, 1);
    assert.equal(r.world.hits.filter((hit) => hit.startsWith("/zip/")).length, 1);
  });

  test("the flag is released by a failure: the owner may press again, and nothing retries by itself", async () => {
    const r = await rig();
    await r.updater.check();
    const good = r.world.zip;
    r.world.zip = (_request, response) => response.writeHead(404).end();
    await r.updater.press();
    assert.equal(last(r).failure, "download");
    assert.equal(last(r).working, false);
    assert.equal(last(r).offer?.version, "0.19.0");
    assert.equal(r.world.hits.filter((hit) => hit.startsWith("/zip/")).length, 1);
    r.world.zip = good;
    await r.updater.press();
    assert.equal(r.swaps.length, 1);
    assert.equal(last(r).failure, undefined);
  });

  test("a failed press keeps the flag until its staging folder is removed and the state is told: a second press is refused", async () => {
    let enter = (): void => {};
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    let release = (): void => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let held = false;
    const r = await rig({
      deps: {
        rm: async (path, options) => {
          if (String(path).endsWith(STAGING) && !held) {
            held = true;
            enter();
            await gate;
          }
          await rm(path, options);
        },
      },
    });
    await r.updater.check();
    const good = r.world.zip;
    r.world.zip = (_request, response) => response.writeHead(404).end();
    const first = r.updater.press();
    await entered;
    await r.updater.press();
    assert.equal(r.world.hits.filter((hit) => hit.startsWith("/zip/")).length, 1);
    assert.equal(last(r).working, true, "the failure is not told yet");
    release();
    await first;
    assert.equal(last(r).failure, "download");
    r.world.zip = good;
    await r.updater.press();
    assert.equal(r.swaps.length, 1, "the flag is released once the first press has finished");
  });

  test("a helper that cannot start leaves the old version running: the swap's own word `restored`, and the flag is released", async () => {
    let tries = 0;
    const r = await rig({
      deps: {
        // Node reports a process that did not start after the call: the swap is awaited.
        swap: async () => {
          if (++tries === 1) throw new Error("spawn failed");
        },
      },
    });
    await r.updater.check();
    await r.updater.press();
    assert.equal(last(r).swap, "restored");
    assert.equal(last(r).failure, undefined);
    assert.equal(last(r).working, false);
    assert.ok(!existsSync(staged(r)), "the staged bundle is removed");
    await r.updater.press();
    assert.equal(tries, 2, "the owner may press again");
  });

  test("the zip is read from the signed version's address", async () => {
    const r = await rig();
    await r.updater.check();
    await r.updater.press();
    assert.deepEqual(
      r.world.hits.filter((hit) => hit.startsWith("/zip/")),
      ["/zip/0.19.0"],
    );
  });

  test("a write that takes less than the chunk does not leave a shorter zip: the bytes on disk are the bytes hashed", async () => {
    let onDisk: Buffer | undefined;
    const r = await rig({
      deps: {
        // A handle whose `write` takes half of what it is given and says so only in its result, as a full disk or a signal can.
        open: async (path, flags, mode) => {
          const real = await open(path, flags, mode);
          const handle = Object.create(real) as typeof real;
          handle.write = ((data: Uint8Array, ...rest: unknown[]) =>
            (real.write as (...args: unknown[]) => unknown)(
              data.subarray(0, data.length >> 1),
              ...rest,
            )) as typeof real.write;
          handle.close = async () => {
            await real.close();
            onDisk = readFileSync(String(path));
          };
          return handle;
        },
      },
    });
    await r.updater.check();
    await r.updater.press();
    assert.equal(last(r).failure, undefined);
    assert.equal(r.swaps.length, 1);
    assert.ok(onDisk?.equals(r.world.zip as Buffer), "the file on disk is the zip that was signed");
  });

  test("a zip whose hash is not the signed one ends as download and is deleted", async () => {
    const r = await rig();
    const bytes = Buffer.from(r.world.zip as Buffer);
    bytes[bytes.length >> 1] = (bytes[bytes.length >> 1] ?? 0) ^ 1;
    r.world.zip = bytes;
    await r.updater.check();
    await r.updater.press();
    assert.equal(last(r).failure, "download");
    assert.equal(r.swaps.length, 0);
    assert.deepEqual(downloads(r), []);
    assert.ok(!existsSync(staged(r)));
  });

  test("a zip shorter than the signed size ends as download", async () => {
    const r = await rig();
    r.world.zip = (r.world.zip as Buffer).subarray(0, 100);
    await r.updater.check();
    await r.updater.press();
    assert.equal(last(r).failure, "download");
    assert.equal(r.swaps.length, 0);
  });

  test("a body that never ends is cut at the signed size plus one byte: download", async () => {
    const r = await rig();
    let closed = false;
    const sent = { bytes: 0 };
    r.world.zip = endless(65_536, sent, () => {
      closed = true;
    });
    r.zipOf("0.19.0", (manifest) => ({ ...manifest, size: 200_000 }));
    await r.updater.check();
    await r.updater.press();
    assert.equal(last(r).failure, "download");
    assert.equal(r.swaps.length, 0);
    for (let wait = 0; !closed && wait < 100; wait++)
      await new Promise((resolve) => setTimeout(resolve, 50));
    assert.ok(closed, "the connection was closed by the client");
    // The cut is at the signed size: what the server managed to send before it heard of it is a few chunks, never megabytes.
    assert.ok(sent.bytes < 5_000_000, `the server sent ${sent.bytes} bytes`);
    assert.deepEqual(downloads(r), []);
  });

  test("a zip that trickles ends as download by its deadline", async () => {
    const r = await rig({ deps: { downloadMs: 700 } });
    r.world.zip = (request, response) => {
      response.writeHead(200, {
        "content-length": (r.world.manifest as Buffer).length + 1_000_000,
      });
      const timer = setInterval(() => response.write("x"), 100);
      request.on("close", () => clearInterval(timer));
    };
    await r.updater.check();
    await r.updater.press();
    assert.equal(last(r).failure, "download");
    assert.deepEqual(downloads(r), []);
  });

  test("a folder beside the app that cannot be written ends as folder", async () => {
    const r = await rig();
    await r.updater.check();
    chmodSync(r.apps, 0o555);
    try {
      await r.updater.press();
    } finally {
      chmodSync(r.apps, 0o755);
    }
    assert.equal(last(r).failure, "folder");
    assert.equal(r.swaps.length, 0);
  });

  test("a staging folder left by an earlier run is removed first: its files never reach the new bundle", async () => {
    const r = await rig();
    mkdirSync(join(staged(r), "Old.app"), { recursive: true });
    writeFileSync(join(staged(r), "stray"), "x");
    await r.updater.check();
    await r.updater.press();
    assert.equal(last(r).failure, undefined);
    assert.deepEqual(readdirSync(staged(r)), ["Pardner.app"]);
  });

  test("a staging folder that cannot be removed ends as folder", async () => {
    const r = await rig();
    mkdirSync(join(staged(r), "locked"), { recursive: true });
    writeFileSync(join(staged(r), "locked", "file"), "x");
    chmodSync(join(staged(r), "locked"), 0o555);
    await r.updater.check();
    try {
      await r.updater.press();
    } finally {
      chmodSync(join(staged(r), "locked"), 0o755);
    }
    assert.equal(last(r).failure, "folder");
    assert.equal(r.swaps.length, 0);
  });
});

describe("the staged bundle", { skip: !mac }, () => {
  /** `reached`: the last tool that ran, which says the update was refused by the check the test names and not by an earlier one. */
  const bundleFailure = async (
    build: (scratch: string) => string,
    reached: string,
    parent = true,
  ) => {
    const r = await rig({ build, parent });
    await r.updater.check();
    await r.updater.press();
    assert.equal(last(r).failure, "bundle");
    assert.equal(last(r).working, false);
    assert.equal(r.swaps.length, 0);
    assert.ok(!existsSync(staged(r)), "a refused bundle is removed");
    assert.deepEqual(downloads(r), []);
    assert.equal(r.tools.at(-1)?.split(" ")[0], reached);
    return r;
  };

  test("a bundle of another identifier ends as bundle", async () => {
    await bundleFailure(
      (scratch) => makeBundle(scratch, { id: "io.github.duqaxxx.pardner.desktop.dev" }),
      "plutil",
    );
  });

  test("a bundle whose version is not the signed one ends as bundle", async () => {
    await bundleFailure((scratch) => makeBundle(scratch, { version: "0.19.1" }), "plutil");
  });

  test("a bundle with no valid signature ends as bundle, and the quarantine is not touched", async () => {
    const r = await bundleFailure((scratch) => makeBundle(scratch, { sign: false }), "codesign");
    assert.ok(r.tools.some((tool) => tool.startsWith("codesign")));
    assert.ok(
      !r.tools.some((tool) => tool.startsWith("xattr")),
      "xattr runs only after codesign passed",
    );
  });

  test("a bundle altered after it was signed ends as bundle", async () => {
    await bundleFailure((scratch) => {
      const app = makeBundle(scratch);
      writeFileSync(join(app, "Contents", "MacOS", "run"), "#!/bin/sh\nexit 1\n");
      return app;
    }, "codesign");
  });

  test("a zip with two apps ends as bundle", async () => {
    await bundleFailure(
      (scratch) => {
        makeBundle(scratch, { name: "One" });
        makeBundle(scratch, { name: "Two" });
        return scratch;
      },
      "ditto",
      false,
    );
  });

  test("a zip with no app in it ends as bundle", async () => {
    await bundleFailure((scratch) => {
      mkdirSync(join(scratch, "folder"));
      writeFileSync(join(scratch, "folder", "file"), "x");
      return join(scratch, "folder");
    }, "ditto");
  });

  test("an app beside a stray file ends as bundle: the zip holds the app and nothing else", async () => {
    await bundleFailure(
      (scratch) => {
        makeBundle(scratch);
        writeFileSync(join(scratch, "stray"), "x");
        return scratch;
      },
      "ditto",
      false,
    );
  });
});
