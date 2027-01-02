/**
 * The link's driver against a real relay, the other side played by the scripted device: it
 * proves under the exporter's label,
 * follows what a second device submits, submits an item of its own, reads again
 * after the relay restarts, and dials on after its removal. The relay is reached by name.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { RelayEvent, Submitted } from "../../../app/link/connection.ts";
import { createNodePlatform } from "../../../src/platform-node/platform.ts";
import { RECEIVE, SIGN, type View } from "../../../src/protocol/index.ts";
import type { Bytes, Platform } from "../../../src/protocol/platform.ts";
import { RelayProcess } from "../../support/scripted-device/relay-process.ts";
import { parse, run, type Target, type World } from "../../support/scripted-device/script.ts";
import { tempDirSync } from "../../support/temp.ts";
import { connection, delivered, isDo, stopAll } from "./driver-rig.ts";

const ASK = 3000;

/** The script's device `name` as the app's: the platform holds its keys under the app's two names too. */
function asApp(platform: Platform, name: string): Platform {
  const names: Record<string, string> = { [SIGN]: `${name}.s`, [RECEIVE]: `${name}.r` };
  const named = (n: string) => names[n] ?? n;
  return Object.assign(Object.create(platform), {
    sign: (n: string, m: Bytes) => platform.sign(named(n), m),
    publicKey: (n: string) => platform.publicKey(named(n)),
    hpkeOpen: (n: string, ...rest: [Bytes, Bytes, Bytes, Bytes]) =>
      platform.hpkeOpen(named(n), ...rest),
  });
}

const viewsOf = (event: RelayEvent | undefined): View[] =>
  event?.do === "delivered" ? event.views : [];
const viewOf = (event: RelayEvent | undefined, kind: string) =>
  viewsOf(event).find((view) => view.do === kind) as Record<string, unknown> | undefined;
const hex = (bytes: Bytes) => Buffer.from(bytes).toString("hex");

