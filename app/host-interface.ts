/**
 * Every message between a page, the main process and the link (design 3.5), written once: the
 * requests, each with the shape of its argument (the router checks a page's argument with it, and
 * the page's type is read off it) and the type of its answer; the events a page receives; and the
 * window kinds, with the messages each may send and hear. The main side reads the tables; a page
 * imports types only (its `window.host` is `HostOf` its window's kind, picked from `HostApi`). `window-host.ts` builds that
 * object from these tables, for the Mac's preload and the iPhone's page. A page that needs a message this file lacks
 * stops its part: the change is a unit of the base (design 3.5).
 *
 * The source of each message is in a private table (the plan's notes).
 *
 * An id is lowercase hex (a channel, device, bot, person or blob 32 bytes, a message's name 16),
 * bytes cross as `Uint8Array` and a time is milliseconds since the epoch. An answer with several outcomes,
 * a refusal among them, is a union on the word `is`.
 */

import type { Note } from "../src/notification/notes.ts";
import { MODES, planBeside } from "../src/protocol/bot-state.ts";
import type { EntryTextRefusal } from "../src/protocol/entry-text.ts";
import { MAX_BLOB, SEAL_OVERHEAD } from "../src/protocol/files.ts";
import { NOTIFY_TOGGLES } from "../src/protocol/notify-toggles.ts";
import { MAX_CHANNEL_NAME, MAX_ICON } from "../src/protocol/profile-rules.ts";
import {
  isPushToken,
  isPushTopic,
  PUSH_ENVELOPE_MAX,
  PUSH_ENVIRONMENTS,
} from "../src/protocol/push.ts";
import {
  bytes,
  codePoints,
  type Form,
  flag,
  hex,
  int,
  list,
  maybe,
  type Of,
  object,
  only,
  record,
  type Shape,
  text,
  union,
  visibleCodePoints,
  word,
} from "../src/protocol/shape.ts";
import type { RowName } from "../src/protocol/table.ts";
import {
  MAX_NOTE,
  PANELS,
  REPOSITORY_LIMIT,
  RUN_LIMIT,
  WORK_STATES,
  type WorkState,
} from "../src/protocol/words.ts";
import type { Entry } from "./composer-rules.ts";
import { isAnswerWord } from "./word-rules.ts";

/** What a thread asks of the owner: a request waits for an answer, or a reply is not read once the turn is over (`attentionOf`, the board's own rules). */
const attention = word("waiting", "unread");
export type Attention = Of<typeof attention>;
/** The arc of a thread that runs: it turns while the thread works, and stands still for a queued prompt or an offline bot. */
const work = word("running", "still");
export type Work = Of<typeof work>;
/** A thread's status that is said: any but `active`. */
const tabStatus = word(
  ...WORK_STATES.filter((state): state is Exclude<WorkState, "active"> => state !== "active"),
);
export type TabStatus = Of<typeof tabStatus>;

const MAX_TEXT = 1_048_576; // the protocol's frame limit, in bytes: more units never fit
/** The most of a search's query a request for a row carries. */
export const MAX_WORDS = 200;
export const MAX_FILE = MAX_BLOB - SEAL_OVERHEAD; // the relay's largest blob less the seal's tag
/** The heights `window:fit` takes, in pixels. */
export const FIT = { least: 100, most: 4000 } as const;
/** A person's picture: the most a profile carries. */
export const MAX_PICTURE = MAX_ICON;
/** A bot's avatar, which the app alone keeps: a 256 pixel PNG of noise is 263,473 bytes (P9 design 4.1). */
export const MAX_BOT_AVATAR = 300_000;
/** The longest text `devices:qr` draws, in UTF-16 units: an entry's text is about 170. */
export const MAX_QR_TEXT = 1024;
/** The picked picture file `picture:convert` takes. */
export const MAX_PICTURE_SOURCE = 32_000_000;
/** A message's files at most: the contract's own limit of `channels:send`. */
export const MAX_FILES = 256;
/** A composer's draft text, in UTF-16 units: the field takes a paste up to it (P7 plan 5.5; 1 MB a frame cost about 0.9 ms of the main process, probe Q7). */
export const MAX_DRAFT = 4 * 1024 * 1024;
/** The thumbnail of an image of the composer's row, which the page makes and sends once: a few kilobytes at 128 px. */
export const MAX_THUMBNAIL = 65_536;
const id = hex(32);
/** The most tabs a window holds that a request names; a page's own claim, checked against the window's list. */
const MAX_TABS = 4096;
/** A tab's id is its view's `webContents.id`. */
const tabId = int(1, 2 ** 31 - 1);
/** A point of the screen, in points: negative on a screen left of or above the main one. */
const coordinate = int(-1_000_000, 1_000_000);
const section = hex(16); // a section's id is 16 random bytes (`HEX_ID` of `src/protocol/profile.ts`), a channel's 32
// A channel's name is ASCII, so its units are its characters; which characters is the link's to judge (`src/protocol/profile.ts`).
const channelName = text(MAX_CHANNEL_NAME, 1);
const ref = object({ device: id, name: hex(16) });
const file = object({ bytes: bytes(MAX_FILE), type: text(255, 1), name: text(255, 1) });
// A folder's name, which is how a subfolder holding a repository is named.
const folderName = text(REPOSITORY_LIMIT, 1);
// Every toggle of `NOTIFY_TOGGLES`, so that one added there is taken here too
const notifyFlags = Object.fromEntries(
  NOTIFY_TOGGLES.map((toggle) => [toggle, maybe(flag)]),
) as Record<(typeof NOTIFY_TOGGLES)[number], Form<boolean | undefined>>;
const subject = object({ channel: id, thread: maybe(text(200)), repository: maybe(folderName) });
/**
 * A thread that has its own window: its channel, and the thread's key as the pages hold it (`refKey` of its root). The fields of a thread
 * window's content and of a tab the main process keeps across a quit (`desktop/main/windows-file.ts`).
 */
export const detachedThread = { channel: id, thread: text(200, 1) };
export type DetachedThread = { [K in keyof typeof detachedThread]: Of<(typeof detachedThread)[K]> };
const about = maybe(subject); // a panel request's subject
/** The bounds of the three fields of a recovery. */
export const address = text(255, 1);
export const relayKey = text(200, 1);
export const person = text(256, 1);
/** A person as the persons' menu lists them (persons design, P2 and P7). */
export interface PersonRow {
  /** Their name inside the app, which `persons:switch` and `persons:remove` take. */
  person: string;
  /** Their name and picture, as this device last read them; absent where it never did. */
  name?: string;
  picture?: Uint8Array;
  /** The person in use. */
  current?: true;
  /** What their row says under the name: they are not set up, or something is wrong. */
  mark?: "not-set-up" | "removed" | "keys-missing" | "fault" | "not-removed";
  /** What waits for a person not in use, on the Mac; absent for none. */
  waiting?: number;
}
/** What a person is called in a menu: their name, else their number. */
export const personLabel = ({ person, name }: Pick<PersonRow, "person" | "name">): string =>
  name ?? `Person ${person}`;
/** Whether a person is one to switch to: one whose removal did not end is not. */
export const staying = ({ mark }: Pick<PersonRow, "mark">): boolean => mark !== "not-removed";
/** Said where no person can be added, by the menu's page and by the app's own menu. */
export const NOT_ADDED = "Pardner cannot add a person now.";
/** What is said of a removal that did not end, before the person's name; said by a page or, once it is gone, by the app. */
export const NOT_REMOVED = "Pardner could not remove";
const inChannel = object({ channel: id });
const inPlace = object({ channel: id, root: maybe(ref), open: maybe(flag) }); // `open`: the channel read without its `Done` threads
const pictureUpTo = (most: number) => maybe(union(word("remove"), bytes(most))); // absent keeps it
// A bot's card (bot card design 4): a field that is absent does not change, and `null` removes it. The lengths are a
// note's too (`bots:set-note`), so that an old copy never fails the contract; the bot checks each value with the profile's codec.
const cardName = text(64, 1);
const cardDescription = text(1024, 1);
const cardEdit = {
  bot: id,
  name: maybe(union(only(null), cardName)),
  description: maybe(union(only(null), cardDescription)),
  picture: maybe(union(only(null), bytes(MAX_PICTURE))),
};
// The sessions board's read marks: by `<channel>/<thread>`, a thread's key being its opening message's sender and
// name, the time of the last reply seen. A bot's clock may be far ahead, so any safe time is one.
export const MAX_MARKS = 4096;
/** The most threads one `history:drop` names to keep. */
export const MAX_KEPT = 4096;
/** The name of the app's own channel for the panels' requests (files and GitHub panels design, section 4). */
export const PANELS_NAME = "panels";
const time = int(0, Number.MAX_SAFE_INTEGER);
const matching = (pattern: RegExp): Shape<string> => ({
  is: (v): v is string => typeof v === "string" && pattern.test(v),
});
const THREAD = "[0-9a-f]{64}/[0-9a-f]{96}"; // `<channel>/<thread key>`
/** A person's name inside the app (persons design, P1): a number that counts from 1 and that JavaScript holds exactly. */
export const localPerson = matching(/^[1-9]\d{0,8}$/);
const threadPath = matching(new RegExp(`^${THREAD}$`));
const read = object({ floor: time, marks: record(time, MAX_MARKS, threadPath) });
// The repository view's picks: by `<channel>/<bot>`, the name of the subfolder whose repository the owner chose.
const picks = record(text(255, 1), 4096, matching(/^[0-9a-f]{64}\/[0-9a-f]{64}$/));
// The states each channel's conversation shows (thread state design 7).
const stateFilters = record(
  list(word("active", "verify", "publish", "done"), 4, 1),
  4096,
  matching(/^[0-9a-f]{64}$/),
);
/** The most channels whose fold the settings hold; a merge past it drops the ones pressed longest ago (`main/prefs-store.ts`). */
export const MAX_FOLDS = 4096;
// The sessions board's folds by channel (issue 620): `folded` shuts a heading in `To verify` and `To publish`, `openInActive` opens it
// in `Active`. A change holds the channel's whole entry, `{}` to remove it.
const folds = record(
  object({ folded: maybe(only(true)), openInActive: maybe(only(true)) }),
  MAX_FOLDS,
  id,
);
// A notification's id, so that the main process reads a press's channel and thread off it:
// `<channel>/<thread key>/<request's key>` for a request that waits, `done/<channel>/<thread key>/<uuid>` for work that ended and
// `checks/<channel>/<thread key>/<uuid>` for a pull request's checks that did. The uuid is lowercase, as `crypto.randomUUID()` writes it.
const UUID = "[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
const noticeId = matching(
  new RegExp(`^(?:${THREAD}/[0-9a-f]{96}|(?:done|checks)/${THREAD}/${UUID})$`),
);

// A composer's place (P7 plan 5.5): a channel's, one of its threads' by the thread's key, and a new thread's that a panel writes.
// `bot` is the one a panel's new thread is for: each has its own draft, so that one bot's text and ticks never reach another.
const place = object({ channel: id, thread: maybe(text(200)), panel: maybe(flag), bot: maybe(id) });
const draftId = text(64, 1); // what the store names a file or an entry by
// What a panel ticks (P8 plan 4): a reference a message names, never bytes. A title and a subject are GitHub's words.
const tickedItem = union(
  object({ is: word("path"), path: text(MAX_TEXT, 1) }),
  object({
    is: word("pull", "issue"),
    number: int(1, Number.MAX_SAFE_INTEGER),
    title: text(MAX_TEXT),
    url: text(MAX_TEXT),
    // What the code host writes before a change request's number, and what it calls one: both for a host that is not GitHub, whose
    // words the app holds.
    sign: maybe(text(MAX_TEXT)),
    change: maybe(text(MAX_TEXT)),
  }),
  // `in`: the subfolder whose repository the commit is of, when the bound folder holds its repositories in subfolders
  object({ is: word("commit"), sha: text(64, 1), subject: text(MAX_TEXT), in: maybe(folderName) }),
);
// The bot whose machine an item is on, and the folder its list was of (for the repository view the repository, with the subfolder when the bot selected one).
const tickedSource = object({ bot: id, folder: maybe(text(MAX_TEXT)) });

