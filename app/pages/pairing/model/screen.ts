/**
 * The screen of each phase before the device is paired (P9 design 4.2), as data: its title, its blocks and what each button does. The
 * words are this file's, the advice of a dead end is the link's.
 */
import type { Device, Phase, RecoveryStep } from "../../../host-interface.ts";
import type { FieldName, Refused } from "./fields.ts";
import { type PairingState, settingUp } from "./pairing.ts";
import {
  conversations,
  destroyableLine,
  KEEP_KEYS,
  LIST,
  listRow,
  missingLine,
  NOTHING_SENT,
  REFUSALS,
  short,
  unreadable,
} from "./recovery.ts";

export type Act =
  | "open-first"
  | "open-join"
  | "open-recover"
  | "back"
  | "set-up"
  | "join"
  | "scan"
  | "share"
  | "retype"
  | "cancel"
  | "erase-and-cancel"
  | "keep-waiting"
  | "pair-again"
  | "retry"
  | "copy"
  | "recover"
  | "keep-devices"
  | "remove-devices"
  | "devices-back"
  | "keep-chosen"
  | "make-key"
  | "keep-key"
  | "another-key"
  | "quit-recovery"
  | "earlier-key"
  | "ask-give-up"
  | "type-instead"
  | "give-up"
  | "recovery-done";

export interface Button {
  act: Act;
  text: string;
  /** What it is called where its text says too little. */
  label?: string;
  prominent?: true;
  /** What Return presses. */
  submit?: true;
  disabled?: true;
  /** The recovery key `ask-give-up` is about. */
  key?: string;
}

export type Block =
  | {
      is: "text";
      text: string;
      tone: "muted" | "plain" | "heading" | "stale" | "problem" | "status" | "keep" | "lines";
    }
  | {
      is: "field";
      name: FieldName;
      value: string;
      label: string;
      title?: string;
      hint?: string;
      error?: string | undefined;
      placeholder?: string;
      mono?: true;
      secret?: true;
      /** A block of lines pasted here is the recovery's public part (`Pairing.paste`). */
      pastes?: true;
    }
  /** The buttons side by side, or one with the line under it that says what it does; `wide`, across the screen. */
  | { is: "buttons"; buttons: Button[]; line?: string; wide?: true }
  | { is: "warning"; blocks: Block[] }
  /** What belongs to one recovery key the past waits on. */
  | { is: "card"; key: string; blocks: Block[] }
  | { is: "string"; text: string; label: string }
  | { is: "device"; name: string; shortForm: string; check: string }
  /** A row of the devices list, ticked or not; `label` is what VoiceOver reads of it. */
  | {
      is: "tick";
      id: string;
      kind: string;
      shortForm: string;
      entry: string;
      note?: string;
      ticked: boolean;
      label: string;
    };

export interface Screen {
  is:
    | Exclude<Phase["is"], "unpaired" | "sheet" | "recovering" | "fault">
    | Extract<Phase, { is: "fault" }>["kind"]
    | "first"
    | "first-device"
    | "join"
    | "recover"
    | `recovery-${RecoveryStep["is"]}`
    | "recovery-choose-devices"
    | "needs-new-pairing";
  title: string;
  /** The logo and the name over the title: on every screen but the forms. */
  mark: boolean;
  blocks: Block[];
}

const RECOVER = "Recover with your recovery key";
const ADDRESS_ERROR = "Enter host:port, with a port from 1 to 65535. No scheme, no path.";
const KEY_ERROR = "The relay key must be 130 hexadecimal characters that make a P-256 public key.";

const text = (said: string, tone: Extract<Block, { is: "text" }>["tone"] = "muted"): Block => ({
  is: "text",
  text: said,
  tone,
});
const buttons = (...list: Button[]): Block => ({ is: "buttons", buttons: list });
const wide = (...list: Button[]): Block => ({ is: "buttons", buttons: list, wide: true });
const screen = (is: Screen["is"], title: string, blocks: Block[]): Screen => ({
  is,
  title,
  mark: true,
  blocks,
});
const form = (is: Screen["is"], title: string, blocks: Block[]): Screen => ({
  is,
  title,
  mark: false,
  blocks,
});

