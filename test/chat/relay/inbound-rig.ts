/**
 * The rig of `inbound.test.ts`, shared with `app-answers.test.ts`: real sealed and signed messages of
 * `test/protocol/sequence.ts` fed to `Inbound` as the connection would, the outbox and the store replaced
 * by records.
 */
import { join } from "node:path";
import type { ImageLimits } from "../../../src/agent/seam.ts";
import type { CardRequest } from "../../../src/chat/relay/card.ts";
import { referenceOf, toHex } from "../../../src/chat/relay/hex.ts";
import { Inbound } from "../../../src/chat/relay/inbound.ts";
import { listRefusedText, type Outbox } from "../../../src/chat/relay/outbox.ts";
import type { Appending, Store } from "../../../src/chat/relay/store.ts";
import type { Owner } from "../../../src/chat/relay/turn-end.ts";
import type { ChatInbound, InboundMessage, OwnerAnswer } from "../../../src/chat/seam.ts";
import type { Decision } from "../../../src/protocol/bot-reader.ts";
import { bytesEqual } from "../../../src/protocol/bytes.ts";
import { head } from "../../../src/protocol/items.ts";
import type { LoggedMember } from "../../../src/protocol/member-log.ts";
import type { Message } from "../../../src/protocol/messages.ts";
import type { Draft, OutboxItem } from "../../../src/protocol/outbox.ts";
import type { Bytes } from "../../../src/protocol/platform.ts";
import type { ProfileCard } from "../../../src/protocol/profile.ts";
import { Bot } from "../../protocol/bot.ts";
import {
  channel as defaultChannel,
  epochOf,
  fill,
  Party,
  Sequence,
} from "../../protocol/sequence.ts";
import { IMAGE_LIMITS } from "../../support/image-limits.ts";
import { tempDirSync } from "../../support/temp.ts";
import { inertOrder } from "./inert-order.ts";

export const inc = fill(9, 16);
export const E1 = epochOf(1);
const OWNER = fill(1, 32);
const STRANGER = fill(2, 32);
const member = (body: object, by: Bytes, seq: number) =>
  ({
    entry: { seq, signerPerson: by, signerDevice: by, ...body },
    id: fill(seq, 32),
    changesMembers: true,
    space: false,
  }) as unknown as LoggedMember;
/** A channel's member log as the module read it: the owner alone, or the owner with one more person. */
export const OWNER_ALONE = [member({ kind: "create" }, OWNER, 0)];
export const OWNER_AND_ANOTHER = [
  ...OWNER_ALONE,
  member({ kind: "add", person: STRANGER, role: "member" }, OWNER, 1),
  member({ kind: "accept" }, STRANGER, 2),
];
/** The thread a request of these tests is of, as the core names it: what its `outcome` is written in. */
export const REF = {
  channel: toHex(defaultChannel),
  thread: toHex(fill(70, 32)) + toHex(fill(71, 16)),
};
export const wait = () => new Promise((r) => setTimeout(r, 20));