// A search's run: the page starts at `Date.now()` (about 1.8e12) so that a number never falls below the last the link served
const runNumber = int(0, Number.MAX_SAFE_INTEGER);

export type Ref = Of<typeof ref>;
export type PlaceRef = Of<typeof place>;
export type TickedItem = Of<typeof tickedItem>;
export type TickedSource = Of<typeof tickedSource>;
export type Json = null | boolean | number | string | Uint8Array | Json[] | { [key: string]: Json };

/** A message's images, as the content's `images` writes them (`app/link/writers.ts`): the list's order is the order of the images, each named by its file. */
const imageList = list(object({ name: text(255, 1) }), 256);
/** The fields of a text and of a prompt, apart from their files: a composer sends them without, and the store adds its own. */
const textMessage = {
  is: word("text"),
  channel: id,
  thread: maybe(ref),
  text: text(MAX_TEXT),
  images: maybe(imageList),
};
/**
 * What a new thread starts with, chosen in its window (new thread window design, section 4): the four values of a channel's defaults, in
 * the wire shape of a channel's state (`SessionChoice`): plan with bypass is mode `bypass` with `plan: true`, and `plan` is `true` beside `bypass` alone.
 * The two texts are counted in code points and refuse the hidden ones, as the bot's reader of a start does (`defaultsOf`).
 */
const startFields = object({
  model: visibleCodePoints(128, 1),
  effort: visibleCodePoints(32, 1),
  mode: word(...MODES),
  plan: maybe(flag),
});
export type StartChoice = Of<typeof startFields>;
const startChoice: Shape<StartChoice> = {
  is: (v): v is StartChoice => startFields.is(v) && planBeside(v.plan, v.mode),
};
const promptMessage = {
  is: word("prompt"),
  channel: id,
  bot: id,
  thread: maybe(ref),
  text: text(MAX_TEXT),
  images: maybe(imageList),
  start: maybe(startChoice), // a new thread's own start: the main process writes it (`start:send`), no page's send carries one
};

/**
 * What a panel's request carries beside its name (a control with `panel`, messages design 9): `channels:send`'s alone, so a
 * composer's draft carries none. A title and a text have the frame's length, so that the writer's `too-long` and the bot's own
 * limits are what answer a long one.
 */
const panelFields = {
  sha: maybe(text(64, 1)), // `commit`
  item: maybe(word("issue", "pull")), // `github-item`, with `number`
  number: maybe(int(1, Number.MAX_SAFE_INTEGER)),
  title: maybe(text(MAX_TEXT)), // `issue`, with the four below
  body: maybe(text(MAX_TEXT)),
  by: maybe(text(256, 1)),
  template: maybe(object({ file: text(255, 1), oid: text(64, 1) })),
  expect: maybe(text(64, 1)), // `update`: the newer version the owner was shown, which the bot installs only when it is still its newest
  restart: maybe(word("now", "wait")), // `update`: what its restart does with the work running (#632)
  // By the index of a form's elements (`IssueAnswers`). A template is at most 64 KiB, so no list is longer.
  answers: maybe(
    record(union(text(MAX_TEXT), list(text(MAX_TEXT), 65_536), list(flag, 65_536)), 256),
  ),
  // `agent` (#617), the two below: the run its step's line names, and, after the first answer, what the agent's view already holds
  run: maybe(text(RUN_LIMIT, 1)),
  have: maybe(text(4096, 1)),
  // `card` (bot card design 2): the changed fields, and a Mac's old copy, which counts while the bot holds no card.
  // `picture: true` names the request's one file.
  card: maybe(
    object({
      name: maybe(union(only(null), cardName)),
      description: maybe(union(only(null), cardDescription)),
      picture: maybe(union(only(null), only(true))),
    }),
  ),
  seed: maybe(
    object({
      name: maybe(cardName),
      description: maybe(cardDescription),
      picture: maybe(only(true)),
    }),
  ),
};

/** A button's or a menu's command to a bot, with its fields (messages design 9): a `set`, a `stop`, an `open` or a panel's request. */
const controlMessage = {
  is: word("control"),
  channel: id,
  bot: id,
  thread: maybe(ref),
  do: maybe(word("set", "stop", "open")),
  folder: maybe(union(only(null), text(4096, 1))), // of a `set`: null sets none
  model: maybe(visibleCodePoints(128, 1)),
  effort: maybe(visibleCodePoints(32, 1)),
  plan: maybe(flag),
  bypass: maybe(flag),
  path: maybe(text(MAX_TEXT, 1)), // of an `open`
  panel: maybe(word(...PANELS)),
  text: maybe(text(MAX_TEXT)), // the panel `word`'s: the line the owner typed
  about,
  ...panelFields,
  files: list(file, MAX_FILES),
};

/** A message a page asks the link to write: the link makes the content and the header's `thread`. */
const outgoing = union(
  // A text (a composer with no bot)
  object({ ...textMessage, files: list(file, MAX_FILES) }),
  // A prompt to a bot
  object({ ...promptMessage, files: list(file, MAX_FILES) }),
  // A command of a button or a menu
  object(controlMessage),
  // The thread's note (thread fields design 5): the link makes the field message of the root `thread` names; empty removes it
  object({ is: word("note"), channel: id, thread: ref, text: codePoints(MAX_NOTE) }),
  // The thread's state (thread state design 4): the link makes the field message of the root `thread` names
  object({
    is: word("state"),
    channel: id,
    thread: ref,
    state: word("active", "verify", "publish", "done"),
  }),
  // The owner's answer to a bot's request, in a card's own words
  object({
    is: word("reply"),
    channel: id,
    request: ref,
    thread: maybe(ref),
    answer: union(
      object({ type: word("permission"), allow: flag }),
      object({
        type: word("question"),
        answers: maybe(record(union(text(MAX_TEXT), list(text(MAX_TEXT), 16)), 16)), // absent skips
      }),
      object({ type: word("shell"), run: flag }),
      object({ type: word("hold"), send: flag }),
      object({ type: word("terminal"), go: flag }),
    ),
  }),
);

/** A file's window: the file a call or a message named, and the channel whose view named it (`about`). */
const fileContent = object({
  kind: word("file"),
  channel: id,
  thread: text(200),
  bot: id,
  source: union(
    // Only a length is checked here: a call's path is as the agent wrote it, and the main process reads no file of it
    object({ is: word("path"), path: text(4096, 1) }),
    object({
      is: word("sent"),
      blob: id,
      name: text(255),
      size: int(0, 2 ** 40),
      type: text(255),
      at: int(0, 2 ** 52),
    }),
  ),
  about,
});

/**
 * What a page's viewer, the main one's or a thread window's, holds of the file it showed, handed to the file's window as it opens:
 * the bytes it fetched and what the window's header draws. A pin's snapshot: the window asks nothing.
 */
const held = object({
  bytes: bytes(MAX_FILE),
  name: text(4096), // the file's, which a bot may send whole
  sender: text(256), // as a message draws it, a pairing label in quotes
  markName: text(256), // the same name without them: its mark is drawn from it
  isBot: flag,
  avatar: maybe(bytes(MAX_BOT_AVATAR)), // the sender may be a bot
  line: text(65_536), // the header's line: a call's path, or when and where a file was sent
  read: maybe(text(256)), // the size and when it was read
  note: maybe(text(256)),
});
export type Held = Of<typeof held>;

/** Every content but a file's, which `window:open` takes with nothing beside it. */
const plainContent = union(
  object({
    kind: word("settings"),
    pane: maybe(word("General", "Profile", "Devices", "Relay", "Bots", "Notifications", "About")),
  }),
  object({
    kind: word("form"),
    form: union(
      object({ is: word("create") }),
      object({
        is: word("setup"),
        channel: id,
        bot: id,
        mode: word("first", "change", "settings"),
      }),
      object({
        is: word("rename"),
        what: word("channel"),
        target: maybe(id),
        current: maybe(text(MAX_CHANNEL_NAME)),
      }),
      object({
        is: word("rename"),
        what: word("device"),
        target: maybe(id),
        current: maybe(codePoints(64)),
      }),
      object({ is: word("settings"), channel: id }),
      object({ is: word("edit-bot"), bot: id }),
      object({ is: word("start"), channel: id, bot: id }),
    ),
  }),
  object({
    kind: word("issue"),
    channel: id,
    bot: id,
    thread: maybe(text(200)),
    repository: maybe(text(256)),
    // The name of the repository's code host, which the window's hint says the credentials are for
    host: maybe(text(256)),
    // The channel the issue is for: the window sends to `channel`, the Panels channel
    about: subject,
  }),
  object({ kind: word("reply"), title: text(512), output: text(MAX_TEXT) }),
  // `file`: the text is a Markdown file's, read as its preview reads it
  object({
    kind: word("table"),
    text: text(MAX_TEXT),
    piece: int(0, 100_000),
    size: int(8, 64),
    file: maybe(flag),
  }),
  object({
    kind: word("composer"),
    channel: id,
    thread: maybe(text(200)),
    panel: flag,
    bot: maybe(id),
  }),
  // `inChannel`: leave the board and scroll the channel to the thread's message; absent, the thread opens beside
  object({ kind: word("main"), channel: id, thread: maybe(text(200)), inChannel: maybe(flag) }),
  // A thread's own window (#115). `position`: the message of it that a search result or a task names, whose row the window's list
  // finds, 0 for the top, `exact`, that it is the hit itself and is marked, and `words`, what was searched, which the step that holds
  // the hit marks.
  object({
    kind: word("thread"),
    ...detachedThread,
    position: maybe(int(0, 2 ** 40)),
    exact: maybe(flag),
    words: maybe(text(MAX_WORDS, 1)),
  }),
);

// What the app knows of the versions it runs and could install (versions and updates design, unit 2): the main window asks each bot's
// `updates` panel and tells the main process what it read, which keeps it for Settings and the sidebar's foot. A version is the text a
// bot gave: its own codec judged it, and the page shows it as text.
const versionText = text(64, 1);
const versionsBot = object({
  bot: id,
  /** The bot's profile names `updates`: one that does not is asked nothing and cannot be updated from the app. */
  served: flag,
  /** The bot's profile has not arrived, so what it serves is not known: `served` is false for want of a profile, not of a panel. */
  unread: maybe(flag),
  /** The version it runs, from its answer or its profile; none while neither says. */
  version: maybe(versionText),
  /** The commit of a development pack, which a release never carries. */
  build: maybe(text(40, 7)),
  /** The newer version the last check found. */
  newer: maybe(versionText),
  /** Why the last check could not say, as a clause. */
  checkFailure: maybe(text(500)),
  phase: union(
    object({ kind: word("idle") }),
    object({ kind: word("installing"), version: versionText }),
    object({ kind: word("restarting"), version: versionText, note: maybe(text(2000)) }),
    object({ kind: word("failed"), version: versionText, text: text(2000) }),
  ),
  /** Why this bot cannot be updated from the app, as its own sentence. */
  blocked: maybe(text(2000)),
  /** The kind of that block, as the bot names it: the card in Bots says a copy that runs a relay (`by-hand`) in a shorter sentence. */
  blockedKind: maybe(word("outside", "not-a-service", "by-hand", "by-hand-unlisted")),
  /**
   * What the app's own check of the newer version against the versions it knows says, when it says something: `too-old` (another part must
   * be updated first, so the button is off) or `unknown` (a version is not known, so a warning and the button stays).
   */
  compat: maybe(object({ kind: union(word("too-old"), word("unknown")), text: text(2000) })),
  /** The relay services that run from the bot's copy. */
  relays: list(object({ name: text(256, 1), version: versionText }), 64),
  /** What is shown is the last known: the bot is offline, or the link is not connected. */
  old: flag,
  /** What the last ask to update came to, when the bot did not start it. */
  refusal: maybe(text(2000)),
  /** An ask to update is on its way. */
  asking: flag,
  /** The question a press of Update waits on: the work it found running, as the bot told it (#632). */
  question: maybe(
    object({
      rows: list(
        object({
          channel: id,
          thread: text(200, 1),
          title: text(500),
          hold: text(500, 1),
          call: maybe(text(500)),
        }),
        256,
      ),
      /** The rows past the list's limit. */
      more: maybe(int(1, Number.MAX_SAFE_INTEGER)),
      /** The messages in a queue, which the restart drops. */
      unsent: maybe(int(1, Number.MAX_SAFE_INTEGER)),
    }),
  ),
});
/**
 * The app's own update as the main process holds it (self-update design, section 7): the first 8 hex digits of each carried key id, the
 * update the signature check offered, whether a press is on its way, the state a failure of the updater ended in, the word of a swap that
 * did not install, and the version a finished swap came to. Absent in a development build, which has no updater.
 */
