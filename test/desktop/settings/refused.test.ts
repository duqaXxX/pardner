/** What the relay refused for good of a name or a setting, on the pane that wrote it (messages design 10). */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hearRefused, paneActs } from "../../../app/pages/settings/refused.ts";
import { head } from "../../../src/protocol/items.ts";
import { fakeHost } from "../fake-host.ts";
import { hexOf } from "../reading/fixtures.ts";

const SPACE = hexOf(0x33, 32);
const MINE = hexOf(1, 16);
const ELSEWHERE = hexOf(2, 16);

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
const item = (name: string, row: "person" | "device" | "sidebar") => ({
  name,
  ...head(row),
  content: "{}",
  state: "refused",
  files: [],
  code: 1,
});

/** A Settings window's host; `refuse` tells it the items the relay refused. */
function settingsHost() {
  const fake = fakeHost(
    { acknowledgeUndelivered: undefined, arrange: { is: "queued", name: MINE } } as never,
    { kind: "settings" },
  );
  return {
    host: fake.host,
    async refuse(...items: ReturnType<typeof item>[]) {
      const state = { outboxes: {}, unreadable: [], undelivered: { [SPACE]: items } };
      fake.emit("link:channels", state as never);
      await settle();
    },
    acknowledged: () =>
      fake.calls
        .filter((call) => call.method === "acknowledgeUndelivered")
        .map((call) => call.argument),
  };
}

test("each pane's row is heard by it alone, said and taken off the link", async () => {
  const fake = settingsHost();
  const said: string[] = [];
  hearRefused(fake.host, "person", (sentence) => said.push(sentence));
  await fake.refuse(item(ELSEWHERE, "device"), item(MINE, "person"));
  assert.equal(said.length, 1);
  assert.match(said[0] as string, /^Not saved\./);
  assert.deepEqual(fake.acknowledged(), [{ channel: SPACE, names: [MINE] }]);
});

test("a setting's refusal is said under it, and only one this window wrote", async () => {
  const fake = settingsHost();
  const acts = paneActs(fake.host, () => true);
  // A section moved in the main window: its sidebar says it.
  await fake.refuse(item(ELSEWHERE, "sidebar"));
  assert.equal(acts.problem(), undefined);
  assert.deepEqual(fake.acknowledged(), []);

  acts.make({ is: "ask-beside", ask: false });
  await settle();
  await fake.refuse(item(MINE, "sidebar"));
  assert.match(acts.problem() as string, /^Not saved\./);
  assert.deepEqual(fake.acknowledged(), [{ channel: SPACE, names: [MINE] }]);
  // The next try clears it.
  acts.make({ is: "ask-beside", ask: true });
  assert.equal(acts.problem(), undefined);
});
