/**
 * The switch of persons in the real app (persons design, P4 and P5). The set's rules are `persons.test.ts`, the keeper of one
 * person's thread windows `windows-file.test.ts`, the notifications of each `notifications.test.ts`.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDirSync } from "../../support/temp.ts";
import { runScenario } from "./run.ts";

const CHANNEL = "ab".repeat(32);
const BOUNDS = { x: 40, y: 60, width: 700, height: 600 };

test("a switch moves the screen, the menu bar and the thread windows from one person to the other, and a quit keeps both", async () => {
  const userData = join(tempDirSync("pardner-test-persons-switch-"), "data");
  // As the link leaves a person's folders: the first's pairing store, and a second person with a thread window saved.
  for (const folder of ["pairing", join("persons", "2")])
    mkdirSync(join(userData, folder), { recursive: true, mode: 0o700 });
  writeFileSync(
    join(userData, "persons", "2", "windows.json"),
    JSON.stringify({
      hosts: [{ bounds: BOUNDS, shown: 0, tabs: [{ channel: CHANNEL, thread: "04".repeat(48) }] }],
    }),
  );

  const first = await runScenario({ name: "persons-switch", userData, params: { run: "first" } });
  assert.equal(first.exit.code, 0, JSON.stringify(first.result));
  const main = "app://main/";
  const threads = ["app://thread-frame/", "app://thread-frame/"];
  const delivered = [
    ["notify:press", { id: `${CHANNEL}/${"01".repeat(48)}/${"ef".repeat(48)}`, button: "first" }],
  ];
  assert.deepEqual(first.result, {
    typing: { secure: true, mains: 1 },
    atSheet: { current: "1" },
    before: {
      title: "1",
      menu: { settings: true, create: true },
      windows: [main, ...threads],
      detached: ["02", "03"],
    },
    quiet: {
      current: "1",
      menu: { settings: true, create: true },
      windows: [main, ...threads],
      secure: [],
    },
    answered: { current: "1", delivered },
    there: {
      subtitle: "Person 2 · build · #alpha",
      title: "3",
      menu: { settings: true, create: false },
      mains: 1,
      detached: [[], ["01", "04"]],
      saved: ["02", "03"],
      asked: [],
      panels: [false, true],
    },
    after: { title: "3" },
    back: {
      filled: [main],
      bounds: { x: 40, y: 60, width: 1000, height: 700 },
      navigated: 0,
      title: "7",
      menu: { settings: true, create: true },
      asked: [],
      detached: [["02", "03"], []],
      saved: ["01", "04"],
    },
    handed: { pressed: [], asked: [main] },
  });

  const second = await runScenario({
    name: "persons-switch",
    userData,
    params: { run: "second", notifications: { history: ["2:updates"] } },
  });
  assert.equal(second.exit.code, 0, JSON.stringify(second.result));
  assert.deepEqual(second.result, {
    atStart: {
      current: "2",
      asked: [2],
      saved: [
        ["02", "03"],
        ["01", "04"],
      ],
    },
    back: { asked: [2], detached: [["02", "03"], []], kept: ["01", "04"] },
    closed: { leftHasMain: false },
    last: { current: "2", mains: 1 },
    shown: 1,
    settings: "app://settings/",
    channel: "app://main/",
    stale: false,
  });

  const threadsOf = (file: string): string[] =>
    (
      JSON.parse(readFileSync(join(userData, file), "utf8")) as {
        hosts: { tabs: { thread: string }[] }[];
      }
    ).hosts.flatMap((host) => host.tabs.map((tab) => tab.thread.slice(0, 2)));
  const before = threadsOf("windows.json");
  const third = await runScenario({ name: "persons-switch", userData, params: { run: "quit" } });
  assert.equal(third.exit.code, 0, JSON.stringify(third.result));
  assert.ok(existsSync(join(userData, "..", "quit-asked")), "the quit came during a switch");
  // The one in use is saved by the quit, and the other's file is left as it was.
  assert.deepEqual(threadsOf(join("persons", "2", "windows.json")), ["05"]);
  assert.deepEqual(threadsOf("windows.json"), before);
});