const appUpdate = object({
  keys: list(text(8, 8), 2),
  offer: maybe(
    object({ version: versionText, botMin: maybe(versionText), relayMin: maybe(versionText) }),
  ),
  working: flag,
  failure: maybe(word("manifest", "signature", "version", "download", "folder", "bundle")),
  swap: maybe(word("blocked", "permission", "restored", "lost")),
  done: maybe(versionText),
});
export type AppUpdate = Of<typeof appUpdate>;
const versions = object({
  app: maybe(versionText),
  /** The commit of a development app, which a release never carries. */
  appBuild: maybe(text(40, 7)),
  appUpdate: maybe(appUpdate),
  /** Set by the main process alone, while the main window has not told what it read: `bots` is then empty for want of a reading. */
  unread: maybe(flag),
  bots: list(versionsBot, 256),
});
export type Versions = Of<typeof versions>;
export type BotVersion = Of<typeof versionsBot>;
// The owner's press on an Update of a bot, which the main window asks of the bot, or on the app's own, which the main process runs.
// With `restart` it is the answer to the bot's `question`.
const versionsAsk = object({
  is: word("update"),
  bot: id,
  restart: maybe(word("now", "wait", "cancel")),
});
const versionsAct = union(versionsAsk, object({ is: word("update-app") }));

/**
 * What a window is opened with, by value: the page of that kind asks for it with `window:content`,
 * when it loads and each time `window:content-changed` tells it that a window of a kind that has
 * one, or a thread's, was opened again. The main window's is the thread to show (`channel`, `thread`). A file's
 * window, told the same, pulls `window:held` alone: its content is the one it has.
 */
const content = union(plainContent, fileContent);
export type Content = Of<typeof content>;

/**
 * A submenu holds the 64 sections of the sidebar's `Move to Section` (`MAX_SECTIONS` of the
 * protocol), the section-less "Channels" and "New Section…": 66 entries, which is
 * the most it shows. `MAX_MENU` is the limit of a menu's own level.
 */
const MAX_SUBMENU = 66;
/** The most entries of a menu's own level: the repositories a bot lists for one folder are the longest, 20. */
export const MAX_MENU = 20;
/** The longest label of a menu's entry, in code points: a channel's name, which a section's (64) is shorter than. */
export const MAX_LABEL = MAX_CHANNEL_NAME;
const leaf = object({
  is: word("item"),
  id: text(32, 1), // a section's id (32) or an index is the bare id of an item
  label: codePoints(MAX_LABEL, 1),
  enabled: maybe(flag), // absent is on; an item that is off cannot be chosen
  checked: maybe(flag), // one of a set of choices, shown with the system's check while true; absent is a plain item
});
// One level only: the entries of a submenu are `leaf`, which has no submenu, so a deeper one is refused.
const menuItem = union(
  leaf,
  object({
    is: word("submenu"),
    label: codePoints(MAX_LABEL, 1),
    enabled: maybe(flag),
    items: list(leaf, MAX_SUBMENU, 1),
  }),
);
export type MenuItem = Of<typeof menuItem>;

// Requests

// `to` keeps its literal type: `MainHandlers` and `LinkInterface` select the requests by it.
const request =
  <const T extends "main" | "link">(to: T) =>
  <const N extends string, A extends Shape<unknown> | null>(as: N, arg: A) =>
    ({ to, as, arg }) as const;
const toMain = request("main");
const toLink = request("link");

/** A thread's tab as its page says it: the title the host window shows, what the thread asks of the owner, its work and its status, each absent for none. */
const tabReport = object({
  title: text(1000),
  mark: maybe(attention),
  work: maybe(work),
  status: maybe(tabStatus),
});
export type TabReport = Of<typeof tabReport>;

/**
 * Every request, by channel: who answers (`to`: the main process's handlers, or the link, to which
 * the router forwards; the link is P1's), the page's method, and the shape of its one argument
 * (`null`: none). Its answer is in `Results`.
 */
