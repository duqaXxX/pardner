/**
 * What each phase draws (P9 design 4.2): the screen, its words and the actions the link allows in it. The cases of the Swift
 * `PairingModelTests` on the screens and their words, and the words of `PairingScreens.swift`.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Phase } from "../../../desktop/host-interface.ts";
import { buttons, field, lines, RELAY, rig, words } from "./rig.ts";

const SHEET: Phase = { is: "sheet", context: "Person: 00" };
const JOINING: Phase = {
  is: "joining",
  pairingString: "0a".repeat(200),
  shortForm: "0000-1111-2222-3333",
  waiting: false,
  name: "Studio Mac",
};
const fault = (kind: Extract<Phase, { is: "fault" }>["kind"], advice = "The advice."): Phase => ({
  is: "fault",
  kind,
  advice,
});
const RECOVER = "Recover with your recovery key";

test("each phase draws its screen with the actions the link allows", () => {
  const table: [Phase, string, string, string[]][] = [
    [{ is: "starting" }, "starting", "Pardner", []],
    [{ is: "unpaired" }, "first", "Pardner needs a relay of your own", []],
    [{ is: "unpaired", note: "stale-sheet" }, "first", "Pardner needs a relay of your own", []],
    [{ is: "setting-up" }, "setting-up", "Setting up", ["Cancel"]],
    [SHEET, "setting-up", "Setting up", ["Cancel"]],
    [{ is: "sheet", context: "x", recovering: true }, "recovery-starting", "Recovery", []],
    [
      { is: "recovering", step: { is: "reading" } },
      "recovery-reading",
      "Reading your devices",
      ["Cancel"],
    ],
    [{ is: "enrolling", asksSecret: false }, "enrolling", "Waiting for your relay", ["Cancel"]],
    [
      { is: "enrolling", asksSecret: true },
      "enrolling",
      "The relay did not take the enrolment secret",
      ["Send the secret", "Cancel"],
    ],
    [JOINING, "joining", "Add this Mac from your other device", ["Copy", "Cancel"]],
    [
      { is: "removed" },
      "removed",
      "This Mac was removed from your devices",
      ["Pair again", RECOVER],
    ],
    [
      { is: "keys-missing" },
      "keys-missing",
      "This Mac's keys are missing",
      ["Pair again", RECOVER],
    ],
    [{ is: "put-back", advice: "a" }, "put-back", "Your relay was put back", ["Pair again"]],
    [
      { is: "link-faulted", advice: "a" },
      "link-faulted",
      "The relay connection faulted",
      ["Pair again"],
    ],
    [
      fault("malformed-store"),
      "malformed-store",
      "The pairing file cannot be read",
      ["Pair again"],
    ],
    [fault("newer-store"), "newer-store", "Update Pardner", []],
    [
      fault("keys-without-store"),
      "needs-new-pairing",
      "This Mac needs a new pairing",
      ["Pair again"],
    ],
    [fault("join-mismatch"), "needs-new-pairing", "This Mac needs a new pairing", ["Pair again"]],
    [fault("join-unmade"), "join-unmade", "This Mac cannot join yet", ["Pair again", "Retry"]],
    [fault("failed"), "failed", "Something went wrong", ["Retry"]],
  ];
  const first = ["This is my first device", "I already use Pardner on another device", RECOVER];
  for (const [phase, is, title, acts] of table) {
    const screen = rig(phase).screen();
    assert.deepEqual([screen.is, screen.title], [is, title], phase.is);
    assert.deepEqual(words(screen), is === "first" ? first : acts, `${phase.is} ${is}`);
  }
});

test("the mark and the name head every screen but the forms", () => {
  const model = rig();
  assert.equal(model.screen().mark, true);
  model.model.openFirst();
  assert.deepEqual([model.screen().is, model.screen().mark], ["first-device", false]);
  model.model.back();
  model.model.openJoin();
  assert.deepEqual([model.screen().is, model.screen().mark], ["join", false]);
  for (const phase of [SHEET, JOINING, { is: "removed" }, fault("failed")] as Phase[])
    assert.equal(rig(phase).screen().mark, true, phase.is);
});

test("the first screen says what each way in does, and why a stopped attempt left nothing", () => {
  const said = (note?: "stale-sheet" | "stale-recovery-key") =>
    lines(rig({ is: "unpaired", ...(note && { note }) }).screen());
  const intro =
    "The relay is a small server you run yourself. It carries your messages, encrypted, between your devices and your bots.";
  assert.deepEqual(said(), [intro]);
  assert.deepEqual(said("stale-sheet"), [
    intro,
    "The recovery key from the attempt that stopped opens nothing: its secret lived in memory only. Setting up again makes a new key.",
  ]);
  assert.deepEqual(said("stale-recovery-key"), [
    intro,
    "The new recovery key from the recovery that stopped opens nothing. Start again and type the recovery key you used.",
  ]);
  const under = rig()
    .screen()
    .blocks.flatMap((block) => (block.is === "buttons" ? [[block.line, block.buttons[0]]] : []));
  assert.deepEqual(under, [
    [
      "For a relay just made with pardner relay init. This Mac becomes your first device and makes your recovery key. You need the relay's address, key and enrolment secret.",
      { act: "open-first", text: "This is my first device", prominent: true },
    ],
    [
      "Your other device approves this Mac. You need the three values its Devices screen shows under Add a device.",
      { act: "open-join", text: "I already use Pardner on another device" },
    ],
    [
      "For when every device of yours is lost. You need your recovery key: its public part and the secret you wrote down.",
      { act: "open-recover", text: RECOVER },
    ],
  ]);
});

test("the first device's form: its fields, hints and buttons, with the secret masked", () => {
  const model = rig();
  model.model.openFirst();
  const screen = model.screen();
  assert.equal(screen.title, "Your first device");
  const shown = ["address", "relayKey", "secret", "name"].map((name) => {
    const { title, label, hint, placeholder, secret, mono, error } = field(screen, name);
    return { title, label, hint, placeholder, secret, mono, error };
  });
  const none = { secret: undefined, mono: undefined, error: undefined };
  assert.deepEqual(shown, [
    {
      ...none,
      title: "Relay address",
      label: "Relay address",
      hint: "The address pardner relay serve listens on, as host:port.",
      placeholder: "relay.example.net:7443",
    },
    {
      ...none,
      title: "Relay public key",
      label: "Relay public key",
      hint: "pardner relay init prints it: 130 hexadecimal characters.",
      placeholder: "04…",
      mono: true,
    },
    {
      ...none,
      title: "Enrolment secret",
      label: "Enrolment secret",
      hint: "pardner relay init prints it too: 64 hexadecimal characters. It is used once and never stored.",
      placeholder: undefined,
      secret: true,
    },
    {
      ...none,
      title: "Your name",
      label: "Your name",
      hint: "Your name, the same on all your devices.",
      placeholder: "Your name",
    },
  ]);
  assert.deepEqual(buttons(screen), [
    { act: "back", text: "Back", label: "Back to the first screen" },
    {
      act: "set-up",
      text: "Set up",
      label: "Set up with this relay",
      prominent: true,
      submit: true,
    },
  ]);
});

test("the join form: its fields, hints and buttons", () => {
  const model = rig();
  model.model.openJoin();
  const screen = model.screen();
  assert.equal(screen.title, "Add this Mac to your devices");
  const shown = ["joinAddress", "joinKey", "person", "joinName"].map((name) => {
    const { title, label, hint, placeholder, secret, mono } = field(screen, name);
    return [title, label, hint, placeholder, secret, mono];
  });
  assert.deepEqual(shown, [
    [
      "Relay address",
      "Relay address",
      "The first value your other device shows under Add a device, as host:port.",
      "relay.example.net:7443",
      undefined,
      undefined,
    ],
    [
      "Relay public key",
      "Relay public key",
      "The second value: 130 hexadecimal characters.",
      "04…",
      undefined,
      true,
    ],
    [
      "Person id",
      "Person id",
      "The third value: 64 hexadecimal characters.",
      undefined,
      undefined,
      true,
    ],
    [
      "This Mac's name",
      "This Mac's name",
      "Your other device shows it when you add this Mac. Change it if you like.",
      "Name of this Mac",
      undefined,
      undefined,
    ],
  ]);
  assert.deepEqual(buttons(screen), [
    { act: "back", text: "Back", label: "Back to the first screen" },
    { act: "join", text: "Join", label: "Join with these values", prominent: true, submit: true },
  ]);
});

test("a join's setup is told apart from a first device's, which has a recovery sheet", () => {
  const first = rig();
  first.model.openFirst();
  first.to({ is: "setting-up" });
  assert.equal(first.screen().title, "Setting up");
  assert.deepEqual(lines(first.screen()), [
    "Making this Mac's keys and your recovery key. The recovery sheet opens when they are ready.",
  ]);
  assert.equal(buttons(first.screen())[0]?.label, "Cancel the setup");
  const join = rig();
  join.model.openJoin();
  join.to({ is: "setting-up" });
  assert.equal(join.screen().title, "Joining");
  assert.deepEqual(lines(join.screen()), ["Making this Mac's keys…"]);
  assert.equal(buttons(join.screen())[0]?.label, "Cancel joining");
  // A form is not the setup.
  assert.equal(rig({ is: "setting-up" }).screen().title, "Setting up");
});

test("the joining screen shows the string, the name and the short form, and whether it waits", () => {
  const screen = rig(JOINING).screen();
  assert.deepEqual(
    screen.blocks.map((block) => block.is),
    ["text", "string", "buttons", "device", "text", "buttons"],
  );
  assert.deepEqual(screen.blocks[1], {
    is: "string",
    text: "0a".repeat(200),
    label: "Pairing string",
  });
  assert.deepEqual(screen.blocks[3], {
    is: "device",
    name: "Studio Mac",
    shortForm: "0000-1111-2222-3333",
    check: "Check that your other device shows this name and this short form.",
  });
  assert.deepEqual(lines(screen), [
    "On your other device, open Devices, choose Add a device and paste this pairing string.",
    "Connecting to your relay…",
  ]);
  assert.deepEqual(
    buttons(screen).map((button) => button.label),
    ["Copy the pairing string", "Cancel joining"],
  );
  const waiting = rig({ ...JOINING, waiting: true, name: "" } as Phase).screen();
  assert.equal(lines(waiting)[1], "Waiting for your other device to add this one");
  assert.equal(
    waiting.blocks.find((block) => block.is === "device")?.check,
    "Check that your other device shows this short form before it adds this Mac.",
  );
});

test("a dead end says the page's words or the link's advice", () => {
  assert.deepEqual(lines(rig({ is: "removed" }).screen()), [
    "Another device of yours removed this Mac. Nothing on it has been erased yet. Pair again erases this Mac's device keys and starts from the first screen.",
  ]);
  assert.deepEqual(lines(rig({ is: "keys-missing" }).screen()), [
    "Pardner remembers a pairing, but the device keys that belong to it are gone, as after a restore from a backup. Pair again makes this Mac a new device; remove the old entry from another device of yours.",
  ]);
  for (const phase of [
    { is: "put-back", advice: "put back" },
    { is: "link-faulted", advice: "faulted" },
    fault("newer-store", "newer"),
    fault("failed", "failed"),
  ] as Phase[])
    assert.deepEqual(lines(rig(phase).screen()), [(phase as { advice: string }).advice]);
});

const unreached = { reachable: false, light: "unreached", relay: RELAY } as const;
const WAIT =
  "Connecting to your relay. This Mac sends your first entry on every connection until the relay places it.";
const waiting: Phase = { is: "enrolling", asksSecret: false };

test("the wait names the address while no dial reached the relay", () => {
  assert.deepEqual(lines(rig(waiting, unreached).screen()), [
    "Nothing answers at relay.example:8443. Check the address and that the relay is running, then Cancel to type it again.",
  ]);
  assert.deepEqual(lines(rig(waiting, { ...unreached, light: "other-key" }).screen()), [
    "The relay at relay.example:8443 answered with another key. Check the relay key, then Cancel to type it again.",
  ]);
  // The link writes an IPv6 host in brackets, as the form takes it.
  const six = { ...unreached, relay: { ...RELAY, address: "[::1]:8443" } };
  assert.match(lines(rig(waiting, six).screen())[0] ?? "", /^Nothing answers at \[::1\]:8443\. /);
});

test("the wait has its usual words once a dial reached the relay, or with no relay known", () => {
  assert.deepEqual(
    lines(rig(waiting, { ...unreached, reachable: true, light: "other-key" }).screen()),
    [WAIT],
  );
  assert.deepEqual(lines(rig(waiting, { reachable: false, light: "unreached" }).screen()), [WAIT]);
  // A refusal owns the screen.
  assert.deepEqual(lines(rig({ is: "enrolling", asksSecret: true }, unreached).screen()), [
    "Either the secret was mistyped or the relay already has an owner. Type the enrolment secret again; your keys and recovery key stay as they are.",
  ]);
});

test("a refused secret is typed again in a masked field", () => {
  const screen = rig({ is: "enrolling", asksSecret: true }).screen();
  const { title, label, placeholder, secret, error, hint } = field(screen, "retyped");
  assert.deepEqual(
    { title, label, placeholder, secret, error, hint },
    {
      title: undefined,
      label: "Enrolment secret",
      placeholder: "Enrolment secret, 64 hexadecimal characters",
      secret: true,
      error: undefined,
      hint: undefined,
    },
  );
  assert.deepEqual(buttons(screen)[0], {
    act: "retype",
    text: "Send the secret",
    label: "Send the enrolment secret again",
    prominent: true,
    submit: true,
  });
});
