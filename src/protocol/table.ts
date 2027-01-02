/**
 * The table of the fields (messages design, sections 4 and 7): for each row its numbers in the clear header, who
 * writes it, what `re` and `thread` hold, where it lives, which one counts and its fields. From it come the type of
 * each content, the writer and the reader with its checks, the text a search reads (`items.ts`) and the vectors
 * (`vectors.ts`). A field is added here and nowhere else.
 */
import {
  BIND_STATES,
  type Bind,
  type BindState,
  defaultsOf,
  type FieldSettings,
  MAX_COST,
  MODES,
  planBeside,
  readableSteps,
  readableWorking,
  readBind,
  readWindow,
  readWorking,
  type StateDefaults,
  settingsOf,
  type ThreadStep,
  type UsageWindow,
  type WorkingRoot,
} from "./bot-state.ts";
import { isRecord } from "./bytes.ts";
import { type ImageEntry, readImageList } from "./image-list.ts";
import { type LineDetail, readCalls, readDetail, readFailures } from "./line-parts.ts";
import { folderText } from "./name-rule.ts";
import { NOTIFY_TOGGLES } from "./notify-toggles.ts";
import {
  MAX_CHANNELS,
  MAX_FOLDERS,
  MAX_LEVELS,
  MAX_MODELS,
  MAX_PANELS,
  MAX_SECTIONS,
  nameFits,
  nameTaken,
  personHolds,
  readableBuild,
  readableFolder,
  readableRoot,
  readableVersion,
  readIcon,
  sidebarHolds,
  standingParents,
} from "./profile-rules.ts";
import { pushRegistrationJson, readPushRegistration } from "./push.ts";
import {
  BAD,
  carrying,
  checked,
  codePoints,
  type Form,
  fields,
  flag,
  fromReader,
  hex,
  int,
  list,
  maybe,
  needed,
  num,
  type Of,
  only,
  record,
  type Shape,
  searchable,
  skipped,
  text,
  union,
  visibleCodePoints,
  word,
} from "./shape.ts";
import {
  LAST_MOMENT,
  LINE_KINDS,
  LINE_STATUSES,
  type LineStatus,
  MAX_NOTE,
  PANELS,
  REPOSITORY_LIMIT,
  RUN_LIMIT,
  WORK_STATES,
} from "./words.ts";
import { readWorkGit, type WorkGit } from "./work-git.ts";

/** The `type` byte of a header. */
export const TYPE = { message: 1, approval: 2, info: 3 } as const;

export interface Row {
  readonly type: (typeof TYPE)[keyof typeof TYPE];
  /** The `topic` byte, 0 for none. A number is never used again for another thing. */
  readonly topic: number;
  readonly by: "app" | "bot" | "any";
  /** Addressed: the header holds `to`. */
  readonly to: boolean;
  /** What `re` names: nothing, an item of the writer's own, one of the device it is `to`, one that must be there, one that may, or (a text) the turn's start when a bot writes it in a turn. */
  readonly re: "none" | "own" | "to" | "named" | "any" | "turn";
  readonly thread: "may" | "must" | "no";
  /** Whether it ends the item its `re` names; `may`: the header says. */
  readonly closes: boolean | "may";
  /** In a conversation channel, or in the person's space. */
  readonly place: "conversation" | "space";
  /** What a device that keeps a copy does with an item (local copy design 3): `copy` keeps it, opened, with its thread; `relay` keeps where it is; `newest` keeps the newest that counts and the one before. */
  readonly mark: "copy" | "relay" | "newest";
  /** Which of several counts: each, the first for what it names, or the last in the thread, of each bot, in the channel, in the space or of each device. */
  readonly counts: "each" | "first" | "thread" | "bot" | "channel" | "space" | "device";
  /** A search leaves this row out though it has a searchable field. */
  readonly unsearched?: true;
  /** The length a content is padded to with spaces, so that its size says nothing. */
  readonly pad?: number;
  readonly content: Form<unknown> & { readonly fields: Readonly<Record<string, Shape<unknown>>> };
  /**
   * What the content must hold beyond its fields' shapes, for its writer and its reader alike: a rule across fields,
   * or over the whole content. `value` is the content as read, `json` as parsed.
   */
  readonly holds?: (value: unknown, json: Record<string, unknown>, content: string) => boolean;
  /**
   * What a writer does with a value before its reader checks it: it leaves out what today's writer leaves out and a
   * reader refuses, and throws where today's writer throws and a reader would skip.
   */
  readonly kept?: (value: unknown) => unknown;
}