export const REQUESTS = {
  "app:info": toMain("appInfo", null),
  // What an earlier run of the app left of its agent views' exchanges and its card requests, which the main window deletes once per run, and the phone's page at each load (#617)
  "agent:sweep": toMain("agentSweep", null),
  "agent:swept": toMain("agentSwept", null),

  // The persons of the app (persons design, P2, P7 and P8). A switch is made in turn with any other; `persons:add` answers whether
  // one was made; `persons:tell` gives the name and picture of the person whose page sends it, which the menu keeps.
  "persons:switch": toMain("switchPerson", object({ person: localPerson })),
  "persons:add": toMain("addPerson", null),
  "persons:remove": toMain("removePerson", object({ person: localPerson })),
  "persons:tell": toMain(
    "tellPerson",
    object({ name: maybe(codePoints(64, 1)), picture: maybe(bytes(MAX_PICTURE)) }),
  ),

  // Pairing: an entry by one text, and a recovery
  "pairing:cancel": toLink("cancel", object({ confirmedUnreachable: flag })),
  "pairing:pair-again": toLink("pairAgain", null),
  "pairing:retry": toLink("retry", null),
  "pairing:recover": toLink("recover", object({ person, address, relayKey })),
  // A text of an entry just scanned or pasted (entry design 7 and 9); `name` is the person's, which the first device's text asks
  "pairing:enter": toLink(
    "enterText",
    object({ text: text(MAX_TEXT), pasted: flag, name: maybe(codePoints(64, 1)) }),
  ),
  // `Yes` to "Does your other device say it is added?", at phase `entering` with `asking`
  "pairing:confirm-entry": toLink("confirmEntry", null),
  // The devices the person kept, of those the list showed: none after `Yes`. The protocol bounds no device count and the link keeps
  // only the ids it showed, so the shape's bound is an input limit, never one a long list can pass.
  "pairing:answer-devices": toLink("answerDevices", object({ kept: list(id, 65_536) })),
  "pairing:answer-new-key": toLink("answerNewKey", object({ make: flag })),
  "pairing:another-key": toLink("anotherKey", null),
  "pairing:quit-recovery": toLink("quitRecovery", null),
  "pairing:recovery-done": toLink("recoveryDone", null),
  "pairing:earlier-key": toLink("earlierKey", null),
  "pairing:give-up": toLink("giveUp", object({ key: id })),
  "pairing:change-relay": toLink("changeRelay", object({ address })),
  // The person's answers to what the platform asks (phase `sheet`, step `type-key`)
  "pairing:sheet-answer": toLink("sheetAnswer", object({ confirmed: flag })),
  "pairing:key-answer": toLink("keyAnswer", object({ key: maybe(text(512, 1)) })), // absent declines
  // The recovery key of phase `sheet`: no event carries it, so that only the window that shows it holds it
  "pairing:recovery-key": toLink("recoveryKey", null),

  // Devices and bots
  "devices:entry-open": toLink("openEntry", null),
  "devices:entry-add": toLink("addEntry", object({ code: text(64, 1) })),
  "devices:entry-leave": toLink("leaveEntry", null),
  "devices:confirm-removal": toLink(
    "confirmRemoval",
    object({ chosen: list(id, 256), clicked: id }),
  ),
  "devices:handoff": toLink("handoff", null),

  // The iPhone's notifications (iPhone push design 6, 9 and 11.1), asked by the phone's main process alone: no page has them.
  // `push:register` gives the link what iOS told of the app's registration, none when notifications are refused. `push:leave`
  // takes the registration back before the person is removed; `{leaving: false}`, when the removal did not happen.
  // `push:read` opens the envelopes of notifications with this phone's key and names.
  "push:register": toLink(
    "pushRegister",
    object({
      registration: maybe(
        object({
          token: { is: isPushToken },
          environment: word(...PUSH_ENVIRONMENTS),
          topic: { is: isPushTopic },
        }),
      ),
    }),
  ),
  "push:leave": toLink("pushLeave", object({ leaving: flag })),
  "push:read": toLink("pushRead", object({ envelopes: list(bytes(PUSH_ENVELOPE_MAX), 4096) })),
  // The app leaves the screen of the phone, whose main process alone asks it: what the copy of the conversation lacks is written now.
  "copy:save": toLink("saveCopy", null),
  // The QR code of an entry's text, as PNG bytes: the main process draws it (`desktop/native/`)
  "devices:qr": toMain("deviceQr", object({ text: text(MAX_QR_TEXT, 1) })),
  // An absent name or description clears it
  "bots:set-note": toLink(
    "setBotNote",
    object({
      bot: id,
      name: maybe(cardName),
      description: maybe(cardDescription),
      avatar: pictureUpTo(MAX_BOT_AVATAR),
    }),
  ),
  // A bot that takes a card (bot card design 4): the fields an edit changed, kept until the bot has stored them
  "bots:set-card": toLink("setBotCard", object(cardEdit)),
  // The bot answered: what it was sent is no longer pending, and this Mac's old copy goes
  "bots:card-settled": toLink("settleBotCard", object(cardEdit)),

  // Channels, messages, the profile and the sidebar's sections
  "channels:create": toLink("createChannel", object({ name: channelName, quiet: maybe(flag) })),
  "channels:alone": toLink("aloneIn", inChannel),
  "channels:own-alone-named": toLink("ownAloneNamed", object({ name: channelName })),
  "channels:set-name": toLink(
    "setName",
    union(
      object({ what: word("channel"), target: maybe(id), text: channelName }),
      object({ what: word("device"), target: maybe(id), text: codePoints(64, 1) }),
    ),
  ),
  "channels:person-name-fits": toLink("personNameFits", object({ name: codePoints(64) })),
  "channels:send": toLink("send", object({ message: outgoing })),
  "channels:delete-messages": toLink(
    "deleteMessages",
    object({ channel: id, targets: list(ref, 4096) }),
  ),
  "channels:delete": toLink("deleteChannel", inChannel),
  "channels:acknowledge": toLink(
    "acknowledgeUndelivered",
    object({ channel: id, names: list(hex(16), 4096) }),
  ),
  "profile:set": toLink(
    "setProfile",
    object({ name: maybe(codePoints(64)), picture: pictureUpTo(MAX_PICTURE) }),
  ),
  "sections:arrange": toLink(
    "arrange",
    object({
      act: union(
        object({
          is: word("new"),
          name: codePoints(64, 1),
          channel: maybe(id),
          parent: maybe(section),
        }),
        object({ is: word("rename"), section, name: codePoints(64, 1) }),
        object({ is: word("move"), section, parent: maybe(section), before: maybe(section) }),
        object({ is: word("remove"), section }),
        // `before` is a channel of the section: the channel the moved one goes before
        object({
          is: word("move-channel"),
          channel: id,
          section: maybe(section),
          before: maybe(id),
        }),
        object({ is: word("panels"), channel: id }),
        // Whether to ask before writing beside a thread at work (#682), one value for every device of the person
        object({ is: word("ask-beside"), ask: flag }),
        // The notification toggles every device shares (push design 6), which the Mac alone writes; `onlyAbsent` is its own write
        // of what it holds off, which fills only the toggles the link's tree holds no value of
        object({
          is: word("notify"),
          ...notifyFlags,
          onlyAbsent: maybe(flag),
        }),
      ),
    }),
  ),
  "files:fetch": toLink("fetchFile", object({ channel: id, blob: id })),
  // The state of the link, said again to this window alone: a window opened late or reloaded asks (`link:sync`, P1 L0)
  "link:sync": toLink("sync", null),

  // History and search
  "history:page": toLink("page", inPlace),
  "history:floor": toLink("floor", inPlace),
  "history:drop": toLink(
    "drop",
    object({ channel: id, upTo: maybe(int(0, 2 ** 40)), keep: list(ref, MAX_KEPT) }),
  ),
  // The next batch of a run, which a `found` tells: with `older` it may be of the threads the device's copy lacks
  "search:open": toLink(
    "searchOpen",
    object({
      run: runNumber,
      query: text(MAX_TEXT, 1),
      scope: union(
        object({ is: word("everywhere") }),
        object({ is: word("channel"), channel: id }),
        object({ is: word("thread"), channel: id, root: ref }),
      ),
      from: list(id, 64),
      since: maybe(int(0, 2 ** 52)),
      older: flag,
    }),
  ),
  "search:stop": toLink("searchStop", object({ run: runNumber })),

  // Windows
  // Where a set-up's run stands; the main process takes the channel and bot from the window's binding
  "setup:step": toMain("setupStep", object({ step: word("started", "done", "failed") })),
  "window:open": toMain(
    "openWindow",
    union(object({ content: plainContent }), object({ content: fileContent, held })),
  ),
  "window:content": toMain("windowContent", null), // what this window was opened with
  // What a file's window was opened with beside its content, taken once for each open: the main process then drops the bytes
  "window:held": toMain("windowHeld", null),
  "window:fit": toMain("fitWindow", object({ height: int(FIT.least, FIT.most) })), // a `fits` window follows its page
  "window:close": toMain("closeWindow", null),
  // A thread's window's Attach: the thread goes back to the main window and the window closes (#115)
  "window:attach": toMain("attachThread", null),
  // The main page's word of the thread it draws, in its column or beside a file, or of none: the app keeps that one in front when saved
  // thread windows open after a full screen (#665). The iPhone's page says it too, of the thread on its screen (iPhone push design 10).
  "window:showing-thread": toMain(
    "showingThread",
    object({ thread: maybe(object(detachedThread)) }),
  ),
  // What a thread's page says of its tab, in place of `document.title` (`tabReport`)
  "tabs:report": toMain("reportTab", tabReport),
  // The strip's own calls on its host's tabs, and a drop on a strip or a thread's head (`tabs:join`): each id is checked in the main process (`tab-groups.ts`)
  "tabs:select": toMain("selectTab", object({ id: tabId })),
  "tabs:close": toMain("closeTab", object({ id: tabId })),
  "tabs:reorder": toMain("reorderTab", object({ id: tabId, index: int(0, MAX_TABS) })),
  // The point a dragged tab was released at, in screen coordinates
  "tabs:tear": toMain("tearTab", object({ id: tabId, x: coordinate, y: coordinate })),
  "tabs:join": toMain("joinTab", object({ id: tabId })),
  "window:show-main": toMain(
    "showMain",
    object({ channel: maybe(id), thread: maybe(text(200)), inChannel: maybe(flag) }),
  ),
  // Prints the window's own document; answered when the job has ended or was cancelled
  "window:print": toMain("printWindow", null),

  // What the system does for a page: panels, pasteboard, menus, the browser
  // With an `at` (a point of the page, which is not zoomed, from its top left) the menu opens there: a menu popped from the keyboard
  // opens beside the row or the button with the focus. Without one it opens at the pointer.
  "menu:pop": toMain(
    "popMenu",
    object({
      items: list(menuItem, MAX_MENU),
      at: maybe(object({ x: int(0, 100_000), y: int(0, 100_000) })),
    }),
  ),
  "clipboard:write": toMain("writeClipboard", object({ text: text(MAX_TEXT) })),
  // The iPhone's alone (design M8): the camera's scanner, answered once it closed
  "qr:scan": toMain("scanCode", null),
  // With a `place`, for the main and composer windows alone, the files go to that place's draft (P7 plan 5.5)
  "dialog:open": toMain(
    "openPanel",
    object({ purpose: word("picture", "attachments"), place: maybe(place) }),
  ),
  "dialog:save": toMain("savePanel", object({ name: text(255, 1), bytes: bytes(MAX_FILE) })),
  // A picture the page cannot decode (HEIC, TIFF), as a PNG
  "picture:convert": toMain("convertPicture", object({ bytes: bytes(MAX_PICTURE_SOURCE) })),
  // Quick Look of bytes the page holds, from the window that asks; a name of an unlisted type is refused (`viewer-name.ts`)
  "file:preview": toMain("previewFile", object({ name: text(4096), bytes: bytes(MAX_FILE) })),
  "file:preview-close": toMain("closePreview", null), // the page's card moved or closed
  "emoji:show": toMain("showEmoji", null),
  "link:open": toMain("openLink", object({ url: text(2048, 1) })),

  // This Mac's own settings (`UserDefaults`, the login item, the notification centre)
  "prefs:get": toMain("prefs", null),
  "prefs:set": toMain(
    "setPrefs",
    object({
      appearance: maybe(word("System", "Light", "Dark")),
      menuBarItem: maybe(flag),
      notifications: maybe(flag),
      notifyWaiting: maybe(flag),
      notifyDone: maybe(flag),
      notifyChecks: maybe(flag),
      notifyUpdates: maybe(flag),
      columns: maybe(object({ sidebar: maybe(int(0, 10_000)), panel: maybe(int(0, 10_000)) })),
      lastChannel: maybe(id),
      read: maybe(read), // merged with what is held (`main/prefs-store.ts`)
      githubRepositories: maybe(picks), // replaced whole
      openUsage: maybe(list(id, 4096)), // replaced whole
      folds: maybe(folds), // merged channel by channel (`main/prefs-store.ts`)
      stateFilters: maybe(stateFilters), // merged channel by channel; held for one launch, never written (`main/prefs-store.ts`)
    }),
  ),
  "login-item:get": toMain("loginItem", null),
  "login-item:set": toMain("setLoginItem", object({ on: flag })),
  "notifications:access": toMain("notificationAccess", null),

  // The menu bar item and the notifications, whose model runs in the menu panel's page (P10 design 4.1, 4.2)
  "panel:state": toMain(
    "panelState",
    object({
      face: word("offline", "idle", "running", "working", "waiting"), // `running`: queued or offline sessions alone
      waiting: int(0, Number.MAX_SAFE_INTEGER),
      canCreate: flag, // whether `New Channel…` is on
      // The master switch the panel goes by (push design 6), which gates the main process's `Updates` notification; absent until known
      notifications: maybe(flag),
    }),
  ),
  // The composer's `Note`: the type check fails on a field one of the two lacks or on a value this takes and a `Note` does not, and at
  // the notifier's call on a `Note`'s value this does not take.
  "notify:show": toMain(
    "showNotification",
    object({
      id: noticeId,
      group: threadPath,
      title: text(MAX_TEXT),
      subtitle: text(MAX_TEXT),
      body: text(MAX_TEXT),
    } satisfies Record<keyof Note, Shape<unknown>>) satisfies Shape<Note>,
  ),
  "notify:remove": toMain("removeNotifications", object({ ids: list(noticeId, 4096) })),
  // The ids the main process holds as delivered; the iPhone's are those iOS still shows of the person in use
  "notify:delivered": toMain("deliveredNotifications", null),

  // The versions the main window read from the bots, for Settings and the sidebar; an update the owner asks in Settings goes to the main
  // window, which asks the bot.
  "versions:tell": toMain("tellVersions", versions),
  "versions:act": toMain("actVersions", versionsAct),

  // The composer's drafts, kept by the main process (P7 plan 5.5): the page's text and label, the files it read, and the sends in flight
  "composer:draft": toMain("draft", object({ place })),
  // `generation` is the one the page was told last: a set that carries an older one is dropped and answered with the current, but
  // for one a failed send's restore replaced (`DraftState.restored`), where it is kept unless its field is untouched (no text, and
  // no label other than the restored one) and none was kept there since the last restore. A kept one gets the current one too
  "composer:set": toMain(
    "setDraft",
    object({
      place,
      generation: int(0, Number.MAX_SAFE_INTEGER),
      text: text(MAX_DRAFT),
      label: maybe(id),
    }),
  ),
  "composer:attach": toMain(
    "attach",
    object({
      place,
      name: text(255, 1),
      type: text(255, 1),
      bytes: bytes(MAX_FILE),
      thumbnail: maybe(bytes(MAX_THUMBNAIL)),
    }),
  ),
  "composer:remove": toMain("removeFile", object({ place, file: draftId })),
  // The page's message without its files: the store adds the files named by `files`, in that order. The page's `send` (U2) passes the
  // generation of the draft it showed and `refs`, the ticked items it wrote into the text (none: absent). A `stale` answer, for a
  // draft or items that are no longer those, means nothing went out, and the page takes the draft and asks again only if the owner
  // presses send again (U5 shows the draft as it is). A draft a restore replaced still counts as the one seen: the send goes.
  "composer:send": toMain(
    "sendDraft",
    object({
      place,
      generation: int(0, Number.MAX_SAFE_INTEGER), // the one the page saw: a repeat of a send carries an older one and is refused
      message: union(object(textMessage), object(promptMessage)),
      files: list(draftId, MAX_FILES),
      // No cap on what the owner ticks: the bound is past what a message could name.
      refs: maybe(list(tickedItem, MAX_TEXT)),
      // A thread's composer sends its draft to a new thread, not as a reply; `composer:setup` and `composer:start` say the same.
      newThread: maybe(flag),
    }),
  ),
  // A panel's tick (`on`) or untick of an item of a panel place's draft. A call of its own, as a file's: the panel ticks while the
  // place's window writes the text, so an item never travels with it.
  "composer:tick": toMain(
    "tickDraft",
    object({ place, source: tickedSource, item: tickedItem, on: flag }),
  ),
  // The bot a panel's composer is about, which `label` makes the draft's; its ticked items stay, whatever list draws it.
  "composer:address": toMain("addressDraft", object({ place, label: id })),
  "composer:dismiss": toMain("dismiss", object({ place, entry: draftId })),
  "composer:settled": toMain("settled", object({ place, entries: list(draftId, 4096) })),
  // The owner's close of the words over the field (`DraftState.unsent`, else `DraftState.update`), in each window that shows the place.
  "composer:close-update": toMain("closeUpdate", object({ place })),
  // The first mention of a bot not set up (plan 5.6): the main process opens the set-up and holds the message while it works. This is the
  // composer's only way to a set-up window, so that no ask goes unrecorded.
  "composer:setup": toMain("askSetup", object({ place, bot: id, newThread: maybe(flag) })),
  // A labelled message that would open a thread (new thread window design, section 4): the main process opens the message window and
  // follows it. The message stays in its draft until the window's Send.
  "composer:start": toMain("askStart", object({ place, bot: id, newThread: maybe(flag) })),
  // The message window's Send: what the thread starts with. Only the window the main process follows may send it.
  // No `choice` when the window's pickers were off (the bot reports no defaults, or does not read a start): the thread starts as the channel's defaults say.
  "start:send": toMain("sendStart", object({ choice: maybe(startChoice) })),
} as const;

export type Channel = keyof typeof REQUESTS;
export type LinkChannel = {
  [C in Channel]: (typeof REQUESTS)[C]["to"] extends "link" ? C : never;
}[Channel];
/** The argument of a request, `null` for none. */
export type ArgOf<C extends Channel> =
  (typeof REQUESTS)[C]["arg"] extends Shape<infer T> ? T : null;

type Why = { is: "refused"; why: string };
type Ended = { is: "ended" };
type Kind = "app" | "bot";
/** What a pairing form refused. */
export type Entered = {
  refused?: "address" | "relayKey" | "person" | "name" | "notReady";
  /** Why the act failed, the whole sentence to show. */
  failed?: string;
};
export type Sent = { is: "queued"; name: string } | Why | Ended | { is: "not-saved" };
export type DeviceRefusal =
  | {
      is: "other-person" | "already-added" | "not-ready" | "entry-pending" | "removal-running";
    }
  | { is: "failed"; why: string };
