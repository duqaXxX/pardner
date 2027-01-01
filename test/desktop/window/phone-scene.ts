/**
 * A paired phone's link as the phone page's tests tell it, over views shaped as the link delivers
 * them: two sections' channels, a session that waits for the owner, one that runs and one at rest.
 * Synthetic content.
 */
import type { Events, Json, Reading } from "../../../app/host-interface.ts";
import { fromHex, type Hex } from "../../../app/pages/shared/reading/ids.ts";
import type { FileView, MessageView } from "../../../src/protocol/index.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { task } from "../rows/session.ts";
import { arrangement, arrived, devices, names } from "./shell.ts";

export const RATES = hexOf(0x11, 32) as Hex;
export const NOTES = hexOf(0x12, 32) as Hex;
export const GENERAL = hexOf(0x13, 32) as Hex;

/** alice's phone, her two bots and bob. */
const ALICE = 2;
const ATLAS = 3;
const BRUNO = 4;
const BOB = 7;

const root = (name: number) => hexOf(ALICE, 32) + hexOf(name, 16);
/** The keys of the three sessions' threads. */
export const WAITING = root(0x20);
export const RUNNING = root(0x40);
export const RESTING = root(0x60);

/** The first piece of a reply of `RUNNING`'s turn, which a line of the channel counts. */
export function replying(now: number): Reading {
  const piece = view(NOTES, {
    row: "piece",
    sender: BRUNO,
    name: 0x4f,
    position: 900,
    time: now - 30_000,
    text: { at: 0, markdown: "The export stops on the empty rows." },
    thread: [ALICE, 0x40],
    re: [BRUNO, 0x41],
  });
  return { is: "delivered", views: [piece] as unknown as Json[] };
}

/** The device list: this iPhone and the two bots. */
export function phoneDevices(): Events["link:devices"] {
  const list = devices();
  const [app, bot] = list.rows;
  if (!app || !bot) throw new Error("the device list has no rows to build on");
  return { ...list, rows: [app, bot, { ...bot, id: hexOf(BRUNO, 32), shortForm: "d4" }] };
}

/** A view of `channel`, its content's thread named in the header as the bot names it. */
function view(
  channel: Hex,
  options: Parameters<typeof messageView>[0] & { files?: FileView[] },
): MessageView {
  return { ...messageView(options), channel: fromHex(channel) };
}

/** As the link tags a bot's title of a thread. */
const TITLED = { field: { slot: "title", senderKind: "bot" } } as const;