// `C` keeps a row's `counts` as written, so that the rows that are a field of their thread have a type of their own.
const row = <F extends Record<string, Shape<unknown>>, C extends Row["counts"]>(
  type: keyof typeof TYPE,
  topic: number,
  by: Row["by"],
  spec: F,
  columns: Partial<Omit<Row, "type" | "topic" | "by" | "content" | "counts">> & { counts?: C } = {},
  // How the fields are read: `carrying` for a content that is rewritten whole.
  made: typeof fields<F> = fields,
) => ({
  type: TYPE[type],
  topic,
  by,
  to: false,
  re: "none" as Row["re"],
  thread: "may" as Row["thread"],
  closes: false as Row["closes"],
  place: "conversation" as Row["place"],
  mark: "copy" as Row["mark"],
  ...columns,
  counts: (columns.counts ?? "each") as C,
  content: made(spec),
});

// A length or a count with no rule of its own: the size of a message bounds the whole content.
const MANY = Number.MAX_SAFE_INTEGER;
const long = text(MANY);
const orNull = <T>(inner: Form<T>) => union(inner, only(null));
const moment = int(0, MANY);
const finite = num(-Number.MAX_VALUE, Number.MAX_VALUE);
// A moment or a length as the app's pages take one, a fraction included.
const appMoment = num(0, LAST_MOMENT);

// A word today's reader asks for, so an absent one does not read; an app that reads one a later version added still
// finds none, and the type says so.
const asked = <T>(words: Form<T>): Form<T | undefined> => words;

const messageName = hex(16);
const channelId = hex(32);

// The mode a thread's start asks. Its sample is `bypass`: the sample's start holds `plan`, which is beside that alone.
const startMode: Form<(typeof MODES)[number] | undefined> = {
  ...asked(word(...MODES)),
  sample: () => "bypass",
};

/** What a channel's next thread starts with. */
const defaults = fromReader<StateDefaults>(defaultsOf, {
  model: "a",
  effort: "a",
  mode: "bypass",
  plan: true,
});

/** The settings in force in a thread. */
const settings = fromReader<FieldSettings>(settingsOf, {
  model: "a",
  effort: "a",
  mode: "plan",
  bypass: true,
  planStays: true,
  runs: "a",
});

const bind = fromReader<Bind>(readBind, { folder: "a", state: "usable", applied: true });

// A state an app does not know is none it can draw: the channel's item is unreadable, and it shows the last one it can
// read (design 7).
const bindState = checked(
  (v): v is BindState => (BIND_STATES as readonly unknown[]).includes(v),
  "usable",
);

/** A cost and when it was noted. */
const COST = { at: moment, cost: num(0, MAX_COST) };

const images = skipped(
  fromReader<ImageEntry[]>(readImageList, [{ sha256: "ab".repeat(32), name: "a" }]),
);

/** How a turn ended, when not by itself. */
const ENDED = ["stopped", "restart", "removed", "failed"] as const;

// A status a reader does not know leaves a `line` with none, and it is no line: the check refuses it there.
const status = checked(
  (v): v is LineStatus => (LINE_STATUSES as readonly unknown[]).includes(v),
  "pending",
);

/**
 * A line of a tool, a task or a step: a `line` holds it whole, a `line-change` the fields that changed. The parts
 * beside its title and status read as `readLine` of the app's pages reads them.
 */
const LINE = {
  title: maybe(searchable(long)),
  status: maybe(word(...LINE_STATUSES)),
  details: skipped(orNull(long)),
  output: skipped(orNull(long)),
  task: skipped(flag),
  message: skipped(flag),
  agent: skipped(orNull(long)),
  agentType: skipped(long),
  model: skipped(long),
  effort: skipped(long),
  hookFailures: skipped(fromReader(readFailures, [{ title: "a", line: "a", text: "a", count: 1 }])),
  calls: skipped(fromReader(readCalls, 1)),
  preview: skipped(
    orNull(
      fields({
        title: long,
        summary: long,
        body: long,
        language: skipped(long),
        plain: skipped(flag),
        record: skipped(flag),
      }),
    ),
  ),
  detail: skipped(fromReader<LineDetail>(readDetail, { input: "a", output: "a", prose: true })),
  // The bot drops one over `PATH_MAX` before it writes (`fitLine`).
  path: skipped(long),
  fold: skipped(list(long, 2, 2)),
  kind: skipped(word(...LINE_KINDS)),
  denied: skipped(only(true)),
  step: skipped(only(true)),
  startedAt: skipped(orNull(finite)),
  background: skipped(only(true)),
  run: skipped(text(RUN_LIMIT, 1)),
};