export interface Prefs {
  /** `System` is the Mac's own, followed as it changes. */
  appearance: "System" | "Light" | "Dark";
  menuBarItem: boolean;
  notifications: boolean;
  notifyWaiting: boolean;
  notifyDone: boolean;
  notifyChecks: boolean;
  notifyUpdates: boolean;
  /** The newer versions the last update notification named, as the main process wrote them: none until one was sent. */
  updateNotified?: string;
  columns: { sidebar?: number; panel?: number };
  /** The channel the main window last had on screen, which the next launch opens on while the pairing holds it: absent until one is chosen. */
  lastChannel?: string;
  /** Absent until a window first writes it: thread keys and times, no text. */
  read?: Of<typeof read>;
  /** The repository picked in the repository view, by `<channel>/<bot>`: absent until the owner picks one. */
  githubRepositories?: Of<typeof picks>;
  /**
   * The usage boxes left open in the sidebar, as the ids of their bots: a box is open while one of its bots is named, and no account's
   * email is kept for it. Absent until the owner opens one.
   */
  openUsage?: string[];
  /** The channels whose heading the owner pressed on the sessions board, by channel: absent until one is pressed. */
  folds?: Of<typeof folds>;
  /** The thread states each channel shows, by channel: absent until one is changed, and again at each launch. */
  stateFilters?: Record<string, ("active" | "verify" | "publish" | "done")[]>;
}

/** What the iPhone's QR code scanner ended in: the text of the code read, or why there is none. */
export type Scanned =
  { is: "scanned"; text: string } | { is: "cancelled" | "denied" | "unavailable" };

/** The answer to each request. */
export interface Results {
  "persons:switch": undefined;
  "persons:add": boolean;
  "persons:remove": undefined;
  "persons:tell": undefined;
  // The sweep still to do, `before` being this start of the app; null once one is done
  "agent:sweep": { before: number } | null;
  "agent:swept": undefined;
  "app:info": {
    version: string;
    /** The commit a development app was packed from; a release has none. */
    build?: string;
    userName: string;
    /** The device's camera can scan a QR code: an iPhone's alone, absent elsewhere. */
    scans?: true;
  };
  // `why` is the whole sentence to show
  "pairing:cancel":
    | {
        is: "erased" | "abandoning" | "wait-for-answer" | "confirm-unreachable" | "not-cancellable";
      }
    | { is: "failed"; why: string };
  "pairing:pair-again": boolean;
  "pairing:retry": boolean;
  "pairing:recover": Entered;
  // `asksName`: the first device's text, to send again with the person's name. `retyped`: its secret, taken while enrolling.
  "pairing:enter": {
    refused?: Entered["refused"] | EntryTextRefusal | "first-device" | "device-text";
    failed?: string;
    asksName?: true;
    retyped?: boolean;
  };
  "pairing:confirm-entry": undefined;
  "qr:scan": Scanned;
  "pairing:answer-devices": boolean;
  "pairing:answer-new-key": Entered;
  "pairing:another-key": undefined;
  "pairing:quit-recovery": boolean;
  "pairing:recovery-done": undefined;
  "pairing:earlier-key": undefined;
  "pairing:give-up": undefined;
  "pairing:change-relay": Entered;
  "pairing:sheet-answer": undefined;
  "pairing:key-answer": undefined;
  "pairing:recovery-key": Uint8Array | null; // null when no sheet is showing
  /** `text`: what to show, as characters and as a QR. A secret: it is this answer's alone, in no state other windows hear. */
  "devices:entry-open": { text?: string; refused?: DeviceRefusal };
  /** `ended`: the text's hour is over, or its page was left. */
  "devices:entry-add": { refused?: DeviceRefusal | { is: "wrong-code" | "ended" } };
  "devices:entry-leave": undefined;
  "devices:confirm-removal": {
    refused?:
      | "nothing-chosen"
      | "this-mac"
      | "not-active"
      | "running"
      | "not-ready"
      | { failed: string };
  };
  "devices:handoff": { person: string } | null;
  "push:register": undefined;
  /** `taken`: the relay accepted the removal; `left`: it was not sent or not accepted. */
  "push:leave": "taken" | "left";
  /** For each envelope its notification's thread and name, in order; nothing for one that does not open. */
  "push:read": ({ channel: string; thread: string; id: string } | null)[];
  "copy:save": undefined;
  "devices:qr": Uint8Array;
  "bots:set-note": "saved" | "not-ready" | "not-a-bot" | "not-saved";
  "bots:set-card": "saved" | "not-ready" | "not-a-bot" | "not-saved";
  "bots:card-settled": "saved" | "not-ready" | "not-a-bot" | "not-saved";
  "channels:create": { is: "created" | "not-saved"; channel: string } | Why | Ended;
  "channels:alone": boolean;
  "channels:own-alone-named": string[];
  "channels:set-name": Sent;
  "channels:person-name-fits": boolean;
  "channels:send": Sent;
  "channels:delete-messages": Sent;
  "channels:delete": Sent;
  "channels:acknowledge": undefined;
  "profile:set": Sent;
  "sections:arrange": Sent;
  "files:fetch": { is: "file"; bytes: Uint8Array } | { is: "gone" } | Ended;
  "link:sync": undefined;
  "history:page": { is: "asked"; page: number } | Why | Ended;
  "history:floor": number | null;
  "history:drop": undefined;
  "search:open": { is: "asked" } | Why | Ended;
  "search:stop": undefined;
  "setup:step": undefined;
  // Said of a set-up alone: `setting-up`, a first set-up of that channel and bot is open; `busy`, another form is
  "window:open": { is: "opened" | "setting-up" | "busy" } | undefined;
  "window:content": Content | null;
  "window:held": Held | null; // null once taken, until the window is opened again, and for a reloaded window
  "window:fit": undefined;
  "window:close": undefined;
  "window:attach": undefined;
  "window:showing-thread": undefined;
  "tabs:report": undefined;
  "tabs:select": undefined;
  "tabs:close": undefined;
  "tabs:reorder": undefined;
  "tabs:tear": undefined;
  "tabs:join": undefined;
  "window:show-main": undefined;
  "window:print": undefined;
  "menu:pop": string | null; // the chosen item's id
  "clipboard:write": undefined;
  // `picked`, for a pick with a place: each file's record, picture or refusal; the other answer carries the files themselves
  "dialog:open":
    | { name: string; type: string; bytes: Uint8Array }[]
    | { picked: PickedFile[] }
    | null;
  "dialog:save": boolean;
  "picture:convert":
    | { is: "png"; bytes: Uint8Array }
    | { is: "refused"; why: "unreadable" | "too-small" };
  "file:preview": undefined; // also when a close or a newer preview came first
  "file:preview-close": undefined;
  "emoji:show": undefined;
  "link:open": undefined;
  "prefs:get": Prefs;
  "prefs:set": undefined;
  "login-item:get": "enabled" | "requires-approval" | "not-registered";
  "login-item:set": "enabled" | "requires-approval" | "not-registered";
  "notifications:access": "allowed" | "refused" | "undecided";
  "panel:state": undefined;
  "notify:show": undefined;
  "notify:remove": undefined;
  "notify:delivered": string[];
  "versions:tell": undefined;
  "versions:act": undefined;
  "composer:draft": DraftState;
  "composer:set": { kept: boolean; generation: number };
  "composer:attach": { is: "attached"; file: DraftFile } | { is: "refused"; line: string };
  "composer:remove": boolean;
  "composer:send":
    | { is: "sent"; entry: string; generation: number }
    | { is: "refused"; line: string }
    // The draft or its ticked items are not what the page saw (a repeat of a send, a change other than a restore that the page missed): nothing was sent, and `generation` is the draft's
    | { is: "stale"; generation: number };
  "composer:tick": undefined;
  "composer:address": undefined;
  "composer:dismiss": undefined;
  "composer:settled": undefined;
  "composer:close-update": undefined;
  "composer:setup": Results["window:open"];
  // `starting`: the message window of this composer's channel and bot was already open (raised, nothing said).
  "composer:start": { is: "opened" | "starting" } | undefined;
  // `no-mention`: the draft no longer carries the bot's label; `no-items`: a thread's draft, which mentions no one, holds no ticked item
  // of the bot; `now-command`: it is now a word or a shell command, which opens no thread;
  // `refused`: it cannot go as it is, and `line` says why; `no-message`: the draft holds nothing to send, or the
  // send refused it. Nothing went.
  "start:send":
    | { is: "sent" | "no-mention" | "no-items" | "now-command" | "no-message" }
    | { is: "refused"; line: string };
}
/**
 * One file of a pick with a place, as a page hears it: stored in the draft, a picture whose bytes come once for the page to make
 * its thumbnail from (it attaches it itself, the store keeps none), or refused with the words of the notice.
 */
export type PickedFile =
  | { is: "attached"; file: DraftFile }
  | { is: "picture"; name: string; type: string; bytes: Uint8Array }
  | { is: "refused"; name: string; line: string };
/** A file of a draft as a page sees it: everything but its bytes, which stay in the main process. */
export interface DraftFile {
  id: string;
  name: string;
  type: string;
  size: number;
  /** What the page made of a picture, a few kilobytes. */
  thumbnail?: Uint8Array;
}
/** A place's draft, its sends in flight and whether a window shows it (P7 plan 5.5). */
export interface DraftState {
  text: string;
  label?: string;
  files: DraftFile[];
  /** The items a panel ticked, in the order ticked, and where they came from: a panel place's draft alone has them. */
  refs?: { source: TickedSource; items: TickedItem[] };
  /** The order of writes: the page sets its text with the one it was told last. */
  generation: number;
  /**
   * A failed send's text came back into the draft, and what was written against a draft a restore replaced is still accepted: a
   * page that holds typing main has not confirmed keeps its own. Not for a text that `cameBack` names.
   */
  restored?: true;
  /**
   * The texts of messages with files put back into the draft, where the app keeps them on disk, the link not having queued one or
   * having ended: main's draft alone has them, so a page that holds typing main has not confirmed puts them in front of it. The
   * front one first, each with the generation it came back at: a page that holds that generation has it already. They stay until
   * the draft moves on or a page is heard at this generation.
   */
  cameBack?: { text: string; label?: string; generation: number }[];
  entries: Entry[];
  /** Whether the place's window is open: the small composer then shows its stub (plan 5.5). */
  window: boolean;
  /** A first mention of a bot is held while the set-up works (plan 5.6): the draft is then without it. */
  held?: true;
  /**
   * The update of a bot a message from here went to, said at its first one of a launch: until the next message from the
   * place, the owner's close (`composer:close-update`), or versions that no longer say it. `words` follow the bot's name,
   * which the page puts before them.
   */
  update?: { bot: string; words: string };
  /**
   * The files of a message from here were not sent: the app ended with them in the draft, or the app or the link ended before the
   * relay held the message. Said until the owner closes it (`composer:close-update`), attaches a file or sends from the place.
   * Only where there is a drafts file, the phone.
   */
  unsent?: true;
}
/** A message that says what a search looks for: what its card draws, and what opens it. */
export interface SearchHit {
  position: number;
  /** The sender then the name: the key a deletion names it by. */
  key: string;
  sender: string;
  name: string;
  channel: string;
  /** The key of the thread's opening prompt; none for a message of the timeline. */
  thread?: string;
  /** The row of the message (`items.ts`, `rowOf`). */
  row: RowName;
  time: number;
  /** The words around the first match, cut to a line. */
  snippet: string;
  /** The message is the session's title of its thread, which no row draws: the result opens the thread from its start. */
  title?: true;
}

// Events

/** The tabs of a thread window's host, in order, for its strip: what each thread's page reports of it, and the one shown (none once the last has gone). */
export interface TabList {
  tabs: (TabReport & { id: number })[];
  shown: number | null;
}