/** The events of a paired phone at `now`, in order. */
export function scene(now: number): Reading[] {
  let position = 0;
  const views: MessageView[] = [];
  const put = (
    channel: Hex,
    minutes: number,
    sender: number,
    row: RowName,
    name: number,
    text: Record<string, unknown>,
    more: Partial<Parameters<typeof messageView>[0]> = {},
  ) => {
    position++;
    views.push(
      view(channel, {
        row,
        sender,
        name,
        position,
        time: now - minutes * 60_000,
        text,
        ...more,
      }),
    );
  };
  /** A session of `bot`: the prompt, the start and the title; what it gives back adds to the thread. */
  const session = (
    channel: Hex,
    name: number,
    bot: number,
    minutes: number,
    prompt: string,
    title: string,
  ) => {
    const thread: [number, number] = [ALICE, name];
    const start: [number, number] = [bot, name + 1];
    put(channel, minutes, ALICE, "prompt", name, { text: prompt }, { to: bot });
    put(channel, minutes, bot, "started", name + 1, {}, { re: thread });
    let next = name + 2;
    /** How many texts of the turn are complete, which a line and a request say. */
    let texts = 0;
    const say = (
      at: number,
      row: RowName,
      content: Record<string, unknown>,
      more: Partial<Parameters<typeof messageView>[0]> = {},
    ) => put(channel, at, bot, row, next++, content, { thread, re: start, ...more });
    say(minutes, "title", { title }, TITLED);
    return {
      line: (at: number, task: Record<string, unknown>) => say(at, "line", { at: texts, ...task }),
      ask: (at: number, title: string, request: Record<string, unknown>) =>
        say(at, "request", { at: texts, title, request }),
      part: (at: number, markdown: string) => say(at, "piece", { at: texts++, markdown }),
      answer: (at: number, markdown: string) => say(at, "closing", { texts: [markdown] }),
      turnEnd: (at: number, duration: string) =>
        say(at, "work-done", {
          duration,
          session: "Opus 5.5 · effort high · main +12 −3 · ctx 14%",
        }),
    };
  };
  const read = (file: string) => ({
    title: `Read(${file})`,
    status: "complete",
    fold: ["Read {n} file", "Read {n} files"],
  });

  put(RATES, 1500, BOB, "text", 0x80, {
    markdown: "The new price list arrives on Friday. Keep the old one until then.",
  });

  put(RATES, 1600, ATLAS, "channel", 0x70, {
    folder: "/srv/code/rates-engine",
    state: "usable",
    defaults: { model: "opus", effort: "high", mode: "normal" },
    working: [],
    unbound: false,
    github: false,
  });

  const rates = session(
    RATES,
    0x60,
    ATLAS,
    90,
    "add a currency column to the rates table",
    "Add a currency column",
  );
  rates.answer(80, "Added the column and updated two tests.");
  rates.turnEnd(80, "2m 14s");

  const fix = session(
    RATES,
    0x20,
    ATLAS,
    12,
    "the rates table rounds 0.005 down. Find out why and fix it.",
    "Fix rounding in the rates table",
  );
  fix.turnEnd(11, "");
  fix.part(11, "I will read the rounding code and its tests first.");
  fix.line(11, {
    title: "Grep(roundHalf)",
    status: "complete",
    fold: ["Searched {n} pattern", "Searched {n} patterns"],
    detail: { input: "roundHalf", output: "2 matches" },
  });
  fix.line(11, read("src/rounding.ts"));
  fix.line(11, read("test/rounding.test.ts"));
  fix.line(10, {
    title: "Update(src/rounding.ts)",
    status: "complete",
    preview: {
      title: "Update(src/rounding.ts)",
      summary: "Added 2 lines, removed 1 line",
      body: ' 11 export function roundHalf(v: string) {\n-12   return Math.floor(+v * 100 + 0.5);\n+12   const [a, b = ""] = v.split(".");\n+13   return round(a, b);\n 14 }',
      language: "diff",
    },
  });
  fix.line(10, {
    title: "Bash(npm test -- rounding)",
    status: "complete",
    output: "rounds 1.004 to 1.00\nrounds 1.005 to 1.01",
  });
  fix.ask(2, "Allow this command?", {
    type: "permission",
    toolName: "Bash",
    description: "Compare the invoice totals before and after the change",
    input: { command: "node scripts/invoice-totals.js --month 2026-11 --compare main" },
  });

  const exporting = session(
    NOTES,
    0x40,
    BRUNO,
    3,
    "run the export on the sample month",
    "Monthly export fails on empty rows",
  );
  exporting.line(1, {
    title: "Run the export on the sample month",
    status: "in_progress",
    task: true,
    startedAt: now - 65_000,
  });

  return [
    names([
      [RATES, "rates-engine"],
      [NOTES, "garden-notes"],
      [GENERAL, "general"],
    ]),
    {
      is: "names",
      value: {
        do: "names",
        names: [{ row: "device", target: filled(BOB, 32), name: "bob" }],
      } as unknown as Json,
    },
    arrangement([{ id: "work", name: "Work", channels: [RATES, NOTES], parent: null }]),
    ...[
      [ATLAS, "atlas"],
      [BRUNO, "bruno"],
    ].map(
      ([bot, name]): Reading => ({
        is: "profile",
        value: {
          do: "profile",
          bot: filled(bot as number, 32),
          profile: { name },
        } as unknown as Json,
      }),
    ),
    {
      is: "delivered",
      views: [
        ...views,
        view(GENERAL, {
          row: "text",
          sender: BOB,
          name: 0x90,
          position: position + 1,
          time: now - 3_000_000,
          text: { markdown: "Lunch at one?" },
        }),
      ] as unknown as Json[],
    },
    arrived,
  ];
}

/** The keys of the threads `extras` adds: a turn the bot lost, a later prompt it never ran, and one of every call a row opens. */
export const CUT = root(0xa0);
export const UNREAD_PROMPT = root(0xb0);
export const CALLS = root(0xc0);