const optionalText = skipped(orNull(long));

/**
 * What a request asks, by its `type`: the seam's `OwnerRequest` without the ids of the bot's machine and the agent's words
 * for the tool, which the title holds, and what no card draws. What a card can do without reads as `readOwnerRequest` reads it, dropped when it does not.
 */
const REQUEST = union(
  fields({
    type: only("permission"),
    toolName: long,
    input: checked(isRecord, {}),
    description: optionalText,
    plan: optionalText,
    // No `word` for `is`: an unknown one names no input, so the subject goes, as `readSubject` drops it.
    subject: skipped(
      orNull(
        fields({ key: long, is: union(only("file"), only("command")), quiet: list(long, MANY) }),
      ),
    ),
  }),
  fields({
    type: only("question"),
    title: optionalText,
    questions: list(
      fields({
        header: skipped(long),
        text: long,
        multiSelect: skipped(flag),
        options: list(
          fields({ label: long, description: optionalText, preview: optionalText }),
          MANY,
        ),
      }),
      MANY,
    ),
  }),
  // `other`: a channel's id and a thread's key, as the app keys them.
  fields({
    type: only("hold"),
    other: skipped(fields({ channel: channelId, thread: hex(48) })),
    link: long,
  }),
  fields({ type: only("shell"), command: long, folder: long }),
  fields({
    type: only("terminal"),
    state: asked(word("open", "busy", "move", "background")),
    running: optionalText,
    command: optionalText,
  }),
);

const ANSWER = union(
  fields({ type: only("permission"), allow: flag }),
  fields({
    type: only("question"),
    answers: orNull(record(union(long, list(long, MANY)), MANY, long)),
  }),
  fields({ type: only("hold"), send: flag }),
  fields({ type: only("shell"), run: flag }),
  fields({ type: only("terminal"), go: flag }),
);

const botName = checked(nameTaken, "a");
const description = visibleCodePoints(120, 1);
const deviceName = checked((v): v is string => nameFits("device", v), "a");
// The sample is the header of a 16x16 PNG, which is all a reader of an icon reads.
const icon = checked(
  (v): v is string => readIcon(v) !== undefined,
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAQ",
);

// `null` for none, which an absent one reads as.
const window = fromReader<UsageWindow | null>(readWindow, { percent: 1, resetsAt: 1 });

const git = fromReader<WorkGit>(readWorkGit, {
  commits: 0,
  items: 0,
  issues: 0,
  repositories: [],
});

// A toggle that does not read is absent, which reads as on; one a later version added is carried over.
const notify = carrying(
  Object.fromEntries(NOTIFY_TOGGLES.map((toggle) => [toggle, skipped(flag)])) as Record<
    (typeof NOTIFY_TOGGLES)[number],
    Form<boolean | undefined>
  >,
);

const listed = list(
  carrying({
    id: hex(16),
    name: deviceName,
    channels: list(channelId, MAX_CHANNELS),
    parent: skipped(hex(16)),
  }),
  MAX_SECTIONS,
);
/** The sidebar's sections, a `parent` that stands under nothing absent. */
const sections: typeof listed = {
  ...listed,
  // Two, one under the other: a lone section's parent could only be itself.
  sample: () =>
    listed
      .sample()
      .flatMap(({ parent: _itself, ...top }) => [
        top,
        { ...top, id: "cd".repeat(16), channels: [], parent: top.id },
      ]),
  read: (v, met) => {
    const got = listed.read(v, met);
    if (got === BAD || got === undefined) return got;
    const standing = standingParents(new Map(got.map((s) => [s.id, s.parent ?? null])));
    return got.map(({ id, name, channels, parent: _named, ...rest }) => {
      const parent = standing.get(id);
      return { id, name, channels, ...(parent && { parent }), ...rest };
    });
  },
};

const root = { sender: "ab".repeat(32), name: "ab".repeat(16) };
const working = fromReader<WorkingRoot[]>(readWorking, [root]);
// None for a list with no step that reads, as for what is no list.
const steps = skipped(
  fromReader<ThreadStep[]>(
    (v) => {
      const read = readableSteps(v);
      return read.length > 0 ? read : undefined;
    },
    [{ ...root, path: "a", at: 1 }],
  ),
);