/** A pairing's state, the first screens'. */
export type Phase =
  | { is: "starting" | "setting-up" | "paired" | "removed" | "keys-missing" }
  | { is: "unpaired"; note?: "stale-sheet" | "stale-recovery-key" }
  // The recovery key to write down is `pairing:recovery-key`'s; the answer, `pairing:sheet-answer`. `recovering`: a recovery's new key.
  | { is: "sheet"; context: string; recovering?: true }
  | { is: "enrolling"; asksSecret: boolean }
  // Entering by a text, until this device reads itself in the log; `pairing:cancel` ends it. `code` is there from the relay's
  // first `waiting`; `asking`: the question after a paste; `closed`: the relay's last answer; `unanswered`: the relay gave none;
  // `unlisted`: a read of the log did not hold this device, or failed, and the knock goes on.
  | {
      is: "entering";
      address: string;
      name: string;
      code?: string;
      asking: boolean;
      reading: boolean; // the log is being read
      closed: boolean;
      unanswered: boolean;
      unlisted?: true;
    }
  | { is: "recovering"; step: RecoveryStep }
  | { is: "put-back" | "link-faulted"; advice: string }
  | {
      is: "fault";
      kind: "malformed-store" | "newer-store" | "keys-without-store" | "failed";
      advice: string;
      /** Of a `failed` fault that Retry alone would not end: `Pair again` is offered beside it. */
      pairAgain?: true;
    };
/** The phase of a fault that no other kind names, which says `advice`. */
export const failedPhase = (advice: string): Phase => ({ is: "fault", kind: "failed", advice });
/** What a phase has the main window hold: the recovery key shown on it (`sheet`), or typed in it (P9 design 4.4). */
export const holds = (phase: Phase | undefined): "sheet" | "entry" | undefined => {
  if (phase?.is === "sheet") return "sheet";
  return phase?.is === "recovering" && phase.step.is === "type-key" ? "entry" : undefined;
};
export type RecoveryStep =
  | { is: "starting" | "type-key" | "reading" | "ask-new-key" | "sending" | "placed" } // `type-key`: `pairing:key-answer`
  | {
      is: "ask-devices";
      /** The log's length, and each device it names active, in log order (`position` from 0). */
      length: number;
      devices: { id: string; kind: Kind; shortForm: string; position: number; earlier: boolean }[];
      /** `named`: a row holds this Mac's earlier keys. `unnamed`: they may be active and no id of them was stored. */
      earlier: { is: "not-active" | "unnamed" | "named" };
    }
  | {
      is: "opening";
      refusedKey: boolean;
      waiting: { key: string; isCurrent: boolean; epochs: Epoch[] }[];
    }
  | { is: "done"; destroyable: string[]; keep?: string }
  | {
      is: "refused";
      why:
        | "unknown-person"
        | "not-current"
        | "made-earlier"
        | "not-the-start-key"
        | "no-longer-current"
        | "person-gone"
        | "your-new-key"
        | "not-typed"
        | "older-log";
      /** `older-log` after the reset was stored: nothing can be cancelled, the other reasons say it in their name. */
      stored?: true;
    };
interface Epoch {
  channel: string;
  epoch: string;
  place: number;
  space: boolean;
  unopened: { count: number; first?: number; last?: number };
}
export interface DeviceRow {
  id: string;
  kind: Kind;
  label?: string;
  shortForm: string;
  adder: { is: "none" | "removed-device" } | { is: "device"; id: string };
  position: number;
  active: boolean;
  isThisMac: boolean;
  seenAt?: number;
  addedWhileRemoving: boolean;
  isEarlierKeys: boolean;
}
/** The page that lets a device or a bot in (entry design 6), while it is open. */
export interface EntryPage {
  step: "open" | "asked" | "adding" | "added" | "connected" | "not-added" | "ended";
  /** Who asks to join, from `asked` on. */
  device?: { name: string; kind: Kind };
}
export interface DevicesState {
  entry?: EntryPage;
  rows: DeviceRow[];
  pendingEntry: boolean;
  pendingAddName?: string;
  removing: string[];
  seenTogether: boolean;
  notice?: {
    is: "add-refused" | "remove-refused" | "entry-invalid";
    subject:
      | { is: "label"; label: string; kind: Kind; id: string }
      | { is: "short-form"; kind: Kind; shortForm: string }
      | { is: "unknown" };
  };
  notes: Record<string, { name?: string; description?: string }>;
  avatars: Record<string, Uint8Array>;
  /** The edits of a bot that takes a card, which the bot has not stored yet. */
  cards: Record<string, PendingCard>;
}
/** A Mac's pending edits of one bot's card: an absent field is not pending, `null` is a removal. */
export interface PendingCard {
  name?: string | null;
  description?: string | null;
  picture?: Uint8Array | null;
}
export interface OutboxItem {
  name: string;
  /** The message's header: its type, its topic and whether it closes what it names; a deletion's type is 0. */
  type: number;
  topic: number;
  closes: boolean;
  to?: string;
  re?: Ref;
  thread?: Ref;
  content: string;
  state: "waiting" | "sent" | "refused";
  files: { name: string; type: string }[];
  /** On a `refused` item: the relay's result, when one refused it. */
  code?: number;
  /** On a refused deletion: the messages it named; none for the deletion of a channel. */
  targets?: Ref[];
  sent?: number;
  size?: number;
}
export interface ChannelsState {
  creating?: string;
  outboxes: Record<string, OutboxItem[]>;
  refusal?: { channel: string; code: number };
  /** The channels the link could not read (the protocol's `channels-unreadable`): the whole list, replaced as it changes. A send there is not refused. */
  unreadable: string[];
  undelivered: Record<string, OutboxItem[]>;
}
/**
 * What a search tells of its run as a batch ends: the messages of the batch that say its words, and of the whole run so far how many items were
 * `searched` of how many, how many messages and channels could not be, and where the next batch is, none at the run's end.
 */
export interface Found {
  do: "found";
  run: number;
  hits: SearchHit[];
  searched: number;
  total: number;
  unsearched: number;
  unreadable: number;
  left?: "copy" | "older";
}

/** What the link read, in order. The values are the protocol's own (`AppEffect` of `src/protocol`), carried whole. */
export type Reading =
  | { is: "delivered"; views: Json[] }
  | {
      is: "profile" | "usage" | "names" | "arrangement" | "profile-write" | "page" | "dropped";
      value: Json;
    }
  | { is: "found"; value: Found }
  /** The threads on their way: the link's `coming` effect, carried whole. */
  | { is: "coming"; value: Json }
  /** The link's `loaded` effect, carried whole where the page needs its positions. */
  | { is: "loaded"; value?: Json }
  /** `settled` and `states` are the link's effects. `reached` ends what an `unreached` said: a later dial got there, so reads end again. */
  | { is: "settled" | "states" | "unreached" | "reached" | "reset" };

/** Every event, by channel: the type of its payload. */
export interface Events {
  "link:phase": Phase; // the main window's alone: the first screens
  "persons:changed": PersonRow[]; // every person of the app, for the persons' menu
  // The person in use could not be removed, by their name, for the phone's page that took their place; the Mac says it itself
  "persons:not-removed": string;
  "link:gate": "paired" | "starting" | "not-ready"; // what the menu panel needs of the phase
  "link:light": "connected" | "reconnecting" | "unreached" | "other-key" | "ended";
  "link:present": string[] | null; // the bots the relay says are connected; null when not known
  // `version`: what the relay reported of itself, absent while it is not known; `minApp`: the oldest app it says it works with, absent with no
  // version or none declared; `silent`: the relay did not answer the ask, so it never will until the mark clears
  "link:relay": {
    reachable: boolean;
    relay?: {
      address: string;
      key: string;
      version?: string;
      minApp?: string;
      silent?: true;
      /** The link stopped until a newer Pardner: the relay refused this one, or holds an entry this one cannot read. */
      update?: "required" | "to-go-on";
    };
  };
  "link:devices": DevicesState;
  "link:channels": ChannelsState;
  "link:reading": Reading;
  "window:content-changed": undefined; // opened again: a window of a kind that has one, or a thread's, pulls `window:content`, a file's `window:held`
  "prefs:changed": Prefs;
  // A place's draft changed other than by a page's typing: only the windows that asked for that place hear it, and the main process keeps nothing of it
  "composer:changed": { place: PlaceRef; state: DraftState };
  // A tap on a notification of the iPhone, for its page to open the thread
  "notify:open": { channel: string; thread: string };
  // The Edit menu's Undo and Redo, for a composer's field, which keeps its own history
  "window:edit": "undo" | "redo";
  // The Edit menu's Find…, for the main window, whose search field takes the keyboard
  "window:find": undefined;
  // The threads that have their own window, for the main window, which keeps no column open on one
  "threads:detached": DetachedThread[];
  // Whether the thread's page is seen: its tab is the one shown, its window is not minimised and is the focused window. Told again at each change and each load
  "window:seen": boolean;
  // Whether the thread's window holds two or more tabs, so that its strip is over the page. Told again at each change and each load
  "window:tabbed": boolean;
  // The id of the thread's own view (its `webContents.id`), which a dragged tab carries so that a drop can name it. Told once, at each load of the page: a view keeps its id when its tab moves
  "window:view": number;
  // The tabs of a host, for its strip alone: the list in order, and the one shown
  "tabs:changed": TabList;
  // What the main window read of the versions, and the app's own update, for Settings and the sidebar's dot
  "versions:changed": Versions;
  // The owner's press on an Update button of Settings, for the main window, which asks the bot
  "versions:ask": Of<typeof versionsAsk>;
}
/** The method of `window.host` that listens to each event; it returns the call that stops listening. */
export const EVENT_METHODS = {
  "link:phase": "onPhase",
  "persons:changed": "onPersons",
  "persons:not-removed": "onNotRemoved",
  "link:gate": "onGate",
  "link:light": "onLight",
  "link:present": "onPresent",
  "link:relay": "onRelay",
  "link:devices": "onDevices",
  "link:channels": "onChannels",
  "link:reading": "onReading",
  "window:content-changed": "onContentChanged",
  "prefs:changed": "onPrefs",
  "composer:changed": "onComposerChanged",
  "notify:open": "onNotificationOpen",
  "window:edit": "onEdit",
  "window:find": "onFind",
  "threads:detached": "onDetached",
  "window:seen": "onSeen",
  "window:tabbed": "onTabbed",
  "window:view": "onView",
  "tabs:changed": "onTabs",
  "versions:changed": "onVersions",
  "versions:ask": "onVersionsAsk",
} as const satisfies Record<keyof Events, string>;

/**
 * Whether an event carries the current state, which a window opened after it has not heard: the
 * main process keeps the last payload of each and tells it to a window once its page has loaded.
 * `link:reading` and `link:channels` are not (they carry message text, design 3.1), nor is
 * `window:content-changed` (an announcement to one window, which holds what it announces), nor
 * `notify:open`, `window:edit` and `window:find` (an act of the owner, done once), nor `persons:not-removed` (said once), nor
 * `window:seen` (one page's own, which the main process says again after that page loads).
 */
export const EVENT_STATE = {
  "link:phase": true,
  "persons:changed": true,
  "persons:not-removed": false,
  "link:gate": true,
  "link:light": true,
  "link:present": true,
  "link:relay": true,
  "link:devices": true,
  // The outbox's waiting messages ride in it, with their text (design 3.1): a window opened late
  // pulls the channels from the link (design 3.5), the main process keeps nothing of it.
  "link:channels": false,
  "link:reading": false,
  "window:content-changed": false,
  "prefs:changed": true,
  // A draft's text, which the router's `last` map must never keep
  "composer:changed": false,
  "notify:open": false,
  "window:edit": false,
  "window:find": false,
  "threads:detached": true,
  "window:seen": false,
  // One page's own, told again after its load, as `window:seen` is
  "window:tabbed": false,
  // One page's own, told after its load
  "window:view": false,
  // The host's strip alone, which hears it again after its own load
  "tabs:changed": false,
  "versions:changed": true,
  // An act of the owner, done once
  "versions:ask": false,
} as const satisfies Record<keyof Events, boolean>;

/** Every method a `window.host` has a part of: one for each request and one for each event, and nothing else. */
export type HostApi = {
  [C in Channel as (typeof REQUESTS)[C]["as"]]: ArgOf<C> extends null
    ? () => Promise<Results[C]>
    : (argument: ArgOf<C>) => Promise<Results[C]>;
} & {
  [E in keyof Events as (typeof EVENT_METHODS)[E]]: (
    listener: (payload: Events[E]) => void,
  ) => () => void;
};

// Window kinds

/** The words of a line separated by spaces. */
type Words<S extends string, Found extends string = never> = S extends `${infer A} ${infer B}`
  ? Words<B, Found | A>
  : Found | S;
