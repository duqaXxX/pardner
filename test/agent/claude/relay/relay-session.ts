/**
 * The session harness over the relay (plan 3.1): a real relay process, alice's scripted device and
 * the bot's `RelayProvider` as the chat of `harnessFor`, with the core's own `buildFlows` as what
 * the provider hands alice's prompts and answers to. alice's device reads back what the relay holds.
 */
import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import type { TestContext } from "node:test";
import type { QuestionRequest } from "../../../../src/agent/seam.ts";
import { RelayProvider } from "../../../../src/chat/relay/provider.ts";
import { buildFlows } from "../../../../src/core/flows/flows.ts";
import { head, rowOf } from "../../../../src/protocol/items.ts";
import { botOn, caughtUp, hex, incarnation, rig } from "../../../chat/relay/relay-rig.ts";
import { platform } from "../../../relay/support.ts";
import { fill } from "../../../relay/world.ts";
import { type JsonObject, sdkJson } from "../../../support/fixtures.ts";
import { HOSTS } from "../../../support/github-host.ts";
import { NAMES } from "../../../support/names.ts";
import { type ChatSetup, type Harness, type Item, sdkMessages } from "../../../support/sessions.ts";
import { SettledClock } from "../../../support/settle.ts";

/** The thread of alice's first prompt: her device's id and the name she gave it, as the core names it. */
const NAME = fill(200, 16);
/** The name of alice's first prompt, in hex: the `re` of its answer. */
export const FIRST = hex(NAME);
const threadOfFirst = (r: Awaited<ReturnType<typeof rig>>) => hex(r.alice.first.id) + FIRST;

/** What alice's device reads from the relay, decoded. */
export interface Read {
  /** The bot's texts that are in no turn's answer: its own lines, and what answers no prompt. */
  texts: { name: string; body: JsonObject }[];
  /** The pieces of a turn's texts, in the relay's order, each with the name of the item that closed its turn. */
  parts: { re: string; body: JsonObject }[];
  /**
   * The items that closed a turn a prompt opened: the name each has, the prompt it answers, and its `markdown`, the
   * turn's texts joined.
   */
  answers: { name: string; re: string; body: JsonObject }[];
  /** The prompts whose turn ended before its answer (a restart, the bot's close): the name each names. */
  cuts: string[];
  /** The lines of the turns (a call, a task), as each was first written. */
  lines: JsonObject[];
  /** The requests to alice, by name. */
  requests: { name: string; body: JsonObject }[];
  /** The outcomes of requests: the request each names. */
  edits: { re: string; body: JsonObject }[];
}

/**
 * The session chat of the relay: made before the harness, since `harnessFor` takes a `ChatSetup`.
 * `connect` starts the bot's connection, `attach` wires the core's flows once the harness exists.
 */