const BACK: Button = { act: "back", text: "Back", label: "Back to the first screen" };
const PAIR_AGAIN: Button = { act: "pair-again", text: "Pair again", prominent: true };
const RETRY: Button = { act: "retry", text: "Retry" };

function first(note: Extract<Phase, { is: "unpaired" }>["note"], device: Device): Screen {
  const choice = (button: Button, line: string): Block => ({
    is: "buttons",
    buttons: [button],
    line,
  });
  const stale = {
    "stale-sheet":
      "The recovery key from the attempt that stopped opens nothing: its secret lived in memory only. Setting up again makes a new key.",
    "stale-recovery-key":
      "The new recovery key from the recovery that stopped opens nothing. Start again and type the recovery key you used.",
  };
  return screen("first", "Pardner needs a relay of your own", [
    text(
      "The relay is a small server you run yourself. It carries your messages, encrypted, between your devices and your bots.",
    ),
    ...(note ? [text(stale[note], "stale")] : []),
    choice(
      { act: "open-first", text: "This is my first device", prominent: true },
      "For a relay just made with pardner relay init. This Mac becomes your first device and makes your recovery key. You need the relay's address, key and enrolment secret.",
    ),
    choice(
      { act: "open-join", text: "I already use Pardner on another device" },
      `Your other device approves this ${device}. You need the three values its Devices screen shows under Add a device.`,
    ),
    choice(
      { act: "open-recover", text: RECOVER },
      "For when every device of yours is lost. You need your recovery key: its public part and the secret you wrote down.",
    ),
  ]);
}

/** A field of a form: `error` stands where the hint does while the field is the one refused. */
function input(
  state: PairingState,
  name: FieldName,
  title: string,
  hint: string,
  refusal: [Refused, string],
  look: { placeholder?: string; mono?: true; secret?: true; pastes?: true } = {},
): Block {
  return {
    is: "field",
    name,
    value: state.values[name],
    title,
    label: title,
    hint,
    error: state.refused === refusal[0] ? refusal[1] : undefined,
    ...look,
  };
}

/** The line of a request that belongs to no field. */
const problemOf = ({ problem }: PairingState): Block[] =>
  problem === undefined ? [] : [text(problem, "problem")];

function formEnd(state: PairingState, submit: Button, back = BACK): Block[] {
  return [
    ...problemOf(state),
    buttons(back, {
      ...submit,
      prominent: true,
      submit: true,
      ...(state.working && { disabled: true }),
    }),
  ];
}

const ADDRESS = { placeholder: "relay.example.net:7443" };
const KEY = { placeholder: "04…", mono: true } as const;

const firstDevice = (state: PairingState) =>
  form("first-device", "Your first device", [
    input(
      state,
      "address",
      "Relay address",
      "The address pardner relay serve listens on, as host:port.",
      ["address", ADDRESS_ERROR],
      ADDRESS,
    ),
    input(
      state,
      "relayKey",
      "Relay public key",
      "pardner relay init prints it: 130 hexadecimal characters.",
      ["relayKey", KEY_ERROR],
      KEY,
    ),
    input(
      state,
      "secret",
      "Enrolment secret",
      "pardner relay init prints it too: 64 hexadecimal characters. It is used once and never stored.",
      ["enrolmentSecret", "The enrolment secret must be 64 hexadecimal characters."],
      { secret: true },
    ),
    input(
      state,
      "name",
      "Your name",
      "Your name, the same on all your devices.",
      ["name", "Use up to 64 characters, with no hidden characters and no @."],
      { placeholder: "Your name" },
    ),
    ...formEnd(state, { act: "set-up", text: "Set up", label: "Set up with this relay" }),
  ]);