test("the link's driver follows a relay, submits to it, and reads on after a restart and a removal", {
  timeout: 300_000,
}, async () => {
  const relay = new RelayProcess();
  try {
    const platform = createNodePlatform();
    let target: Target = await relay.open();
    let person: Bytes = new Uint8Array();
    const ids = new Map<string, string>();
    let item: { kind: 1 | 2 | 3 | 4; signed: Bytes; sig: Bytes } | undefined;
    const named = (name: string) =>
      hex(platform.sha256(new TextEncoder().encode(name)).slice(0, 16));
    const message = (sender: string, name: string) => (event: RelayEvent) =>
      viewsOf(event).some(
        (view) =>
          view.do === "message" &&
          hex(view.sender) === ids.get(sender) &&
          hex(view.name) === named(name) &&
          view.text === "{}",
      );

    let app: ReturnType<typeof connection>;
    let mark = 0;
    let done = 0;
    const steps: Record<string, () => Promise<void>> = {
      // The proof binds the exporter under the final label: the relay serves no other binding.
      start: async () => {
        const own = asApp(platform, "app1");
        const keys = [own.publicKey(SIGN), own.publicKey(RECEIVE)] as const;
        assert.ok(keys[0].ok && keys[1].ok);
        app = connection({
          device: {
            platform: own as ReturnType<typeof createNodePlatform>,
            signing: keys[0].value,
            receiving: keys[1].value,
            folder: tempDirSync("pardner-test-driver-follow-"),
          },
          host: "localhost",
          port: target.port,
          pin: target.relay,
          person,
          constants: { first: 500, max: 4000, ask: ASK },
        });
        app.connection.start();
        mark = await app.wait(delivered("rest"), 0, 60);
        assert.ok(app.events.slice(0, mark).some(isDo("reached")));
      },
      followed: async () => {
        const followed = await app.wait(message("app2", "follow"), mark, 30);
        // A push takes the reading off rest until its head is read: a submit meanwhile is `busy`.
        assert.ok(item);
        let code: Submitted = "busy";
        for (let tries = 0; tries < 100 && code === "busy"; tries++) {
          code = await app.connection.submit(item.kind, item.signed, item.sig);
          if (code === "busy") await delay(50);
        }
        assert.equal(code, 0);
        await app.wait(message("app1", "own"), followed, 30);
        await app.wait(isDo("loaded"), 0, 30);
        mark = app.events.length; // before the restart: the link dials again half a second after it
      },
      restarted: async () => {
        await app.wait(isDo("dialing"), mark, 30);
        const again = await app.wait(delivered("incarnation"), mark, 60);
        // The app goes on from where it stopped (local copy design 6): what it loaded stands, so no second `loaded`.
        const said = viewOf(app.events[again], "incarnation");
        assert.deepEqual([said?.changed, said?.restarted], [false, true]);
        mark = await app.wait(delivered("rest"), again, 60);
        assert.equal(app.events.slice(again).some(isDo("loaded")), false);
      },
      removed: async () => {
        const refused = await app.wait(delivered("refused"), mark, 30);
        assert.equal(viewOf(app.events[refused], "refused")?.reason, 1);
        const next = await app.wait(isDo("dialing"), refused + 1, ASK / 1000 + 10);
        const waited = (app.times[next] as number) - (app.times[refused] as number);
        assert.ok(waited >= ASK * 0.9, `after a refusal 1 the next dial waits ask: ${waited} ms`);
        await app.wait(delivered("refused"), next, 30);
        done++;
      },
    };
    const world: World = {
      async act(name, step) {
        if (name === "driver") {
          await (steps[String(step.name)] as () => Promise<void>)();
          return { target, ended: false };
        }
        const done = await relay.act(name, step);
        target = done.target;
        return done;
      },
    };
    const submit = (more: Record<string, unknown>) => ({
      op: "submit",
      conn: "c2",
      expect: "result 0",
      ...more,
    });
    const lines: Record<string, unknown>[] = [
      { op: "prove", device: "app1", enrol: "sheet1", as: "g", expect: "served" },
      { op: "submit", entry: "create", as: "ch", expect: "result 0" },
      { op: "submit", entry: "add", device: "app2", as: "a2", expect: "result 0" },
      { op: "submit", entry: "epoch", as: "e1", expect: "result 0" },
      // The item the app submits, built here as the first device and sent by the driver.
      { op: "export", entry: "message", epoch: "e1", as: "own", name: "own" },
      { op: "close" },
      { op: "prove", conn: "c2", device: "app2", expect: "served" },
      { op: "read", conn: "c2", from: 0, expect: { items: ["g", "ch", "a2", "e1"], n: 4 } },
      { op: "relay", act: "driver", name: "start" },
      submit({ entry: "message", epoch: "e1", name: "follow", as: "follow" }),
      { op: "relay", act: "driver", name: "followed" },
      // The app also makes its person's space and the keeper opens its first epoch.
      { op: "read", conn: "c2", from: 4, expect: { items: ["follow", "own"], others: 2, n: 8 } },
      { op: "relay", act: "restart-same-port" },
      { op: "relay", act: "driver", name: "restarted" },
      { op: "prove", conn: "c2", device: "app2", expect: "served" },
      submit({ entry: "remove", device: "app1", as: "r1" }),
      { op: "relay", act: "driver", name: "removed" },
    ];
    await run(
      parse(lines.map((line) => JSON.stringify(line)).join("\n")),
      target,
      platform,
      world,
      (seen) => {
        person = seen.person;
        if (seen.step.op === "prove" && seen.me) ids.set(String(seen.step.device), hex(seen.me.id));
      },
      (kind, built) => {
        item = { kind: kind as 1 | 2 | 3 | 4, signed: built.signed, sig: built.sig };
      },
    );
    assert.equal(done, 1, "the last step ran");
  } catch (error) {
    console.error(relay.output());
    throw error;
  } finally {
    await stopAll();
    await relay.close();
  }
});