/**
 * Names separated by spaces, as the channels or events of a list, each kept as its own type: a list's words are what `HostOf`
 * reads, and `satisfies` refuses one that names no channel or event.
 */
const names = <const L extends readonly string[]>(...lines: L) =>
  lines.flatMap((line) => line.split(" ")) as Words<L[number]>[];
const SYSTEM = "window:content window:close prefs:get" as const;
const MESSAGES = "channels:send channels:delete-messages channels:acknowledge" as const;
const DRAFTS =
  "composer:draft composer:set composer:attach composer:remove composer:send composer:tick composer:address composer:dismiss composer:settled composer:close-update composer:setup composer:start" as const;
const LIVE = "link:devices link:channels link:reading prefs:changed" as const;
// A window that hears LIVE can ask for the state it missed (`link:sync`): the main process keeps none of the text events.
const SYNC = "link:sync" as const;

interface Spec {
  /** The origin its pages are served from: the sender check of every message keys on it. */
  origin: string;
  /** The folder of the built pages with its `index.html`; `.` is the pages root, where B2's page stands. */
  entry: string;
  /** In points: a fixed size, or a share of the main window's. A `fits` window then follows its page's height. */
  size: { width: number; height: number } | { share: number };
  fits: boolean;
  /** In points, as `size`: the window cannot be made smaller, and 0 sets no bound on that side. */
  least?: { width: number; height: number };
  /** The requests it may send and the events it hears: a message of another kind is refused. */
  may: Channel[];
  hears: (keyof Events)[];
}
const kind = (origin: string, entry: string, size: Spec["size"], fits: boolean) => ({
  origin,
  entry,
  size,
  fits,
});

/** The window kinds (the menu bar item's panel among them), by name. */
export const WINDOWS = {
  main: {
    // Opens at 1440x900, so that the right column opens at 640.
    ...kind("app://main", ".", { width: 1440, height: 900 }, false),
    // The columns at their least widths (sidebar 200, conversation 420, panel 320) and two 1 px dividers; 560 high.
    least: { width: 942, height: 560 },
    may: names(
      "app:info pairing:cancel pairing:pair-again pairing:retry",
      "pairing:enter pairing:confirm-entry",
      "pairing:recover pairing:answer-devices pairing:answer-new-key pairing:another-key pairing:quit-recovery",
      "pairing:recovery-done pairing:earlier-key pairing:give-up pairing:sheet-answer pairing:key-answer pairing:recovery-key",
      "channels:create channels:alone",
      "channels:own-alone-named channels:delete sections:arrange files:fetch history:page history:floor history:drop",
      "bots:card-settled",
      "search:open search:stop window:open dialog:open dialog:save",
      "emoji:show prefs:set file:preview file:preview-close window:print versions:tell agent:sweep agent:swept",
      "window:content prefs:get menu:pop clipboard:write link:open window:showing-thread",
      "persons:switch persons:add persons:remove",
      `${DRAFTS} ${MESSAGES} ${SYNC}` as const,
    ),
    hears: names(
      "link:phase window:content-changed composer:changed window:edit window:find versions:ask versions:changed threads:detached",
      "persons:changed",
      `link:light link:present link:relay ${LIVE}` as const,
    ),
  },
  settings: {
    // Opens 720 high so that three bots show whole (about 170 each, issue #478) and 900 wide; it may be made smaller, down to 760 by 560.
    ...kind("app://settings", "settings", { width: 900, height: 720 }, false),
    least: { width: 760, height: 560 },
    may: names(
      "devices:confirm-removal devices:handoff devices:qr pairing:change-relay profile:set",
      "devices:entry-open devices:entry-add devices:entry-leave",
      "pairing:pair-again channels:person-name-fits window:open dialog:open picture:convert prefs:set login-item:get",
      "channels:acknowledge",
      "sections:arrange",
      `login-item:set notifications:access versions:act clipboard:write ${SYNC} ${SYSTEM}` as const,
    ),
    // `link:channels` is for the names and settings the relay refused (messages design 10).
    hears: names(
      "window:content-changed versions:changed link:light link:present link:relay link:devices link:channels link:reading prefs:changed",
    ),
  },
  form: {
    ...kind("app://form", "form", { width: 480, height: 400 }, true),
    // `setup:step` is a set-up's alone, `start:send` the message window's, and `window:open` a channel's settings form's (`senderMayCall`)
    may: names(
      "channels:create channels:set-name bots:set-note bots:set-card",
      `dialog:open picture:convert window:fit setup:step start:send window:open channels:send channels:acknowledge ${SYNC} ${SYSTEM}` as const,
    ),
    // `versions:changed` is for the Edit bot form, which shows the bot's version.
    hears: names(`versions:changed link:light link:present ${LIVE}` as const),
  },
  issue: {
    ...kind("app://issue", "issue", { width: 520, height: 300 }, true),
    // It asks in the Panels channel as the panel does, fetches the answer and deletes its request
    may: names(
      `files:fetch channels:alone channels:send channels:delete-messages window:fit link:open ${SYNC} ${SYSTEM}` as const,
    ),
    hears: names(LIVE),
  },
  reply: {
    ...kind("app://reply", "reply", { width: 640, height: 520 }, false),
    may: names(`clipboard:write link:open ${SYSTEM}` as const),
    hears: names("prefs:changed"),
  },
  file: {
    ...kind("app://file", "file", { width: 760, height: 600 }, false),
    // It draws the bytes it was opened with, then each new copy: it saves and previews them, and asks the link nothing
    may: names(
      `dialog:save file:preview file:preview-close window:held clipboard:write link:open ${SYSTEM}` as const,
    ),
    hears: names("window:content-changed prefs:changed"),
  },
  table: {
    ...kind("app://table", "table", { width: 640, height: 480 }, true),
    may: names(`window:fit clipboard:write link:open ${SYSTEM}` as const),
    hears: names("prefs:changed"),
  },
  composer: {
    ...kind("app://composer", "composer", { share: 0.6 }, false),
    // It opens no window itself: a set-up goes through `composer:setup`, which the main process records
    may: names(
      `dialog:open emoji:show channels:send channels:acknowledge ${DRAFTS} ${SYNC} ${SYSTEM}` as const,
    ),
    hears: names(`composer:changed window:edit ${LIVE}` as const),
  },
  "menu-panel": {
    ...kind("app://menu-panel", "menu-panel", { width: 290, height: 480 }, true),
    may: names(
      "panel:state notify:show notify:remove notify:delivered sections:arrange persons:tell",
      `channels:send window:open window:show-main window:fit window:close prefs:get ${SYNC}` as const,
    ),
    hears: names(`link:gate link:light link:present ${LIVE}` as const),
  },
  // A thread's own window (#115): the thread panel, so the main window's requests for a thread, fewer of them (`senderMayCall` narrows
  // some on the argument). It never drops the older history. Its height is set to the main window's as it opens, unless the size of a thread window is followed.
  // `channels:alone` is for a shown agent, which asks in the Panels channel while the person is its one member (#617).
  // `window:show-main` is its head's `Go to #channel`, for its own thread alone (#620).
  thread: {
    ...kind("app://thread", "thread-window", { width: 640, height: 900 }, false),
    // The panel's least width, and a height that holds its head, some rows and the composer.
    least: { width: 320, height: 400 },
    may: names(
      "files:fetch history:page history:floor window:open window:attach window:show-main dialog:open dialog:save emoji:show",
      "file:preview file:preview-close prefs:set tabs:report tabs:join channels:alone",
      // A thread's composer makes no first mention: it asks no set-up or start, and addresses nothing. It unticks the items the main
      // window ticked into its draft.
      "composer:draft composer:set composer:attach composer:remove composer:send composer:dismiss composer:settled composer:tick",
      "composer:close-update menu:pop clipboard:write link:open",
      `${SYSTEM} ${MESSAGES} ${SYNC}` as const,
    ),
    hears: names(
      "window:content-changed composer:changed window:edit window:seen window:tabbed window:view",
      `link:light link:present ${LIVE}` as const,
    ),
  },
  // The iPhone app's one page (iPhone app design, M5), which draws every screen itself: the pairing of an added device, the channels
  // and threads with their request cards, the composer, a bot's set-up and a new thread's settings. A request listed here serves the
  // phone, and the phone's main half answers it. It has no window to size: the figures are the screens document's.
  // `channels:alone` is for a shown agent, as a thread's window (#617).
  phone: {
    ...kind("app://phone", "phone", { width: 393, height: 852 }, false),
    may: names(
      "app:info pairing:cancel pairing:pair-again pairing:retry qr:scan",
      "pairing:enter pairing:confirm-entry",
      `${MESSAGES} files:fetch history:page history:floor history:drop channels:alone` as const,
      "composer:draft composer:set composer:attach composer:remove composer:send composer:dismiss composer:settled",
      "composer:close-update composer:setup composer:start start:send",
      `setup:step window:open window:content window:close clipboard:write link:open prefs:get prefs:set ${SYNC}` as const,
      "persons:switch persons:add persons:remove persons:tell",
      // The thread on screen, which a notification of it stays silent for, and the two calls of the stale rule (iPhone push design 10).
      "window:showing-thread notify:delivered notify:remove",
    ),
    hears: names(
      "link:phase composer:changed persons:changed persons:not-removed notify:open",
      `link:light link:present link:relay ${LIVE}` as const,
    ),
  },
  // The host of the thread windows (#571, point 6): its own page is the strip of tabs, and each thread is a view over it (`desktop/main/tab-groups.ts`).
  // It is the size of a thread's window. It asks for its own tabs (`tab-groups.ts` checks that each id is one of this window's) and hears their list.
  "thread-frame": {
    ...kind("app://thread-frame", "thread-frame", { width: 640, height: 900 }, false),
    least: { width: 320, height: 400 },
    may: names("tabs:select tabs:close tabs:reorder tabs:tear tabs:join menu:pop"),
    hears: names("tabs:changed"),
  },
} as const satisfies Record<string, Spec>;

export type WindowKind = keyof typeof WINDOWS;

/** The kind whose pages `origin` serves, compared whole and never parsed; undefined for any other origin. */
export function kindOf(origin: string): WindowKind | undefined {
  return (Object.keys(WINDOWS) as WindowKind[]).find((kind) => WINDOWS[kind].origin === origin);
}

/** What `window.host` holds in a page of kind `K`: a method for each request it may send and each event it hears. */
export type HostOf<K extends WindowKind> = Pick<
  HostApi,
  | (typeof REQUESTS)[(typeof WINDOWS)[K]["may"][number]]["as"]
  | (typeof EVENT_METHODS)[(typeof WINDOWS)[K]["hears"][number]]
>;

/** The methods of the contract that `window.host` does not hold in a page of kind `K`. */
export type Unheld<K extends WindowKind> = Exclude<keyof HostApi, keyof HostOf<K>>;

// What a window is bound to

/** The channel a window was opened with, and with it its bot and the subject its content names (`about`), or its thread. */
export interface Binding {
  channel: string;
  /** Absent for a window bound to no bot: a channel's settings form, a message window and a thread's window. */
  bot?: string;
  /** The key of a thread window's thread. */
  thread?: string;
  about?: { channel: string; thread?: string; repository?: string };
}
/**
 * The binding of a window opened with `content`: the main process keeps it with the window. `null`
 * for a window that has none. An issue's window sends to the Panels channel (`channel`) and names
 * the channel the issue is for in `about`. A file's window sends nothing that names a channel. Of
 * the forms, a set-up is bound to its channel and bot, a channel's settings and a message window to their channel. A thread's window is
 * bound to its channel and thread.
 */
export const bindingOf = (content: Content): Binding | null => {
  if (content.kind === "form") {
    const { form } = content;
    if (form.is === "setup") return { channel: form.channel, bot: form.bot };
    // A message window has no bot in its binding: `setupOf` reads a binding with a bot as a set-up, whose sends it must not have.
    return form.is === "settings" || form.is === "start" ? { channel: form.channel } : null;
  }
  if (content.kind === "thread") return { channel: content.channel, thread: content.thread };
  if (content.kind !== "issue") return null;
  const { channel, bot, about } = content;
  return { channel, bot, about };
};