const joinForm = (state: PairingState, device: Device) =>
  form("join", `Add this ${device} to your devices`, [
    // The camera is the iPhone's: it reads the code the other device shows, and fills the three fields.
    ...(device === "iPhone" && state.scans
      ? [wide({ act: "scan", text: "Scan QR code", ...(state.working && { disabled: true }) })]
      : []),
    input(
      state,
      "joinAddress",
      "Relay address",
      "The first value your other device shows under Add a device, as host:port.",
      ["address", ADDRESS_ERROR],
      ADDRESS,
    ),
    input(
      state,
      "joinKey",
      "Relay public key",
      "The second value: 130 hexadecimal characters.",
      ["relayKey", KEY_ERROR],
      KEY,
    ),
    input(
      state,
      "person",
      "Person id",
      "The third value: 64 hexadecimal characters.",
      ["person", "The person id is 64 hexadecimal characters."],
      { mono: true },
    ),
    input(
      state,
      "joinName",
      `This ${device}'s name`,
      `Your other device shows it when you add this ${device}. Change it if you like.`,
      ["name", "A name is 1 to 64 bytes, with no hidden character and no space at either end."],
      { placeholder: `Name of this ${device}` },
    ),
    ...formEnd(state, { act: "join", text: "Join", label: "Join with these values" }),
  ]);

/** Keys, the recovery key and entry 0 are being made, then the sheet waits for the person. A join makes keys and no sheet. */
function making(joins: boolean, device: Device): Screen {
  const label = joins ? "Cancel joining" : "Cancel the setup";
  return screen("setting-up", joins ? "Joining" : "Setting up", [
    text(
      joins
        ? `Making this ${device}'s keys…`
        : `Making this ${device}'s keys and your recovery key. The recovery sheet opens when they are ready.`,
    ),
    buttons({ act: "cancel", text: "Cancel", label }),
  ]);
}

/** The body of the wait while no dial has reached the relay, naming the stored relay; else the usual one. */
function waitText({ reachable, relay, light }: PairingState["link"], device: Device): string {
  if (reachable || !relay)
    return `Connecting to your relay. This ${device} sends your first entry on every connection until the relay places it.`;
  return light === "other-key"
    ? `The relay at ${relay.address} answered with another key. Check the relay key, then Cancel to type it again.`
    : `Nothing answers at ${relay.address}. Check the address and that the relay is running, then Cancel to type it again.`;
}

/** The wait's Cancel, with what the last one answered. */
function cancelPart({ note, link: { light, relay } }: PairingState): Block[] {
  const cancel = buttons({ act: "cancel", text: "Cancel", label: "Cancel the setup" });
  if (note === undefined) return [cancel];
  if (note.is === "failed") return [text(note.why, "problem"), cancel];
  if (note.is === "wait-for-answer")
    return [
      text("The relay can be reached and has not answered yet. You can cancel once it answers."),
      cancel,
    ];
  const heading =
    light === "other-key" && relay
      ? `Another key answered at ${relay.address}.`
      : "The relay does not answer.";
  return [
    {
      is: "warning",
      blocks: [
        text(heading, "heading"),
        text(
          "The relay may already hold your first entry and then has an owner nobody holds. The way back is pardner relay init on a new directory, or later the recovery sheet.",
          "status",
        ),
        buttons(
          { act: "keep-waiting", text: "Keep waiting", label: "Keep waiting for the relay" },
          {
            act: "erase-and-cancel",
            text: "Erase and cancel",
            label: "Erase this setup and cancel",
            prominent: true,
          },
        ),
      ],
    },
  ];
}

