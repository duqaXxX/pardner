/**
 * The daemon with the relay chat in a child process writes its profile with the version it runs
 * (a run from the sources has no `dist/build.json`, so no build): the wiring of `module.ts`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { installedVersion } from "../../src/version.ts";
import { rig } from "../chat/relay/relay-rig.ts";
import { daemon, owner, until, world } from "./bot-rig.ts";
import { DARWIN } from "./process-support.ts";

test("the bot's profile carries the version it runs and no build", DARWIN, async () => {
  const r = await rig({ space: true });
  const w = world(r);
  const d = daemon(r, w, []);
  const device = owner(r);
  try {
    await until(async () => (await device.bodies("profile")).length > 0, `a profile: ${d.err()}`);
    const [profile] = await device.opened("profile");
    assert.equal(profile?.body.version, installedVersion());
    assert.equal("build" in (profile?.body ?? {}), false);
  } finally {
    await d.kill("SIGINT");
    await r.stop();
  }
});