export const TABLE = {
  prompt: row(
    "message",
    0,
    "app",
    {
      text: searchable(long),
      images,
      start: maybe(
        needed(
          fields({
            model: visibleCodePoints(128, 1),
            effort: visibleCodePoints(32, 1),
            mode: startMode,
            plan: maybe(only(true)),
          }),
        ),
      ),
      beside: maybe(only(true)),
    },
    {
      // Plan is beside bypass alone: what a start without it would mean, no bot takes. A mode the reader does not
      // know is left out before this, and a bot takes such a start as unknown.
      holds: (value) => {
        const { start } = value as { start?: { mode?: string; plan?: true } };
        return !start || start.mode === undefined || planBeside(start.plan, start.mode);
      },
      to: true,
    },
  ),
  // A person's text, a notice of the bot, a file it shares (`title`).
  text: row(
    "message",
    0,
    "any",
    {
      markdown: searchable(long),
      say: skipped(word("notice", "say", "tell")),
      title: maybe(searchable(long)),
      images,
    },
    { re: "turn" },
  ),
  closing: row(
    "message",
    0,
    "bot",
    {
      texts: searchable(list(long, MANY, 1)),
      ended: maybe(word(...ENDED)),
      // A text was over the size of a message and was cut at it.
      cut: maybe(only(true)),
      // No session ran: an answer of the daemon's own.
      session: skipped(only(false)),
    },
    { re: "own", closes: true, counts: "first" },
  ),
  // `at`: how many texts of the turn were complete before it, here and on a line and a request.
  // Found once its turn closes, in the closing message (messages design 13, case 11).
  piece: row(
    "message",
    1,
    "bot",
    { at: int(0, MANY), markdown: searchable(long) },
    { re: "own", unsearched: true, mark: "relay" },
  ),
  // `of`: the line whose images this is. `scheduledAt`: when a scheduled task ran.
  line: row(
    "message",
    2,
    "bot",
    {
      at: int(0, MANY),
      ...LINE,
      // A whole line has both: with either missing or unread it is none.
      title: searchable(long),
      status,
      of: maybe(messageName),
      scheduledAt: skipped(appMoment),
    },
    { re: "own", mark: "relay" },
  ),
  // An edit is left out of a search, this and the next two (message search design, S7).
  "line-change": row("message", 3, "bot", LINE, {
    re: "own",
    closes: "may",
    unsearched: true,
    mark: "relay",
  }),
  change: row(
    "message",
    4,
    "any",
    { markdown: skipped(searchable(long)), withdrawn: skipped(only(true)) },
    { re: "own", unsearched: true },
  ),
  request: row(
    "approval",
    0,
    "bot",
    // A request that does not read is a row with its title and no controls, as today.
    { at: int(0, MANY), title: searchable(long), request: skipped(REQUEST) },
    {
      re: "own",
      // A writer's request that a reader would drop is a card nobody can answer: it throws.
      kept: (value: unknown) => {
        if (
          isRecord(value) &&
          value.request !== undefined &&
          REQUEST.read(value.request, { word: false }) === BAD
        )
          throw new RangeError("a request that does not read");
        return value;
      },
    },
  ),
  decision: row("approval", 5, "app", { answer: ANSWER }, { to: true, re: "to", counts: "first" }),
  // What became of a request; `markdown` is the sentence that takes an answered question's place.
  outcome: row(
    "approval",
    6,
    "bot",
    {
      withdrawn: skipped(only(true)),
      answered: skipped(only(true)),
      markdown: skipped(searchable(long)),
    },
    { re: "own", closes: true, counts: "first", unsearched: true },
  ),
  started: row("info", 7, "bot", {}, { re: "any", counts: "first" }),
  "not-run": row(
    "info",
    8,
    "bot",
    { why: skipped(word("unreadable", "relay-restarted", "removed", "newer-bot")) },
    { re: "named", closes: true, counts: "first" },
  ),
  ended: row(
    "info",
    9,
    "bot",
    {
      ended: maybe(word(...ENDED)),
      session: skipped(only(false)),
    },
    { re: "own", closes: true, counts: "first" },
  ),
  // `do`: stop, set (any of folder, model, effort, plan and bypass; a `folder` of null unbinds) or open (`path`); `panel`: what a panel asks, with its own fields.
  // A panel's field is `skipped` where today's bot drops it, or refuses the request with none as with a bad one.
  control: row(
    "info",
    10,
    "app",
    {
      do: maybe(word("set", "stop", "open")),
      folder: maybe(orNull(checked(folderText, "a"))),
      model: maybe(visibleCodePoints(128, 1)),
      effort: maybe(visibleCodePoints(32, 1)),
      plan: needed(maybe(flag)),
      bypass: needed(maybe(flag)),
      path: maybe(long),
      panel: maybe(word(...PANELS)),
      text: maybe(long),
      about: skipped(
        fields({
          channel: long,
          thread: maybe(long),
          repository: maybe(text(REPOSITORY_LIMIT, 1)),
        }),
      ),
      sha: skipped(long),
      item: skipped(word("issue", "pull")),
      number: skipped(int(1, MANY)),
      title: skipped(long),
      body: skipped(long),
      by: maybe(long),
      template: maybe(fields({ file: long, oid: long })),
      answers: maybe(record(union(long, list(long, MANY), list(flag, MANY)), MANY, long)),
      expect: skipped(long),
      restart: skipped(word("now", "wait")),
      run: skipped(long),
      have: skipped(long),
      // A value sets a field of the bot's card, null removes it.
      card: maybe(
        fields({
          name: maybe(orNull(botName)),
          description: maybe(orNull(description)),
          picture: maybe(orNull(only(true))),
        }),
      ),
      seed: maybe(
        fields({
          name: maybe(botName),
          description: maybe(description),
          picture: maybe(only(true)),
        }),
      ),
    },
    { to: true, mark: "relay" },
  ),
  // What is now in force, or why not; a panel's answer, whose result is its file.
  "control-answer": row(
    "info",
    11,
    "bot",
    {
      markdown: skipped(long),
      bind: skipped(bind),
      defaults: skipped(defaults),
      settings: skipped(settings),
      panel: skipped(long),
      modified: skipped(finite),
      session: skipped(only(false)),
      unknown: skipped(only(true)),
    },
    { re: "own", closes: true, counts: "first", mark: "relay" },
  ),
  // `duration` in the words the thread draws, `durationMs` for what tells the owner; `session` is the session line.
  "work-done": row("info", 12, "bot", {
    duration: skipped(long),
    durationMs: skipped(appMoment),
    session: skipped(long),
    usage: skipped(fields({ at: appMoment, cost: num(0, MAX_COST) })),
  }),
  title: row("info", 13, "bot", { title: searchable(long) }, { thread: "must", counts: "thread" }),
  settings: row("info", 14, "bot", { settings }, { thread: "must", counts: "thread" }),
  work: row(
    "info",
    15,
    "bot",
    { session: maybe(long), usage: maybe(fields(COST)), git: maybe(git) },
    { thread: "must", counts: "thread" },
  ),
  next: row(
    "info",
    16,
    "bot",
    // The bot cuts a guess to `NEXT_LIMIT` as it writes it; a reader takes any.
    { next: text(MANY, 1) },
    { thread: "must", counts: "thread" },
  ),
  note: row(
    "info",
    17,
    "app",
    { note: codePoints(MAX_NOTE) },
    { thread: "must", counts: "thread" },
  ),
  state: row(
    "info",
    18,
    "app",
    { state: asked(word(...WORK_STATES)) },
    // The relay sees a message's size, so the size must say nothing (thread state design 2).
    { thread: "must", counts: "thread", pad: 32 },
  ),
  channel: {
    ...row(
      "info",
      19,
      "bot",
      {
        folder: checked(folderText, "a"),
        state: bindState,
        defaults,
        working,
        steps,
        unbound: maybe(flag),
        github: maybe(flag),
        repository: maybe(flag),
      },
      { thread: "no", counts: "bot", mark: "newest" },
    ),
    // A writer drops a root that does not read and the ones over the limit, which a reader refuses, and writes a flag only when true.
    kept: (value: unknown) => {
      if (!isRecord(value)) return value;
      const { working, unbound, github, repository } = value;
      return {
        ...value,
        ...(Array.isArray(working) && { working: readableWorking(working) }),
        unbound: unbound === true || undefined,
        github: github === true || undefined,
        repository: repository === true || undefined,
      };
    },
  },
  "channel-name": row(
    "info",
    20,
    "app",
    { name: checked((v): v is string => nameFits("channel-name", v), "a") },
    { thread: "no", counts: "channel", mark: "newest" },
  ),
  usage: row(
    "info",
    21,
    "bot",
    { at: moment, session: window, week: window, cost: maybe(num(0, MAX_COST)) },
    { thread: "no", place: "space", counts: "bot", mark: "newest" },
  ),
  profile: row(
    "info",
    22,
    "bot",
    {
      name: botName,
      account: maybe(
        fields({
          name: visibleCodePoints(256),
          plan: orNull(visibleCodePoints(256)),
          login: maybe(word("signed-out")),
          loginEndsAt: maybe(moment),
        }),
      ),
      icon: maybe(icon),
      card: maybe(
        union(
          fields({
            name: maybe(botName),
            description: maybe(description),
            picture: maybe(only(true)),
          }),
          only(true),
        ),
      ),
      models: maybe(
        list(
          fields({
            value: visibleCodePoints(128, 1),
            name: visibleCodePoints(128, 1),
            effort: maybe(list(visibleCodePoints(32, 1), MAX_LEVELS, 1)),
            default: maybe(flag),
          }),
          MAX_MODELS,
        ),
      ),
      folders: maybe(list(checked(readableFolder, "a"), MAX_FOLDERS)),
      root: maybe(checked(readableRoot, "a")),
      panels: maybe(list(visibleCodePoints(32, 1), MAX_PANELS)),
      start: maybe(only(true)),
      version: maybe(checked(readableVersion, "1.0.0")),
      build: maybe(checked(readableBuild, "abcdef0")),
    },
    {
      thread: "no",
      place: "space",
      counts: "bot",
      mark: "newest",
      // A writer says which model is the default, never that one is not.
      kept: (value: unknown) =>
        isRecord(value) && Array.isArray(value.models)
          ? {
              ...value,
              models: value.models.map((m: unknown) =>
                isRecord(m) && m.default === false ? { ...m, default: undefined } : m,
              ),
            }
          : value,
      // A folder the channels may be bound under is named with the folders that are under it.
      holds: (value) => {
        const { root, folders } = value as { root?: string; folders?: string[] };
        return root === undefined || folders !== undefined;
      },
    },
  ),
  person: row(
    "info",
    23,
    "app",
    {
      name: checked((v): v is string => nameFits("person", v), "a"),
      icon: orNull(icon),
    },
    {
      thread: "no",
      place: "space",
      counts: "space",
      mark: "newest",
      holds: (_value, json, content) => personHolds(json, content),
    },
    carrying,
  ),
  sidebar: row(
    "info",
    24,
    "app",
    {
      sections,
      panels: skipped(channelId),
      askBeside: skipped(flag),
      notify: skipped(notify),
    },
    {
      thread: "no",
      place: "space",
      counts: "space",
      mark: "newest",
      holds: (value, json, content) =>
        sidebarHolds(
          value as { sections: { id: string; channels: string[] }[] },
          json as { sections: object[] },
          content,
        ),
    },
    carrying,
  ),
  device: row(
    "info",
    25,
    "app",
    {
      name: deviceName,
      // As `readPush` reads it: with no key, as a file holds it (`withoutNoteKey`), there is no registration.
      push: skipped(
        fromReader(
          (v) => {
            const read = readPushRegistration(v);
            return read && pushRegistrationJson(read);
          },
          { token: "ab", environment: "sandbox", topic: "a", key: "ab".repeat(32) },
        ),
      ),
    },
    {
      thread: "no",
      place: "space",
      counts: "device",
      mark: "newest",
      // `encodeName` writes no registration for a falsy one, and throws for one that does not read.
      kept: (value: unknown) => {
        if (isRecord(value) && value.push && !readPushRegistration(value.push))
          throw new RangeError("a push registration that does not read");
        return value;
      },
    },
  ),
} satisfies Record<string, Row>;

export type RowName = keyof typeof TABLE;
/** The rows that are a field of their thread: the newest message of a sender is its value. */
export type ThreadRow = {
  [N in RowName]: (typeof TABLE)[N] extends { readonly counts: "thread" } ? N : never;
}[RowName];
export type Rows = Readonly<Record<RowName, Row>>;
/** The content of an item of the row `N`, as its writer takes it and its reader gives it. */
export type Content<N extends RowName> = Of<(typeof TABLE)[N]["content"]>;