function enrolling(state: PairingState, asksSecret: boolean, device: Device): Screen {
  if (!asksSecret)
    return screen("enrolling", "Waiting for your relay", [
      text(waitText(state.link, device)),
      ...cancelPart(state),
    ]);
  return screen("enrolling", "The relay did not take the enrolment secret", [
    text(
      "Either the secret was mistyped or the relay already has an owner. Type the enrolment secret again; your keys and recovery key stay as they are.",
    ),
    {
      is: "field",
      name: "retyped",
      value: state.values.retyped,
      label: "Enrolment secret",
      placeholder: "Enrolment secret, 64 hexadecimal characters",
      secret: true,
      error: state.retypeProblem,
    },
    buttons({
      act: "retype",
      text: "Send the secret",
      label: "Send the enrolment secret again",
      prominent: true,
      submit: true,
      ...(state.working && { disabled: true }),
    }),
    ...cancelPart(state),
  ]);
}

function joining(phase: Extract<Phase, { is: "joining" }>, device: Device): Screen {
  const { pairingString, shortForm, waiting, name } = phase;
  const copy: Button = { act: "copy", text: "Copy", label: "Copy the pairing string" };
  const share: Button = { act: "share", text: "Share…", label: "Share the pairing string" };
  return screen("joining", `Add this ${device} from your other device`, [
    text("On your other device, open Devices, choose Add a device and paste this pairing string."),
    { is: "string", text: pairingString, label: "Pairing string" },
    // An iPhone also sends it by AirDrop, where the clipboard does not reach the Mac.
    device === "iPhone" ? wide(copy, share) : buttons(copy),
    {
      is: "device",
      name,
      shortForm,
      check: name
        ? "Check that your other device shows this name and this short form."
        : `Check that your other device shows this short form before it adds this ${device}.`,
    },
    text(
      waiting ? "Waiting for your other device to add this one" : "Connecting to your relay…",
      "status",
    ),
    buttons({ act: "cancel", text: "Cancel", label: "Cancel joining" }),
  ]);
}

/** A state with a message and the actions the link allows in it. */
function deadEnd(
  state: PairingState,
  device: Device,
  is: Screen["is"],
  title: string,
  said: string,
  ...actions: Button[]
): Screen {
  return screen(is, title, [
    text(said),
    ...actions.map((action) => buttons(action)),
    ...(state.pairAgainFailed
      ? [text(`Pardner could not pair this ${device} again. Try again.`, "problem")]
      : []),
  ]);
}

/** The recovery's form. Its dead ends' old keys are erased before the recovery key is asked for. */
function recoverForm(state: PairingState): Screen {
  const { phase } = state.link;
  const erases = phase.is === "removed" || phase.is === "keys-missing";
  return form("recover", RECOVER, [
    text("Paste what Copy gave when you wrote your recovery key down, or type the three values."),
    ...(erases
      ? [
          text(
            "Continue erases this Mac's old device keys and pairing, then asks for your recovery key.",
            "status",
          ),
        ]
      : []),
    input(
      state,
      "recoverPerson",
      "Person id",
      "64 hexadecimal characters.",
      ["person", "The person id is 64 hexadecimal characters."],
      { mono: true, pastes: true },
    ),
    input(state, "recoverAddress", "Relay address", "As host:port.", ["address", ADDRESS_ERROR], {
      ...ADDRESS,
      pastes: true,
    }),
    input(
      state,
      "recoverKey",
      "Relay public key",
      "130 hexadecimal characters.",
      ["relayKey", KEY_ERROR],
      { ...KEY, pastes: true },
    ),
    ...formEnd(
      state,
      { act: "recover", text: "Continue", label: "Continue with these values" },
      { act: "back", text: "Back" },
    ),
  ]);
}

const CANCEL_RECOVERY: Button = { act: "cancel", text: "Cancel", label: "Cancel the recovery" };

/** An answer of a question: the button, and under it what it does. */
const answer = (button: Button, line: string): Block => ({
  is: "buttons",
  buttons: [button],
  line,
});

