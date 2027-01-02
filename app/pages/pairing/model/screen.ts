/**
 * The screen of each phase before the device is paired (P9 design 4.2), as data: its title, its blocks and what each button does. The
 * words are this file's, the advice of a dead end is the link's.
 */
import type { Device, Phase, RecoveryStep } from "../../../host-interface.ts";
import { ADDRESS_FORM, ADDRESS_RULE, NAME_RULE_NO_AT } from "../../shared/sentences.ts";
import { UPDATE_WORDS } from "../../updates/together.ts";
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
  | "open-recover"
  | "back"
  | "scan"
  | "enter"
  | "confirm"
  | "decline"
  | "start-again"
  | "cancel"
  | "erase-and-cancel"
  | "keep-waiting"
  | "pair-again"
  | "retry"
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
      tone:
        | "muted"
        | "plain"
        | "heading"
        | "stale"
        | "problem"
        | "status"
        | "keep"
        | "lines"
        | "code";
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
      /** A block of lines pasted here is the recovery's public part (`Pairing.paste`). */
      pastes?: true;
    }
  /** The buttons side by side, or one with the line under it that says what it does; `wide`, across the screen. */
  | { is: "buttons"; buttons: Button[]; line?: string; wide?: true }
  | { is: "warning"; blocks: Block[] }
  /** What belongs to one recovery key the past waits on. */
  | { is: "card"; key: string; blocks: Block[] }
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
    | "name"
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
const PERSON_ERROR = "The person id is 64 hexadecimal characters.";
/** Why a text was refused, under its field. */
const ENTRY_ERRORS: Partial<Record<Refused, string>> = {
  "not-a-text": "This is not a text from Pardner. Copy it again from your other device.",
  damaged: "This text is cut or changed. Copy the whole of it and paste it again.",
  address: "The address in this text cannot be read. Make a new text.",
  relayKey: "This is the text of another relay. Paste the one your relay printed.",
  "device-text": "This text adds a device to a person. Paste the one your relay printed.",
  "first-device": "This is the text of a new relay. Start on a Mac and paste it there.",
  notReady: "Pardner cannot start this now.",
};
const KEY_ERROR = "The relay key must be 64 hexadecimal characters.";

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

const entryField = ({ values, refused }: PairingState): Block => ({
  is: "field",
  name: "entry",
  value: values.entry,
  label: "Paste the text",
  placeholder: "Paste the text",
  mono: true,
  error: refused && ENTRY_ERRORS[refused],
});

function first(
  state: PairingState,
  note: Extract<Phase, { is: "unpaired" }>["note"],
  device: Device,
): Screen {
  const stale = {
    "stale-sheet":
      "The recovery key from the attempt that stopped opens nothing: its secret lived in memory only. Setting up again makes a new key.",
    "stale-recovery-key":
      "The new recovery key from the recovery that stopped opens nothing. Start again and type the recovery key you used.",
  };
  return screen("first", "Welcome to Pardner", [
    text(
      device === "iPhone"
        ? "Scan the QR code of Add a device on your other device, or paste its text."
        : "Paste the text from Add a device on your other device, or the one your new relay printed.",
    ),
    ...(note ? [text(stale[note], "stale")] : []),
    // The camera is the iPhone's.
    ...(device === "iPhone" && state.scans
      ? [wide({ act: "scan", text: "Scan QR code", ...(state.working && { disabled: true }) })]
      : []),
    entryField(state),
    ...problemOf(state),
    buttons(send(state, { act: "enter", text: "Continue" })),
    buttons({ act: "open-recover", text: RECOVER }),
  ]);
}