export function rig() {
  const app = new Party();
  const bot = new Bot(inc).owns(app);
  const seq = new Sequence();
  const queued: { channel: Bytes; draft: Draft }[] = [];
  /** What the outbox holds, as the store keeps it: empty unless a test puts an item there. */
  const saved = { incarnation: inc, outboxes: new Map<string, OutboxItem[]>() };
  /** The decisions stored: what a store gives back to the next `Inbound`. */
  const decisions = new Map<string, Decision>();
  const appending: Appending = {
    append: () => {},
    decide: (changes) => {
      for (const [key, decision] of changes) decisions.set(key, decision);
      changes.clear();
    },
  };
  const store = {
    saved,
    get lists() {
      return { decided: new Map(decisions) };
    },
    change: async (edit: (s: typeof saved, lists: Appending) => void) => edit(saved, appending),
  } as unknown as Store;
  const refusing = { on: false };
  /** A deletion read covers what `channel` (the default one of the sequence unless a test says) holds: one of another channel covers nothing here. */
  const covering = { on: false, channel: defaultChannel };
  /** The file answers: what `queueFile` says, and the drafts it was given. */
  const files = {
    says: "queued" as "queued" | "too-large" | "refused" | "not-queued",
    drafts: [] as Draft[],
  };
  const outbox = {
    covers: (c: Bytes) => covering.on && bytesEqual(c, covering.channel), // no deletion is read unless a test says so
    holds: () => true,
    pump: () => fetching.pumped++,
    listRefusedText: (
      code: number | undefined,
      panel: Parameters<typeof listRefusedText>[2],
      file: string,
    ) => listRefusedText("GitHub", code, panel, file),
    queue: async (channel: Bytes, draft: Draft, also?: (lists: Appending) => void) => {
      if (refusing.on) return false;
      also?.(appending); // the same write as the message
      return !!queued.push({ channel, draft });
    },
    queueFile: async (channel: Bytes, draft: Draft, also?: (lists: Appending) => void) => {
      files.drafts.push(draft);
      if (files.says !== "queued") return files.says;
      also?.(appending);
      queued.push({ channel, draft });
      return "queued";
    },
  } as unknown as Outbox;
  const logs: string[] = [];
  /** The blob fetches `Inbound` asked for, each answered by the test; `pumped` counts the outbox's `pump` calls. */
  const fetching = {
    asked: [] as { blob: Bytes; size: number; answer: (bytes: Bytes | undefined) => void }[],
    pumped: 0,
  };
  /** The uploads folder of the rig: made when a test saves a file, removed when the test process ends. */
  const uploads = join(tempDirSync("pardner-test-uploads-"), "uploads");
  /** What the agent reads as images: the attachment rules' figures, until a test sets another agent's. */
  const images = { limits: IMAGE_LIMITS as ImageLimits | undefined };
  /** The members of every channel the module read, which `Owner` is asked: `undefined` is a channel not read yet. */
  const members = { log: OWNER_ALONE as LoggedMember[] | undefined };
  const owner: Owner = {
    person: OWNER,
    reading: { channel: () => (members.log ? ({ members: members.log } as never) : undefined) },
  };
  /** What the bot does with a card request: stores it and says what it holds, `undefined` when it could not. */
  const card = {
    store: (() => ({})) as (request: CardRequest) => ProfileCard | undefined,
  };
  const options = {
    owner,
    card: (request: CardRequest) => card.store(request),
    platform: bot.platform,
    self: bot.id,
    store,
    outbox,
    order: inertOrder(bot.id),
    run: bot.run,
    fetch: (blob: Bytes, size: number) =>
      new Promise<Bytes | undefined>((answer) => fetching.asked.push({ blob, size, answer })),
    uploads,
    // Read at each message, so that a test may set another agent's.
    get images() {
      return images.limits;
    },
    devices: () => bot.place.log,
    log: (l: string) => logs.push(l),
  };
  let inbound = new Inbound(options);
  const messages: InboundMessage[] = [];
  const answers: [string, OwnerAnswer][] = [];
  let hold: Promise<void> = Promise.resolve();
  const throwing = { on: false };
  const opening = {
    asked: [] as string[],
    run: (async () => ({ refusal: "no" })) as (path: string) => Promise<unknown>,
  };
  /** The panel requests the core was asked for, and what it answers. */
  const panels = {
    asked: [] as [string, unknown, unknown?, unknown?][],
    run: (async () => ({ refusal: "no" })) as (...given: unknown[]) => Promise<unknown>,
    /** What each request the core holds or acts on (`panel: "agent"`, `issue`, `update`) is dropped by. */
    dropped: [] as AbortSignal[],
  };
  const stopping = { asked: [] as unknown[], run: async () => true };
  const setting = {
    asked: [] as [unknown, unknown][],
    /** What each set is dropped by. */
    dropped: [] as AbortSignal[],
    run: (async () => ({ markdown: "" })) as (...given: unknown[]) => Promise<unknown>,
  };
  const target = {
    panelFiles: (about: unknown) => {
      panels.asked.push(["files", about]);
      return panels.run(about);
    },
    panelOpen: (about: unknown, path: string) => {
      panels.asked.push(["open", about, path]);
      return panels.run(about, path);
    },
    panelGithub: (about: unknown) => {
      panels.asked.push(["github", about]);
      return panels.run(about);
    },
    panelIssueTemplates: (about: unknown) => {
      panels.asked.push(["issue-templates", about]);
      return panels.run(about);
    },
    panelIssue: (about: unknown, issue: unknown, signal: AbortSignal) => {
      panels.asked.push(["issue", about, issue]);
      panels.dropped.push(signal);
      return panels.run(about, issue);
    },
    panelCommit: (about: unknown, sha: string) => {
      panels.asked.push(["commit", about, sha]);
      return panels.run(about, sha);
    },
    panelUpdates: () => {
      panels.asked.push(["updates", undefined]);
      return panels.run();
    },
    panelAgent: (about: unknown, request: unknown, signal: AbortSignal) => {
      panels.asked.push(["agent", about, request]);
      panels.dropped.push(signal);
      return panels.run(about, request);
    },
    panelWord: (about: unknown, line: string) => {
      panels.asked.push(["word", about, line]);
      return panels.run(about, line);
    },
    panelUsage: () => {
      panels.asked.push(["usage", undefined]);
      return panels.run();
    },
    stop: (ref: unknown) => {
      stopping.asked.push(ref);
      return stopping.run();
    },
    set: (place: unknown, values: unknown, signal: AbortSignal) => {
      setting.asked.push([place, values]);
      setting.dropped.push(signal);
      return setting.run(place, values);
    },
    panelUpdate: (expect: unknown, restart: unknown, signal: AbortSignal) => {
      panels.asked.push(["update", undefined, expect, restart]);
      panels.dropped.push(signal);
      return panels.run(expect);
    },
    panelGithubItem: (about: unknown, item: string, number: number) => {
      panels.asked.push(["github-item", about, [item, number]]);
      return panels.run(about, item, number);
    },
    message: (m: InboundMessage) => {
      messages.push(m);
      return hold;
    },
    openFile: (_ref: unknown, path: string) => {
      opening.asked.push(path);
      return opening.run(path);
    },
    answer: async (_ref: unknown, id: string, a: OwnerAnswer) => {
      answers.push([id, a]);
      if (throwing.on) throw new TypeError("the core threw");
      return true;
    },
  } as unknown as ChatInbound;
  inbound.start(target);
  let fed = 0;
  let rested = false;
  /** A restart of the bot: a new `Inbound` on the same store, which the Reading feeds from the start of the sequence. */
  const restart = () => {
    inbound = new Inbound(options);
    inbound.start(target);
    fed = 0;
    rested = false;
  };
  /** Feeds what the sequence gained, in order, each at the bot's place, and rests at its end as the reading does unless `rests` is false. */
  const feed = async (place = bot.place, rests = true) => {
    for (; fed < seq.items.length; fed++) {
      inbound.take({ do: "message", message: seq.items[fed] as Message, place, position: fed });
    }
    if (rests) {
      inbound.take({ do: "rest", first: !rested });
      rested = true;
    }
    await wait();
  };
  /** The bot's queued items, written and read back: its starts are of its run. */
  const echo = async () => {
    for (const { channel, draft } of queued.splice(0)) {
      bot.say({ ...draft, files: undefined });
      bot.flush(seq, E1, inc, channel); // in the channel of its prompt
      bot.outbox = [];
    }
    await feed();
  };
  /** The app's prompt; a `thread` (the root's id) in `content` goes to the header, as the app writes it, and not into the body. */
  const prompt = (content: object, to = bot.id, files?: Draft["files"], channel?: Bytes) => {
    const { thread, ...body } = content as { thread?: string };
    const root = thread === undefined ? undefined : referenceOf(thread);
    const json = JSON.stringify(body);
    const item = app.say({ ...head("prompt"), to, thread: root, content: json, files });
    app.flush(seq, E1, inc, channel);
    return item;
  };
  /** The app's control (messages design 9): its `do` or `panel` and their fields; `thread` goes to the header, as a prompt's does. */
  const control = (content: object, to = bot.id, files?: Draft["files"], channel?: Bytes) => {
    const { thread, ...body } = content as { thread?: string };
    const root = thread === undefined ? undefined : referenceOf(thread);
    const json = JSON.stringify(body);
    const item = app.say({ ...head("control"), to, thread: root, content: json, files });
    app.flush(seq, E1, inc, channel);
    return item;
  };
  /** What the reading emits on a redial under the same incarnation: no rewind, it reads on. */
  const reconnect = () =>
    inbound.take({ do: "incarnation", incarnation: inc, first: false, changed: false });
  return {
    card,
    covering,
    members,
    uploads,
    images,
    throwing,
    files,
    fetching,
    opening,
    stopping,
    setting,
    panels,
    target,
    reconnect,
    restart,
    app,
    bot,
    seq,
    queued,
    refusing,
    outbox,
    store,
    decisions,
    get inbound() {
      return inbound;
    },
    messages,
    answers,
    logs,
    feed,
    echo,
    prompt,
    control,
    hold: (p: Promise<void>) => (hold = p),
  };
}