/** One key the past waits on, with its conversations; giving it up is confirmed first. */
function missingCard(
  missing: Extract<RecoveryStep, { is: "opening" }>["waiting"][number],
  confirming: boolean,
): Block {
  const { key, isCurrent, epochs } = missing;
  const lines = conversations(epochs);
  const gone = "I no longer have this key";
  const type: Button = {
    act: "earlier-key",
    text: "Type the key",
    label: `Type the recovery key ${short(key)}`,
    prominent: true,
  };
  const askGone: Button = {
    act: "ask-give-up",
    text: gone,
    label: `I no longer have the recovery key ${short(key)}`,
    key,
  };
  const confirmation: Block = {
    is: "warning",
    blocks: [
      text(unreadable(lines), "status"),
      buttons(
        { act: "type-instead", text: "Type the key" },
        { act: "give-up", text: gone, prominent: true },
      ),
    ],
  };
  const choice = confirming ? confirmation : buttons(type, ...(isCurrent ? [] : [askGone]));
  return {
    is: "card",
    key,
    blocks: [
      text(missingLine(missing), "plain"),
      ...(lines.length ? [text(lines.join("\n"), "lines")] : []),
      choice,
    ],
  };
}

function refusal({ why, stored }: Extract<RecoveryStep, { is: "refused" }>): Block[] {
  const words = REFUSALS[why];
  const { typeAgain } = words;
  // A log behind the floor is one reason before and after a reset is stored: what it offers differs.
  const [cancel, quit] = stored ? [false, true] : [words.cancel, words.quit];
  const said = why === "older-log" && !stored ? `${words.text} ${NOTHING_SENT}` : words.text;
  const quits = [
    text(
      "Pardner cannot finish this recovery now. Quit Pardner: your recovery key and this Mac's keys stay as they are.",
      "status",
    ),
    buttons({
      act: "quit-recovery",
      text: "Quit recovery and keep this Mac as it is",
      label: "Quit the recovery and keep this Mac as it is",
    }),
  ];
  return [
    text(said),
    ...(typeAgain
      ? [
          buttons({
            act: "another-key",
            text: "Type the key",
            label: "Type a recovery key",
            prominent: true,
          }),
        ]
      : []),
    // Cancel erases, so a stored recovery has none: it keeps every key.
    ...(cancel ? [buttons(CANCEL_RECOVERY)] : [...(quit ? quits : []), text(KEEP_KEYS, "keep")]),
  ];
}

/** The list `No` opens: a row per active device, then `Back` to the question. */
function devicesList(
  state: PairingState,
  step: Extract<RecoveryStep, { is: "ask-devices" }>,
  ticked: readonly string[],
): Screen {
  const rows = step.devices.map((device): Block => {
    const { kind, entry, note } = listRow(device, step.length);
    const said = `${kind} ${device.shortForm}, ${entry}`;
    return {
      is: "tick",
      id: device.id,
      kind,
      shortForm: device.shortForm,
      entry,
      ...(note !== undefined && { note }),
      ticked: ticked.includes(device.id),
      label: note === undefined ? said : `${said}. ${note}`,
    };
  });
  const none = !step.devices.some((device) => ticked.includes(device.id));
  return screen("recovery-choose-devices", LIST.title, [
    text(LIST.leave),
    ...rows,
    ...(step.earlier.is === "unnamed" ? [text(LIST.unnamed)] : []),
    ...problemOf(state),
    buttons(
      CANCEL_RECOVERY,
      {
        act: "devices-back",
        text: "Back",
        label: "Back to the question",
        ...(state.working && { disabled: true }),
      },
      {
        act: "keep-chosen",
        text: none ? LIST.alone : "Continue",
        prominent: true,
        ...(state.working && { disabled: true }),
      },
    ),
  ]);
}

