/**
 * The one reading of the person's active bots (#699) gives what the places that read the device list themselves gave: their forms
 * stand here as they were, and both answer the same generated lists.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { DeviceRow, DevicesState } from "../../../app/host-interface.ts";
import {
  activeBot,
  activeBots,
  activeBotsOf,
  botsPresence,
  isActiveBot,
} from "../../../app/pages/shared/presence.ts";
import { random } from "../../support/random.ts";

/** Few ids, so that one asked for is often in a list, as a bot, as an app, active or not, and now and then twice. */
const IDS = ["01", "02", "03", "04", "05", "06"].map((id) => id.repeat(32));

function lists(): (DevicesState | undefined)[] {
  const next = random(699);
  const pick = (count: number) => Math.floor(next() * count);
  const row = (position: number): DeviceRow => ({
    id: IDS[pick(IDS.length)] as string,
    kind: pick(3) === 0 ? "app" : "bot",
    shortForm: "0000",
    adder: { is: "none" },
    position,
    active: pick(3) > 0,
    isThisMac: false,
    onlyHolderEpochs: 0,
    addedWhileRemoving: false,
    isEarlierKeys: false,
  });
  return [
    undefined,
    ...Array.from({ length: 500 }, () => ({
      rows: Array.from({ length: pick(9) }, (_, position) => row(position)),
      pendingEntry: false,
      removing: [],
      seenTogether: false,
      notes: {},
      avatars: {},
      cards: {},
    })),
  ];
}

test("activeBots gives the active bots' rows in the list's order", () => {
  for (const devices of lists()) {
    const before = devices?.rows.filter((row) => row.kind === "bot" && row.active) ?? [];
    assert.deepEqual(activeBots(devices), before);
    for (const [i, row] of activeBots(devices).entries()) assert.equal(row, before[i]);
    assert.deepEqual(
      [...activeBotsOf(devices)],
      [
        ...new Set(
          devices?.rows.flatMap((row) => (row.kind === "bot" && row.active ? [row.id] : [])),
        ),
      ],
    );
  }
});

test("activeBot gives the row that a find, and a some, gave", () => {
  let found = 0;
  for (const devices of lists())
    for (const bot of IDS) {
      const row = devices?.rows.find((r) => r.id === bot && r.kind === "bot" && r.active);
      assert.equal(activeBot(devices, bot), row);
      assert.equal(
        isActiveBot(devices, bot),
        devices?.rows.some((r) => r.id === bot && r.kind === "bot" && r.active) ?? false,
      );
      if (row !== undefined) found++;
    }
  assert.ok(found > 100, `${found} rows found`);
});

test("the presence a link's state says holds the person's active bots, and is none with no light heard", () => {
  for (const devices of lists()) {
    const present = [IDS[0] as string];
    assert.deepEqual(botsPresence({ light: "connected", present, devices }), {
      light: "connected",
      present,
      activeBots: activeBotsOf(devices),
    });
    assert.equal(botsPresence({ present, devices }), undefined);
  }
});