/** A command longer than one line of the phone, which ends in a word to look for. */
export const LONG_COMMAND = `npm run export -- ${"--month 2026-11 ".repeat(9)}--out the-last-word`;

const WIDE = [
  `| ${["Region", "January", "February", "March", "April", "Quarter"].join(" | ")} |`,
  "|---|---|---|---|---|---|",
  `| ${["Northern valleys", "1,204,330.50", "1,100,210.25", "1,310,000.00", "998,100.75", "the-last-cell"].join(" | ")} |`,
].join("\n");

/** Views after `scene`'s, each test's own: a lost turn and a prompt not run in `RATES`, and in `GENERAL` a session of calls and a bot's state. */
export function extras(now: number): Reading {
  let position = 500;
  const views: MessageView[] = [];
  const put = (
    channel: Hex,
    sender: number,
    row: RowName,
    name: number,
    text: Record<string, unknown>,
    more: Partial<Parameters<typeof messageView>[0]> = {},
  ) => {
    position++;
    views.push(view(channel, { row, sender, name, position, time: now - 30_000, text, ...more }));
  };
  /** A prompt to atlas with its start and its title. */
  const session = (channel: Hex, name: number, prompt: string, title: string) => {
    const thread: [number, number] = [ALICE, name];
    const start: [number, number] = [ATLAS, name + 1];
    put(channel, ALICE, "prompt", name, { text: prompt }, { to: ATLAS });
    put(channel, ATLAS, "started", name + 1, {}, { re: thread });
    let next = name + 2;
    const say = (row: RowName, content: Record<string, unknown>, more = {}) =>
      put(channel, ATLAS, row, next++, content, { thread, re: start, ...more });
    say("title", { title }, TITLED);
    return {
      line: (task: Record<string, unknown>) => say("line", { at: 0, ...task }),
      lost: () => say("ended", { ended: "restart" }),
      /** A later prompt of the thread, which the bot never ran. */
      unread: (text: string) => {
        const later: [number, number] = [ALICE, next++];
        put(channel, ALICE, "prompt", later[1], { text }, { to: ATLAS, thread });
        put(channel, ATLAS, "not-run", next++, {}, { re: later, thread });
      },
      answer: (markdown: string) => say("closing", { texts: [markdown] }),
    };
  };
  session(RATES, 0xa0, "rename the rate columns", "Rename the rate columns").lost();
  // Its first prompt was answered: one that never ran opens no session, and the board lists none.
  const old = session(RATES, 0xb0, "clean the old logs", "Clean the old logs");
  old.answer("Cleaned.");
  old.unread("and the caches");
  const calls = session(GENERAL, 0xc0, "run every kind of call", "Check the calls");
  calls.line({
    title: "Bash(npm run export -- --month 2026-11 --month 2026-11 --month 2026-11 --mo…)",
    status: "complete",
    kind: "shell",
    details: `$ ${LONG_COMMAND}`,
    detail: { input: LONG_COMMAND, output: "exported" },
  });
  calls.line({
    title: "Grep(rounding)",
    status: "complete",
    detail: { input: "rounding", output: "3 matches" },
  });
  calls.line({
    title: "SendMessage(ops)",
    status: "complete",
    message: true,
    output: "The whole message, up to LAST-WORD.",
  });
  calls.line({
    title: "Bash(git commit)",
    status: "complete",
    hookFailures: [
      { title: "PreToolUse hook", line: "blocked", text: "All the hook said: HOOK-END", count: 1 },
    ],
  });
  calls.line({
    title: "Agent replied",
    status: "complete",
    agent: "reviewer",
    agentType: "reviewer",
    message: true,
    output: "All the agent said: AGENT-END",
  });
  calls.line({
    title: "Write(src/long.ts)",
    status: "complete",
    preview: {
      title: "Write(src/long.ts)",
      summary: "Wrote 450 lines to src/long.ts",
      body: Array.from({ length: 450 }, (_, at) => `${at + 1} const value${at} = ${at};`).join(
        "\n",
      ),
      language: "",
    },
  });
  calls.answer(WIDE);
  // A bot bound by its answer to a `set`, which has not said what its new threads start with.
  put(GENERAL, ALICE, "control", 0xd0, { do: "set", folder: "/srv/code/general" }, { to: ATLAS });
  put(GENERAL, ATLAS, "started", 0xd1, {}, { re: [ALICE, 0xd0] });
  put(
    GENERAL,
    ATLAS,
    "control-answer",
    0xd2,
    { markdown: "Bound.", bind: { folder: "/srv/code/general", state: "usable", applied: true } },
    { re: [ATLAS, 0xd1] },
  );
  // A word whose answer stands under it in the channel, with no thread to open.
  const word: [number, number] = [ALICE, 0xe0];
  const under = { thread: word, re: [ATLAS, 0xe1] as [number, number] };
  put(GENERAL, ALICE, "prompt", 0xe0, { text: "/context" }, { to: ATLAS });
  put(GENERAL, ATLAS, "started", 0xe1, {}, { thread: word, re: word });
  put(GENERAL, ATLAS, "closing", 0xe2, { texts: ["Context used: 14%."], session: false }, under);
  put(
    GENERAL,
    ATLAS,
    "line",
    0xe3,
    {
      at: 0,
      title: "SendMessage(ops)",
      status: "complete",
      message: true,
      output: "The answer to the word, up to WORD-END.",
      hookFailures: [
        { title: "PostToolUse hook", line: "blocked", text: "All of it: WORD-HOOK", count: 1 },
      ],
    },
    under,
  );
  return { is: "delivered", views: views as unknown as Json[] };
}