/** The screen of a recovery's step. The key's field is drawn under `type-key`'s line (`pairing.tsx`). */
function recovery(state: PairingState, step: RecoveryStep): Screen {
  const at = (title: string, blocks: Block[]) => screen(`recovery-${step.is}`, title, blocks);
  const keep = text(KEEP_KEYS, "keep");
  const OPENING = "Opening your history";
  switch (step.is) {
    case "starting":
      return at("Recovery", [text("Pardner is preparing the recovery.")]);
    case "type-key":
      return at(state.earlier ? "Type an earlier recovery key" : "Type your recovery key", [
        text("Type the characters you wrote down. Case and dashes do not matter."),
      ]);
    case "reading":
      return at("Reading your devices", [
        text("Pardner is checking your recovery key with your relay."),
        buttons(CANCEL_RECOVERY),
      ]);
    case "ask-devices":
      if (state.choosing) return devicesList(state, step, state.choosing);
      return at("Could someone else have one of your devices?", [
        answer({ act: "keep-devices", text: "No", prominent: true }, LIST.no),
        answer(
          { act: "remove-devices", text: "Yes" },
          "Only this device stays. Every other device is removed; pair again each one you still have.",
        ),
        ...problemOf(state),
        buttons(CANCEL_RECOVERY),
      ]);
    case "ask-new-key":
      return at("Make a new recovery key?", [
        text(
          "You just typed your recovery key on this device. With a new one, the key you typed opens nothing new after the recovery is done.",
        ),
        answer(
          { act: "make-key", text: "Make a new recovery key", prominent: true },
          "A new recovery key is shown for you to write down and type back before anything is sent.",
        ),
        answer(
          { act: "keep-key", text: "Keep my recovery key" },
          "Nothing new is made. The key you typed stays your current recovery key.",
        ),
        ...problemOf(state),
        buttons(CANCEL_RECOVERY),
      ]);
    case "sending":
      return at("Recovering your devices", [
        text(
          "Pardner is sending your recovery to the relay. This Mac becomes one of your devices when the relay places it.",
        ),
        keep,
      ]);
    case "placed":
      return at(OPENING, [
        text("This Mac is one of your devices again. Pardner is opening your history."),
        keep,
      ]);
    case "opening":
      return at(OPENING, [
        ...(step.refusedKey
          ? [text("That is not one of your recovery keys, or you typed it already.", "problem")]
          : []),
        ...(step.waiting.length
          ? []
          : [text("Pardner is sealing your history to your recovery key.")]),
        ...(step.waiting.some((missing) => !missing.isCurrent)
          ? [
              text(
                "Part of your history is sealed to an earlier recovery key. Type it to open that history.",
              ),
            ]
          : []),
        ...step.waiting.map((missing) => missingCard(missing, state.givingUp === missing.key)),
        keep,
      ]);
    case "done": {
      const destroy = destroyableLine(step.destroyable);
      return at("The recovery is done", [
        ...(destroy === undefined ? [] : [text(destroy, "plain")]),
        ...(step.keep === undefined
          ? []
          : [
              text(
                "Keep the recovery key you typed to start: it is still your current recovery key.",
                "status",
              ),
            ]),
        buttons({
          act: "recovery-done",
          text: "Done",
          label: "Finish the recovery",
          prominent: true,
          submit: true,
        }),
      ]);
    }
    case "refused":
      return at(REFUSALS[step.why].title, refusal(step));
  }
}

function fault(
  state: PairingState,
  phase: Extract<Phase, { is: "fault" }>,
  device: Device,
): Screen {
  const notice = (is: Screen["is"], title: string, ...actions: Button[]) =>
    deadEnd(state, device, is, title, phase.advice, ...actions);
  switch (phase.kind) {
    case "malformed-store":
      return notice(phase.kind, "The pairing file cannot be read", PAIR_AGAIN);
    case "newer-store":
      return notice(phase.kind, "Update Pardner");
    case "keys-without-store":
    case "join-mismatch":
      return notice("needs-new-pairing", `This ${device} needs a new pairing`, PAIR_AGAIN);
    case "join-unmade":
      return notice(phase.kind, `This ${device} cannot join yet`, PAIR_AGAIN, RETRY);
    case "failed":
      return notice(phase.kind, "Something went wrong", { ...RETRY, prominent: true });
  }
}