export async function relayWorld(t: TestContext, over: Parameters<typeof botOn>[1] = {}) {
  const r = await rig();
  const b = botOn(r, over);
  const provider = new RelayProvider(
    r.botId,
    b.outbox,
    b.inbound,
    platform,
    b.order,
    // With `botState`, what the core says has changed reaches the bot's state writers.
    b.botState
      ? ({ start() {}, stop: async () => {}, close() {}, state: b.botState } as never)
      : undefined,
    undefined,
    b.clock,
  );
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    await provider.stop();
    await b.stop();
    await r.stop();
    rmSync(r.dir, { recursive: true, force: true });
  };
  const channel = hex(r.channel);
  const thread = threadOfFirst(r);
  const setup: ChatSetup = {
    make: () => ({
      chat: provider,
      room: null,
      channel,
      thread,
      texts: () => [],
      clock: new SettledClock(),
      heard: () => {},
    }),
    reset: () => {},
  };
  const stopping = new AbortController();
  // A test that throws before `attach` registers the ordered stop still stops the relay process.
  let attached = false;
  t.after(() => (attached ? undefined : stop()));
  let counter = 0;
  const world = {
    r,
    b,
    provider,
    setup,
    channel,
    thread,
    /** The bot connects and reads to the relay's end. */
    async connect() {
      b.connection.start();
      await b.rested();
    },
    /**
     * Opens the way to the core: the flows of the harness's own sessions, state and approvals.
     * Registered after the harness's own cleanup, so the sessions close before the relay stops.
     */
    async attach(h: Harness) {
      const flows = buildFlows({
        chat: provider,
        agent: h.backend,
        hosts: HOSTS,
        sessions: h.manager,
        state: h.state,
        approvals: h.approvals,
        holds: h.holds,
        names: { ...NAMES, chat: "the relay chat" },
        allowedRoot: h.tmpPath,
        shellCommands: false,
        stopped: stopping.signal,
        now: () => Date.now() / 1000,
      });
      await provider.start(flows.inbound);
      t.after(async () => {
        stopping.abort();
        await stop();
      });
      attached = true;
    },
    /**
     * alice writes a prompt: the first one at the top of the channel under the name `FIRST`; a later
     * one, by default, in the first one's thread; or in the thread `where`, or at the top of the
     * channel (`null`). The name it is sent under.
     */
    async prompt(text: string, where?: string | null) {
      counter += 1;
      const first = counter === 1 && where === undefined;
      const name = first ? NAME : fill(200 + counter, 16);
      const inThread = where === undefined ? (first ? null : thread) : where;
      await r.send(
        { to: r.botId, incarnation: incarnation(b), name },
        inThread === null ? { text } : { text, thread: inThread },
      );
      return hex(name);
    },
    /** alice's first prompt: a thread asks nothing before it starts, so the bot goes on with it. */
    async begin(text: string) {
      await world.prompt(text);
    },
    /** alice answers the request `name` of the bot's. */
    async answer(name: string, answer: object) {
      return r.send(
        {
          ...head("decision"),
          to: r.botId,
          re: { device: r.botId, name: Buffer.from(name, "hex") },
        },
        { answer },
      );
    },
    /** Waits until the bot has read all the relay holds, so that what a decision does is done. */
    async caughtUp() {
      await caughtUp(r, b);
    },
    /** Waits (in real time, polling the relay) until what alice reads satisfies `done`. */
    async until(done: (read: Read) => boolean) {
      await b.until(async () => done(await world.read()));
    },
    /** What alice's device reads back now. */
    async read(): Promise<Read> {
      const held = await r.held();
      const bots = held.messages.filter((m) => hex(m.sender) === hex(r.botId));
      const of = (...rows: string[]) => bots.filter((m) => rows.includes(rowOf(m) as string));
      const name = (m: { name: Uint8Array }) => hex(m.name);
      const re = (m: { re?: { name: Uint8Array } }) => hex(m.re?.name ?? new Uint8Array());
      const body = (m: (typeof bots)[number]) => r.body(m) as JsonObject;
      // A turn's start names its prompt, and what the turn writes names the start.
      const prompts = new Map(of("started").map((m) => [name(m), m.re ? re(m) : undefined]));
      const closing = of("closing", "ended", "control-answer").filter((m) => prompts.get(re(m)));
      const closedBy = new Map(closing.map((m) => [re(m), name(m)]));
      return {
        texts: of("text").map((m) => ({ name: name(m), body: body(m) })),
        parts: of("piece").map((m) => ({ re: closedBy.get(re(m)) ?? re(m), body: body(m) })),
        answers: closing.map((m) => {
          const content = body(m);
          const texts = content.texts as string[] | undefined;
          return {
            name: name(m),
            re: prompts.get(re(m)) as string,
            body: { ...content, markdown: texts?.join("") ?? content.markdown ?? "" },
          };
        }),
        cuts: closing
          .filter((m) => body(m).ended !== undefined)
          .map((m) => prompts.get(re(m)) as string),
        lines: of("line").map(body),
        requests: of("request").map((m) => ({ name: name(m), body: body(m) })),
        edits: of("outcome").map((m) => ({ re: re(m), body: body(m) })),
      };
    },
    /** The log lines of the bot's own writer, which the connection and the outbox write to. */
    lines: b.lines,
    cleanUp: stop,
  };
  return world;
}

export type RelayWorld = Awaited<ReturnType<typeof relayWorld>>;

