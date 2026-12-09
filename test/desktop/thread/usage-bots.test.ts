/** The bots the usage boxes are made of (`Sidebar.listedBots` of the Swift app): which, named how and in what order. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DevicesState } from "../../../desktop/host-interface.ts";
import {
  emptyReading,
  setBotNames,
  takeProfile,
} from "../../../desktop/pages/shared/reading/reading.ts";
import { usageBots } from "../../../desktop/pages/shared/usage/bots.ts";
import { filled, hexOf } from "../reading/fixtures.ts";
import { devices } from "../window/shell.ts";

const id = (byte: number) => hexOf(byte, 32);

/** The device list of these bots: `[id byte, pairing label]`; a removed one is `active: false`. */
function list(...bots: [number, string?, boolean?][]): DevicesState {
  const base = devices({ bot: true });
  const bot = base.rows[1] as DevicesState["rows"][number];
  return {
    ...base,
    rows: [
      base.rows[0] as DevicesState["rows"][number],
      ...bots.map(([byte, label, active = true]) => ({
        ...bot,
        id: id(byte),
        active,
        ...(label !== undefined && { label }),
      })),
    ],
  };
}

const profiled = (...bots: [number, string, string?][]) =>
  bots.reduce(
    (reading, [byte, name, plan]) =>
      takeProfile(reading, {
        do: "profile",
        bot: filled(byte, 32),
        profile: { name, ...(plan && { account: { name: "a@example.com", plan } }) },
      }),
    emptyReading(),
  );

test("the boxes are made of the person's active bots, with their profiles", () => {
  const reading = profiled([3, "mini", "Claude Max"]);
  assert.deepEqual(
    usageBots(reading, list([3], [4, "studio"], [5, "gone", false])).map(
      ({ id, name, profile }) => [id, name, profile?.plan],
    ),
    [
      [id(3), "mini", "Claude Max"],
      [id(4), "studio", undefined],
    ],
  );
});

test("a bot is named as every place names it, and listed by name as Finder sorts, the id breaking a tie", () => {
  const reading = setBotNames(
    profiled([3, "bot10"], [4, "bot2"], [5, "Zed"], [7, "same"], [6, "same"]),
    new Map([[id(5), "alpha"]]),
  );
  assert.deepEqual(
    usageBots(reading, list([3], [4], [5], [7], [6])).map((bot) => [bot.name, bot.id]),
    [
      ["alpha", id(5)],
      ["bot2", id(4)],
      ["bot10", id(3)],
      ["same", id(6)],
      ["same", id(7)],
    ],
  );
  assert.deepEqual(
    usageBots(emptyReading(), list([3])).map((bot) => bot.name),
    [id(3).slice(0, 8)],
    "no name at all: the short id",
  );
});

test("until the device list is read, the bots whose profile the reading holds", () => {
  const reading = profiled([4, "studio"], [3, "mini"]);
  for (const unread of [undefined, { ...devices(), rows: [] }])
    assert.deepEqual(
      usageBots(reading, unread).map((bot) => bot.name),
      ["mini", "studio"],
    );
  assert.deepEqual(usageBots(emptyReading(), undefined), []);
});