/** A session of atlas's at rest in `GENERAL`, which launched an agent, edited a file and sent a text file. */
export const LAUNCHED = root(0xf0);
/** Its line that launched the agent, and the one that names a file. */
export const AGENT_LINE = hexOf(ATLAS, 32) + hexOf(0xf3, 16);
export const PATH_LINE = hexOf(ATLAS, 32) + hexOf(0xf4, 16);

/** `LAUNCHED`'s views, then `more` items of atlas's turn, written at `now`: each a row with its content. */
export function launched(
  now: number,
  more: [row: RowName, content: Record<string, unknown>][] = [],
): Reading {
  const thread: [number, number] = [ALICE, 0xf0];
  const inThread = (
    row: RowName,
    name: number,
    content: Record<string, unknown>,
    rest: Partial<Parameters<typeof messageView>[0]> & { files?: FileView[] } = {},
  ) =>
    view(GENERAL, {
      row,
      sender: ATLAS,
      name,
      position: 600 + name,
      time: now - 20_000,
      text: content,
      thread,
      re: [ATLAS, 0xf1],
      ...rest,
    });
  const line = (name: number, title: string, fields: Record<string, unknown>) =>
    inThread("line", name, { at: 0, ...task(title, fields) });
  const views = [
    view(GENERAL, {
      row: "prompt",
      sender: ALICE,
      name: 0xf0,
      to: ATLAS,
      position: 600 + 0xf0,
      time: now - 20_000,
      text: { text: "check the docs" },
    }),
    view(GENERAL, {
      row: "started",
      sender: ATLAS,
      name: 0xf1,
      re: thread,
      position: 600 + 0xf1,
      time: now - 20_000,
      text: {},
    }),
    inThread("title", 0xf2, { title: "Check the docs page" }, TITLED),
    line(0xf3, "Check the docs", {
      task: true,
      kind: "agent",
      agent: "Check the docs",
      agentType: "implementer",
      model: "Sonnet 5.6",
      effort: "high",
      run: "session/agent",
    }),
    line(0xf4, "Update(notes.md)", { kind: "edit", path: "/srv/code/general/notes.md" }),
    inThread(
      "text",
      0xf5,
      { title: "notes.txt", markdown: "" },
      { files: [fileView(0xf5, "notes.txt", "text/plain")] },
    ),
    inThread("closing", 0xf6, { texts: ["Started it."] }),
    ...more.map(([row, content], at) => inThread(row, 0xf7 + at, content, { time: now })),
  ];
  return { is: "delivered", views: views as unknown as Json[] };
}

/** atlas as it is when it sends an agent's transcript (`panels`). */
export const serving = (panels: string[]): Reading => ({
  is: "profile",
  value: {
    do: "profile",
    bot: filled(ATLAS, 32),
    profile: { name: "atlas", panels },
  } as unknown as Json,
});