/** A field of a form: `error` stands where the hint does while the field is the one refused. */
function input(
  state: PairingState,
  name: FieldName,
  title: string,
  hint: string,
  refusal: [Refused, string],
  look: { placeholder?: string; mono?: true; pastes?: true } = {},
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

/** The screen's own button, off while its request is on its way. */
const send = ({ working }: PairingState, button: Button): Button => ({
  ...button,
  prominent: true,
  submit: true,
  ...(working && { disabled: true }),
});

function formEnd(state: PairingState, submit: Button, back = BACK): Block[] {
  return [...problemOf(state), buttons(back, send(state, submit))];
}

const ADDRESS = { placeholder: "relay.example.net:7443" };
const KEY = { mono: true } as const;

const nameForm = (state: PairingState) =>
  form("name", "What is your name?", [
    text("You are the first person on this relay."),
    {
      is: "field",
      name: "name",
      value: state.values.name,
      label: "Your name",
      placeholder: "Your name",
      error: state.refused === "name" ? NAME_RULE_NO_AT : undefined,
    },
    ...formEnd(state, { act: "enter", text: "Continue" }),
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
  if (relay?.update) return UPDATE_WORDS[relay.update];
  if (reachable || !relay)
    return `Connecting to your relay. This ${device} sends your first entry on every connection until the relay places it.`;
  return light === "other-key"
    ? `The relay at ${relay.address} answered with another key. Cancel to paste the text your relay printed again.`
    : `Nothing answers at ${relay.address}. Check the address and that the relay is running, then Cancel to paste the text again.`;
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
  return screen("enrolling", "Paste your relay's text again", [
    text(
      "The relay did not take your first entry. Paste the text pardner relay init printed; your keys and recovery key stay as they are. A relay that already has its first person takes no other.",
    ),
    entryField(state),
    ...problemOf(state),
    buttons(send(state, { act: "enter", text: "Continue" })),
    ...cancelPart(state),
  ]);
}

/** The new device's screens (entry design 7). `reading` comes before the question and `closed`. */
function entering(
  { link }: PairingState,
  phase: Extract<Phase, { is: "entering" }>,
  device: Device,
): Screen {
  const { address, name, code, asking, reading, closed, unanswered, unlisted } = phase;
  const cancel: Button = { act: "cancel", text: "Cancel", label: "Cancel joining" };
  const again: Button = { act: "start-again", text: "Start again" };
  /** A read that failed: `next` is what reads the list again, which after a paste only `Yes` does. */
  const missed = (next: string): Block[] =>
    unlisted
      ? [
          text(
            `Your relay's list of devices cannot be read, or does not hold this ${device}. ${next}`,
            "problem",
          ),
        ]
      : [];
  const retrying = "Pardner is still trying.";
  const wait = (title: string, said: string, ...more: Block[]) =>
    screen("entering", title, [text(said), ...more, buttons(cancel)]);
  const silent = () =>
    wait(
      "Your relay does not answer",
      `Pardner is trying ${address}. Check that the relay is running and that this ${device} can reach it.`,
    );
  // Only the connection that reads the log can be asked for a newer Pardner.
  const update = link.relay?.update;
  if (reading && update) return wait("Joining", UPDATE_WORDS[update]);
  if (reading) return unanswered ? silent() : wait("Joining", "Reading your devices…");
  if (asking)
    return screen("entering", `Does your other device say “${name}” is added?`, [
      text("Look at it before you answer. If it says nothing, someone may have changed the text."),
      ...missed("Answer Yes to read it again."),
      // No `submit`: a Return answers nothing.
      buttons({ act: "decline", text: "No" }, { act: "confirm", text: "Yes", prominent: true }),
    ]);
  if (code)
    return screen("entering", "Type this code on your other device", [
      text(code, "code"),
      text(`Your other device asks for it to add this ${device}.`),
      ...missed(retrying),
      ...(closed
        ? [text("If your other device no longer asks for this code, start again.", "problem")]
        : []),
      closed ? buttons(cancel, again) : buttons(cancel),
    ]);
  if (closed)
    return screen("entering", "This text is closed or was already used", [
      text("Make a new one on your other device."),
      buttons({ ...again, prominent: true }),
    ]);
  return unanswered ? silent() : wait("Joining", "Connecting to your relay…", ...missed(retrying));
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
      ["person", PERSON_ERROR],
      { mono: true, pastes: true },
    ),
    input(state, "recoverAddress", "Relay address", ADDRESS_FORM, ["address", ADDRESS_RULE], {
      ...ADDRESS,
      pastes: true,
    }),
    input(state, "recoverKey", "Relay key", "64 hexadecimal characters.", ["relayKey", KEY_ERROR], {
      ...KEY,
      pastes: true,
    }),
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
  const OPENING_HISTORY = "This Mac is one of your devices again. Pardner is opening your history.";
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
      return at(OPENING, [text(OPENING_HISTORY), keep]);
    case "opening":
      return at(OPENING, [
        // No key to type and not done: the renew that holds every secret is on its way (keys design 4).
        ...(step.waiting.length ? [] : [text(OPENING_HISTORY)]),
        ...(step.refusedKey
          ? [text("That is not one of your recovery keys, or you typed it already.", "problem")]
          : []),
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
      return notice("needs-new-pairing", `This ${device} needs a new pairing`, PAIR_AGAIN);
    case "failed": {
      const out = phase.pairAgain ? [{ ...PAIR_AGAIN, prominent: undefined }] : [];
      return notice(phase.kind, "Something went wrong", { ...RETRY, prominent: true }, ...out);
    }
  }
}

/** `screen` without what a phone cannot do: recover (design 1). */
const phoneOnly = (screen: Screen): Screen => ({
  ...screen,
  blocks: screen.blocks.filter(
    (block) => block.is !== "buttons" || block.buttons.some((b) => b.act !== "open-recover"),
  ),
});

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
  return phoneOnly(draw(named(state, device), device));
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
    case "entering":
      return entering(state, phase, device);
    case "unpaired":
      if (page === "name") return nameForm(state);
      return page === "recover" ? recoverForm(state) : first(state, phase.note, device);
    case "setting-up":
    case "sheet":
      // Behind a recovery's new key sheet, the recovery prepares.
      return settingUp(phase)
        ? // A join sends its text from the first screen; a phone only ever joins, also on a page loaded anew.
          making((page === "first" && state.working) || device === "iPhone", device)
        : recovery(state, { is: "starting" });
    case "recovering":
      return recovery(state, phase.step);
    case "enrolling":
      return enrolling(state, phase.asksSecret, device);
    case "removed":
      return lost(
        "removed",
        `This ${device} was removed from your devices`,
        `Another device of yours removed this ${device}. Pardner erases the copy of the conversation it kept here. Pair again erases this ${device}'s device keys and starts from the first screen.`,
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