/** The properties of what alice reads that hold for any run: no part names an answer that does not exist. */
export function assertConsistent(read: Read, thread: string): void {
  const answered = new Map(read.answers.map((a) => [a.name, a]));
  // Everything the bot writes for a prompt names the thread of that prompt.
  for (const written of [...read.parts, ...read.answers])
    assert.equal(written.body.thread, thread, "a part or an answer names another thread");
  for (const part of read.parts) {
    const answer = answered.get(part.re);
    assert.ok(answer, "a part names an answer that does not exist");
    assert.equal(typeof part.body.markdown, "string");
  }
  // The text of an answer is its parts', in the order they were read.
  for (const answer of read.answers) {
    const mine = read.parts.filter((p) => p.re === answer.name);
    if (mine.length === 0) continue;
    assert.equal(
      mine.map((p) => String(p.body.markdown)).join(""),
      String(answer.body.markdown),
      "the parts of an answer add up to its text",
    );
  }
  // A request is withdrawn or rewritten at most once.
  const edited = read.edits.map((e) => e.re);
  assert.equal(new Set(edited).size, edited.length, "a request was edited twice");
  for (const edit of read.edits)
    assert.ok(
      read.requests.some((q) => q.name === edit.re),
      "an edit names a request that does not exist",
    );
}

/** The recorded question the agent asked permission for (`ask-can-use-tool.json`). */
export function recordedQuestion(): {
  toolName: string;
  input: JsonObject;
  questions: JsonObject[];
} {
  const recorded = sdkJson("ask-can-use-tool") as JsonObject;
  const input = recorded.input as JsonObject;
  return {
    toolName: String(recorded.tool_name),
    input,
    questions: input.questions as JsonObject[],
  };
}

/** The recorded `tools` turn with the agent's closing text replaced by `text`, in every record that carries it. */
export function turnSaying(text: string): Item[] {
  let streamed = false;
  return sdkMessages("tools").map((item): Item => {
    if (!("record" in item)) return item;
    const record = structuredClone(item.record) as {
      type?: string;
      result?: string;
      event?: { delta?: { type?: string; text?: string } };
      message?: { content: { type: string; text?: string }[] };
    };
    const delta = record.event?.delta;
    if (record.type === "stream_event" && delta?.type === "text_delta") {
      delta.text = streamed ? "" : text;
      streamed = true;
    }
    if (record.type === "assistant") {
      for (const block of record.message?.content ?? [])
        if (block.type === "text") block.text = text;
    }
    if (record.type === "result") record.result = text;
    return { record: record as JsonObject };
  });
}

/** The first option of each question of `request`, keyed as the seam keys an answer (`Question.text`), plus `extra` words. */
export type Shown = Omit<QuestionRequest, "callId">;

/** The question request as alice reads it: the seam's, less the agent's call id, which stays on the bot. */
export const shownAs = (body: JsonObject): Shown => body.request as unknown as Shown;

export function firstOptions(request: Shown, extra: string[] = []) {
  return Object.fromEntries(
    request.questions.map((q) => [q.text, [String(q.options[0]?.label), ...extra]] as const),
  );
}

/**
 * Every write to standard output and error, and every `console` call, goes to `lines` as well as
 * where it went (the runner keeps its output). Undone when the test ends.
 */
export function teeOutput(t: TestContext, lines: string[]): void {
  const restore: (() => void)[] = [];
  for (const stream of [process.stderr, process.stdout]) {
    const real = stream.write;
    stream.write = ((chunk: unknown, ...rest: unknown[]) => {
      lines.push(typeof chunk === "string" ? chunk : Buffer.from(chunk as Uint8Array).toString());
      return (real as (...args: unknown[]) => boolean).call(stream, chunk, ...rest);
    }) as typeof stream.write;
    restore.push(() => {
      stream.write = real;
    });
  }
  for (const name of ["log", "info", "warn", "error", "debug"] as const) {
    const real = console[name];
    console[name] = (...args: unknown[]) => {
      lines.push(args.map(String).join(" "));
      return real.apply(console, args);
    };
    restore.push(() => {
      console[name] = real;
    });
  }
  t.after(() => {
    for (const undo of restore) undo();
  });
}