/** What a phone's pairing screens cannot do: make the first device, or recover (design 1). */
const DESKTOP_ONLY: ReadonlySet<Act> = new Set(["open-first", "open-recover"]);

/** `screen` without the choices a phone has not. The one button left of a choice is the screen's own. */
function joinOnly(screen: Screen): Screen {
  const blocks = screen.blocks.flatMap((block): Block[] => {
    if (block.is !== "buttons") return [block];
    const kept = block.buttons.filter((button) => !DESKTOP_ONLY.has(button.act));
    if (kept.length === 0) return [];
    const only = block.line === undefined ? kept : kept.map((b) => ({ ...b, prominent: true }));
    return [{ ...block, buttons: only as Button[] }];
  });
  return { ...screen, blocks };
}

/**
 * `state` with the link's own sentences naming `device`: a phase's advice and what a request answered.
 * The link writes them of fixed words and an error's reason, never an address or a name (`advice.ts`,
 * `problem.ts`), so nothing the owner typed or another device said is renamed.
 */
function named(state: PairingState, device: Device): PairingState {
  const say = (sentence: string) => sentence.replace(/\bMac\b/g, device);
  const { phase } = state.link;
  return {
    ...state,
    ...(state.problem !== undefined && { problem: say(state.problem) }),
    ...("advice" in phase && {
      link: { ...state.link, phase: { ...phase, advice: say(phase.advice) } },
    }),
  };
}

/** The screen to draw, on the Mac or on the iPhone. */
export function screenOf(state: PairingState, device: Device = "Mac"): Screen {
  if (device === "Mac") return draw(state, device);
  return joinOnly(draw(named(state, device), device));
}

function draw(state: PairingState, device: Device): Screen {
  const { page, link } = state;
  const { phase } = link;
  const lost = (is: Screen["is"], title: string, said: string) =>
    page === "recover"
      ? recoverForm(state)
      : deadEnd(state, device, is, title, said, PAIR_AGAIN, {
          act: "open-recover",
          text: RECOVER,
        });
  switch (phase.is) {
    case "starting":
      return screen("starting", "Pardner", [text("Starting…")]);
    case "unpaired":
      if (page === "join") return joinForm(state, device);
      if (page === "first-device") return firstDevice(state);
      return page === "recover" ? recoverForm(state) : first(phase.note, device);
    case "setting-up":
    case "sheet":
      // Behind a recovery's new key sheet, the recovery prepares.
      return settingUp(phase)
        ? // A phone only ever joins, also on a page loaded anew while its keys are made.
          making(page === "join" || device === "iPhone", device)
        : recovery(state, { is: "starting" });
    case "recovering":
      return recovery(state, phase.step);
    case "enrolling":
      return enrolling(state, phase.asksSecret, device);
    case "joining":
      return joining(phase, device);
    case "removed":
      return lost(
        "removed",
        `This ${device} was removed from your devices`,
        `Another device of yours removed this ${device}. Nothing on it has been erased yet. Pair again erases this ${device}'s device keys and starts from the first screen.`,
      );
    case "keys-missing":
      return lost(
        "keys-missing",
        `This ${device}'s keys are missing`,
        `Pardner remembers a pairing, but the device keys that belong to it are gone, as after a restore from a backup. Pair again makes this ${device} a new device; remove the old entry from another device of yours.`,
      );
    case "put-back":
      return deadEnd(
        state,
        device,
        "put-back",
        "Your relay was put back",
        phase.advice,
        PAIR_AGAIN,
      );
    case "link-faulted":
      return deadEnd(
        state,
        device,
        "link-faulted",
        "The relay connection faulted",
        phase.advice,
        PAIR_AGAIN,
      );
    case "fault":
      return fault(state, phase, device);
    case "paired":
      // The window draws its frame instead.
      return form("paired", "", []);
  }
}