/** The channel and bot of a set-up's window; undefined for any other window. */
export const setupOf = (kind: WindowKind, binding: Binding | null) =>
  kind === "form" && binding?.bot !== undefined
    ? { channel: binding.channel, bot: binding.bot }
    : undefined;

/** What a set-up's window sends of the form kind's list; its `channels:send` is a `set` of its bot (`maySetUp`). */
const SETUP: readonly Channel[] = names(
  `setup:step channels:send channels:acknowledge window:fit ${SYSTEM} ${SYNC}` as const,
);
/** The fields a set-up's `set` may hold: the folder, and what new threads start with. */
const SETUP_FIELDS = "is channel bot do folder model effort plan bypass files".split(" ");

/** Whether `m` holds nothing but the fields of `held`. */
const holdsOnly = (m: Record<string, unknown>, held: readonly string[]): boolean =>
  Object.entries(m).every(([key, value]) => value === undefined || held.includes(key));

/** Whether `argument` is a set-up's `set` to its bot in its channel: a control with nothing else in it. */
function maySetUp(bound: { channel: string; bot: string }, argument: unknown): boolean {
  const m = messageOf(argument);
  return (
    m.is === "control" &&
    m.do === "set" &&
    m.channel === bound.channel &&
    m.bot === bound.bot &&
    m.folder !== null && // a set-up binds a folder and never sets none
    (m.files as unknown[]).length === 0 &&
    holdsOnly(m, SETUP_FIELDS)
  );
}

/** The channel of the set-up a `window:open` asks for; undefined when it asks for another window. */
const setupAsked = (argument: unknown): string | undefined => {
  const content = (argument as { content?: Content } | undefined)?.content;
  return content?.kind === "form" && content.form.is === "setup" ? content.form.channel : undefined;
};

/** Every `channel`, `bot` and `about` an argument names, at any depth (an `about` is kept whole). */
const named = (value: unknown): [key: string, id: unknown][] =>
  typeof value !== "object" || value === null || value instanceof Uint8Array
    ? []
    : Object.entries(value).flatMap(([key, inner]) =>
        key === "channel" || key === "bot" || key === "about" ? [[key, inner]] : named(inner),
      );

/** Whether a request's `about` is the binding's own subject, or absent. */
const aboutIs = (about: unknown, bound: Binding["about"]): boolean => {
  if (about === undefined) return true;
  const a = about as { channel?: unknown; thread?: unknown; repository?: unknown } | null;
  return (
    !!bound &&
    !!a &&
    a.channel === bound.channel &&
    a.thread === bound.thread &&
    a.repository === bound.repository
  );
};

/** The fields of a new issue's request, which `/issue` alone carries. */
const ISSUE_FIELDS = ["title", "body", "by", "template", "answers"];
/** The fields of an agent's view's request (#617). */
const AGENT_FIELDS = ["run", "have"];
const PANEL_FIELDS = Object.keys(panelFields);

/** The message of a send's argument, to be read field by field. */
const messageOf = (argument: unknown): Record<string, unknown> =>
  (argument as { message?: Record<string, unknown> } | undefined)?.message ?? {};

/**
 * Whether `m` is the whole of a request of the panel `panel`: a control with that panel, no command, no thread, no attachment
 * and no field but its subject and `fields`. A `set` would run with no confirmation.
 */
function isPanelRequest(m: Record<string, unknown>, panel: string, fields: string[]): boolean {
  return (
    m.is === "control" &&
    m.panel === panel &&
    (m.files as unknown[]).length === 0 &&
    holdsOnly(m, ["is", "channel", "bot", "panel", "about", "files", ...fields])
  );
}

/** Whether `argument` is a request the issue window sends: of `issue` or of `issue-templates`. */
function mayAskIssue(argument: unknown): boolean {
  const m = messageOf(argument);
  return isPanelRequest(m, "issue", ISSUE_FIELDS) || isPanelRequest(m, "issue-templates", []);
}

/** Whether a message to send holds a panel's own field. */
const asksPanel = (argument: unknown): boolean => {
  const m = messageOf(argument);
  return PANEL_FIELDS.some((field) => m[field] !== undefined);
};

/** Whether a message to send holds a panel's own field, names a panel or names a panel's subject. */
const namesPanel = (argument: unknown): boolean => {
  const m = messageOf(argument);
  return asksPanel(argument) || m.panel !== undefined || m.about !== undefined;
};

/** Whether a message to send asks for data of the bot's machine: a panel's request, or an `open` of a path. */
const marksPanel = (argument: unknown): boolean => {
  const m = messageOf(argument);
  return namesPanel(argument) || m.do === "open" || m.path !== undefined;
};

/**
 * Whether the phone's page may send `argument` by `request`: it draws no panel but an agent's view (#617) and the card of a word's
 * answer, whose requests go by `channels:send`, whole. A composer's send, which takes the same message, asks none.
 */
function mayFromPhone(request: Channel, argument: unknown): boolean {
  if (request === "window:open") return setupAsked(argument) !== undefined;
  if (request !== "channels:send" && request !== "composer:send") return true;
  if (!marksPanel(argument)) return true;
  const m = messageOf(argument);
  if (request !== "channels:send") return false;
  return (
    (m.run !== undefined && isPanelRequest(m, "agent", AGENT_FIELDS)) ||
    (isPanelRequest(m, "word", ["text"]) && typeof m.text === "string" && isAnswerWord(m.text))
  );
}

/** The act a `sections:arrange` asks for. */
const actOf = (argument: unknown): ArgOf<"sections:arrange">["act"]["is"] =>
  (argument as ArgOf<"sections:arrange">).act.is;

/** Whether a message to send carries a new thread's start: only the main process writes one, from `start:send`. */
const carriesStart = (argument: unknown): boolean =>
  (argument as { message?: { start?: unknown } } | undefined)?.message?.start !== undefined;

/** Whether a message to send is a thread's field: its note or its state. */
const threadField = (argument: unknown): "note" | "state" | undefined => {
  const is = (argument as { message?: { is?: unknown } } | undefined)?.message?.is;
  return is === "note" || is === "state" ? is : undefined;
};

/** Whether a `window:open` asks for a file's window, whose bytes only a page that draws a thread holds. */
const opensFile = (argument: unknown): boolean => {
  const asked = argument as { content?: { kind?: unknown }; held?: unknown } | undefined;
  return asked?.content?.kind === "file" || asked?.held !== undefined;
};

/**
 * What a thread's window sends only with a certain argument (#115): of the settings, the read marks alone; of the main window, the
 * conversation of the thread it is bound to (`Go to #channel`), which `window:open` of the main window's content is no way around.
 */
function mayFromThread(binding: Binding | null, request: Channel, argument: unknown): boolean {
  if (request === "prefs:set")
    return Object.keys(argument as object).every((key) => key === "read");
  if (request === "window:open") return (argument as ArgOf<"window:open">).content.kind !== "main";
  // Its composer opens no thread: a send that leaves the thread is the main window's and the composer's own.
  if (request === "composer:send") return (argument as ArgOf<"composer:send">).newThread !== true;
  // It ticks nothing of its own: it removes a chip of the draft of its thread.
  if (request === "composer:tick") {
    const { on, place } = argument as ArgOf<"composer:tick">;
    return (
      !on &&
      !place.panel &&
      binding !== null &&
      place.channel === binding.channel &&
      place.thread === binding.thread
    );
  }
  if (request === "window:show-main") {
    const { channel, thread, inChannel } = argument as ArgOf<"window:show-main">;
    return (
      inChannel === true &&
      binding !== null &&
      channel === binding.channel &&
      thread === binding.thread
    );
  }
  return true;
}

/**
 * Whether a window of `kind`, opened with `binding`, may send `request` with this shape-checked
 * `argument`: it is on the kind's list; a panel's own fields are the main, thread and issue windows' alone, and the phone's page's
 * in an agent's view's request (`mayFromPhone`);
 * a file's window is opened by the main and thread windows alone; a thread's window is narrowed further by
 * `mayFromThread`; and the issue window (a form a broken page
 * could use) writes only the requests of `mayAskIssue` and names no channel or bot but its own, and
 * no subject but the one it was opened with. An issue window with no binding may send nothing.
 *
 * The phone's page is bound to nothing and draws every screen: of the windows it opens a set-up's screen alone (the others are its
 * own), and it tells that set-up's steps and the message screen's Send, which the main process holds to the screen it follows. Of
 * the panels it asks the agent's and a word's answer alone, and no send of it carries an `open`, a `path`, a `panel`, an
 * `about` or a panel's field otherwise.
 *
 * The form kind's rules hang on the binding, since its other forms have none. A set-up (it draws a
 * bot's folder list and can set bypass) sends only what `SETUP` lists, and its `set`, and takes off the link only what its own
 * sends queued (`queued`); no other form tells a set-up's step. The composer's window opens no window (its set-up goes through
 * `composer:setup`); of the forms, only a channel's settings open one, a set-up of their channel. `start:send` is a bound
 * form's: the message window is one, and the main process answers it only to the window it follows. No page's send carries a `start`.
 *
 * Of the acts on the arrangement, the Settings window sends `ask-beside` and `notify`, its rows over it (#682, push design 6); the
 * menu panel sends `notify` alone, what its Mac holds off. The phone's page sends none.
 */
export function senderMayCall(
  kind: WindowKind,
  binding: Binding | null,
  request: Channel,
  argument: unknown,
  queued: ReadonlySet<string> = new Set(),
): boolean {
  if (!(WINDOWS[kind].may as readonly Channel[]).includes(request)) return false;
  // The two windows that draw a thread: the main window's panel and a thread's own.
  const drawsThreads = kind === "main" || kind === "thread";
  if (request === "window:open" && !drawsThreads && opensFile(argument)) return false;
  if (
    request === "channels:send" &&
    !drawsThreads &&
    kind !== "issue" &&
    kind !== "phone" &&
    asksPanel(argument)
  )
    return false;
  // A thread's note is written from the thread's head, its state from the head, the channel's summary, the board's row and the
  // phone's thread, which shows no note.
  const field = request === "channels:send" && !drawsThreads ? threadField(argument) : undefined;
  if (field && !(kind === "phone" && field === "state")) return false;
  // No page writes a thread's start into a message: it goes by `start:send`, from the window the main process follows.
  const sends = request === "channels:send" || request === "composer:send";
  if (sends && carriesStart(argument)) return false;
  if (kind === "settings" && request === "sections:arrange")
    return actOf(argument) === "ask-beside" || actOf(argument) === "notify";
  if (kind === "menu-panel" && request === "sections:arrange") return actOf(argument) === "notify";
  if (kind === "phone") return mayFromPhone(request, argument);
  const setup = setupOf(kind, binding);
  if (setup) {
    // It takes away the refusal of its own `set` alone, which it says itself (messages design 10).
    if (request === "channels:acknowledge") {
      const { channel, names } = argument as ArgOf<"channels:acknowledge">;
      return channel === setup.channel && names.every((name) => queued.has(name));
    }
    return SETUP.includes(request) && (request !== "channels:send" || maySetUp(setup, argument));
  }
  if (request === "setup:step" || (kind === "form" && request === "channels:acknowledge"))
    return false;
  // The message window is a form bound to its channel; the main process follows one window, so this only keeps the other forms out.
  if (request === "start:send") return binding !== null;
  // A pick with a place fills a composer's draft: the windows that hold one alone may ask it.
  if (request === "dialog:open" && !drawsThreads && kind !== "composer")
    return (argument as { place?: unknown } | undefined)?.place === undefined;
  if (request === "window:open" && kind === "form")
    return binding !== null && setupAsked(argument) === binding.channel;
  if (kind === "thread") return mayFromThread(binding, request, argument);
  if (kind !== "issue") return true;
  if (!binding) return false;
  if (request === "channels:send" && !mayAskIssue(argument)) return false;
  return named(argument).every(([key, id]) =>
    key === "about" ? aboutIs(id, binding.about) : id === binding[key as "channel" | "bot"],
  );
}

/** What the pages' words call the device they are drawn on. */
export type Device = "Mac" | "iPhone";
