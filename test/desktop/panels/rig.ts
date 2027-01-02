/**
 * What the exchange's tests run on: the main window's reading and link over the fake host, whose
 * router refuses what the real one refuses, with this Mac, one bot, a channel and the Panels
 * channel. A request the exchange sends is echoed, started and answered as the link would tell it, with
 * the content the app's own writer makes of it. Synthetic content.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import type { TestContext } from "node:test";
import type { ArgOf, DevicesState, HostApi, Json, Results } from "../../../app/host-interface.ts";
import { writeDraft } from "../../../app/link/writers.ts";
import { linkStore } from "../../../app/pages/composer/view/hooks.ts";
import {
  mainExchange,
  type PanelPlace,
  type PanelWords,
} from "../../../app/pages/panels/exchange/exchange.ts";
import { fromHex, refKey } from "../../../app/pages/shared/reading/ids.ts";
import { startReading } from "../../../app/pages/shared/reading/store.ts";
import type { FileView, MessageView } from "../../../src/protocol/index.ts";
import { head } from "../../../src/protocol/items.ts";
import type { RowName } from "../../../src/protocol/table.ts";
import { fakeHost } from "../fake-host.ts";
import { hexOf } from "../reading/fixtures.ts";

export const SHOWN = hexOf(1, 32);
export const PANELS = hexOf(0x50, 32);
export const BOT = hexOf(3, 32);
export const MAC = hexOf(6, 32);
export const PHONE = hexOf(7, 32);
export const PLACE: PanelPlace = { channel: SHOWN, bot: BOT };
export const SERVED = ["files", "github", "commit", "github-item", "issue-templates"];

export const WORDS: PanelWords = {
  unreadable: "The list could not be read.",
  notSent: "The request could not be sent.",
  notRead: (bot) => `${bot} could not read the request.`,
};

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

type Message = ArgOf<"channels:send">["message"];
export type Sent = Extract<Message, { is: "control" }>;

const row = (id: string, kind: "app" | "bot", isThisMac = false): DevicesState["rows"][number] => ({
  id,
  kind,
  shortForm: "aaaa",
  adder: { is: "none" },
  position: 1,
  active: true,
  isThisMac,
  addedWhileRemoving: false,
  isEarlierKeys: false,
});

/** Waits on a condition of work already under way, with a bound. */
export async function until(holds: () => boolean, what: string): Promise<void> {
  const end = Date.now() + 5000;
  while (!holds()) {
    if (Date.now() > end) assert.fail(`never: ${what}`);
    await new Promise((resolve) => setImmediate(resolve));
  }
}

/** A promise a test lets go. */
export function gate(): { wait: Promise<void>; open: () => void } {
  let open = () => {};
  const wait = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { wait, open };
}

export interface Reply {
  /** What the bot says of the request; an answer where none. */
  readonly row?: "started" | "not-run" | "control-answer";
  readonly content?: unknown;
  readonly files?: readonly FileView[];
  readonly sender?: string;
  readonly channel?: string;
}

export function exchangeRig(
  t: TestContext,
  options: { retryMs?: number; deletes?: "at-close" } = {},
) {
  const fake = fakeHost({
    aloneIn: true,
    send: { is: "ended" },
    deleteMessages: { is: "queued", name: hexOf(0xee, 16) },
    fetchFile: { is: "gone" },
    ownAloneNamed: [],
    createChannel: { is: "created", channel: PANELS },
    arrange: { is: "queued", name: hexOf(0xed, 16) },
    settleBotCard: "saved",
  });
  const held: { send?: Promise<void>; alone?: Promise<void>; fetch?: Promise<void> } = {};
  /** The name each queued request was given, in the order of `sent`. */
  const names: string[] = [];
  const sent: Sent[] = [];
  const answers = {
    send: "queued" as "queued" | "refused" | "throws",
    /** What each fetch is answered, in turn; the last stays. */
    fetch: [{ is: "gone" }] as Results["files:fetch"][],
    alone: true,
  };
  const host: HostApi = {
    ...fake.host,
    async send(argument) {
      sent.push(argument.message as Sent);
      const name = hexOf(0x10 + sent.length, 16);
      names.push(name);
      // The router checks the argument's shape and that the window may send it.
      await fake.host.send(argument);
      await held.send;
      if (answers.send === "throws") throw new Error("the link is gone");
      if (answers.send === "refused") return { is: "refused", why: "not-ready" };
      return { is: "queued", name };
    },
    async aloneIn(argument) {
      await fake.host.aloneIn(argument);
      await held.alone;
      return answers.alone;
    },
    async fetchFile(argument) {
      await fake.host.fetchFile(argument);
      await held.fetch;
      const next = answers.fetch.length > 1 ? answers.fetch.shift() : answers.fetch[0];
      return next as Results["files:fetch"];
    },
  };
  const reading = startReading(host, { messages: true, pages: host });
  const link = linkStore(host);
  const exchange = mainExchange({
    host,
    reading,
    link,
    retryMs: options.retryMs ?? 1,
    ...(options.deletes && { deletes: options.deletes }),
  });
  t.after(() => {
    exchange.stop();
    reading.stop();
  });

  const devices = (thisMac = true, over: Partial<DevicesState> = {}) =>
    fake.emit("link:devices", {
      rows: [row(MAC, "app", thisMac), row(PHONE, "app"), row(BOT, "bot")],
      pendingEntry: false,
      removing: [],
      seenTogether: false,
      notes: {},
      avatars: {},
      cards: {},
      ...over,
    });
  const profile = (panels: string[] | undefined, card?: unknown, bot = BOT) =>
    fake.emit("link:reading", {
      is: "profile",
      value: {
        bot: fromHex(bot),
        profile: { name: "Mini", ...(panels && { panels }), ...(card !== undefined && { card }) },
      } as unknown as Json,
    });
  const arrangement = (panels: string | null, current = true) =>
    fake.emit("link:reading", {
      is: "arrangement",
      value: { sections: [], panels, current, behind: false },
    });
  const undelivered = (channel: string, ...refused: string[]) =>
    fake.emit("link:channels", {
      outboxes: {},
      unreadable: [],
      undelivered: {
        [channel]: refused.map((name) => ({
          name,
          ...head("control"),
          content: "{}",
          state: "refused" as const,
          files: [],
        })),
      },
    });

  let position = 0;
  /** Every view delivered, which a test may deliver again after a reset. */
  const delivered: unknown[] = [];
  const deliver = (...views: unknown[]) => {
    delivered.push(...views);
    fake.emit("link:reading", { is: "delivered", views: views as Json[] });
  };

  function view(
    sender: string,
    name: string,
    row: RowName,
    channel: string,
    content: string,
    more: Partial<MessageView> = {},
  ): MessageView {
    position += 1;
    return {
      do: "message",
      position,
      channel: fromHex(channel),
      sender: fromHex(sender),
      name: fromHex(name),
      epoch: fromHex(hexOf(9, 32)),
      time: 1_700_000_000_000 + position * 1000,
      ...head(row),
      blobs: [],
      again: false,
      files: [],
      text: content,
      ...more,
    };
  }

  /** The reference of request `n`, the first being 0. */
  const ref = (n: number) => {
    assert.ok(names[n], `request ${n} was not sent`);
    return { device: MAC, name: names[n] as string };
  };
  const requestOf = (n: number) => {
    const message = sent[n] as Sent;
    const made = writeDraft(platform, message);
    assert.equal(made.is, "draft");
    return {
      channel: message.channel,
      content: made.is === "draft" ? made.draft.content : "",
    };
  };

  /** The relay's echo of request `n`, which the reading takes once its digest is made. */
  async function echo(n: number): Promise<void> {
    const { channel, content } = requestOf(n);
    const { device, name } = ref(n);
    const message = sent[n] as Sent;
    const thread = message.thread && {
      device: fromHex(message.thread.device),
      name: fromHex(message.thread.name),
    };
    deliver(
      view(device, name, "control", channel, content, {
        to: fromHex(message.bot),
        ...(thread && { thread }),
      }),
    );
    const key = refKey(ref(n));
    const where = () => reading.snapshot().reading.channels.get(channel);
    await until(
      () => (where()?.messages ?? []).some((m) => m.key === key),
      `the echo of request ${n}`,
    );
  }

  let replies = 0;
  /** The start of each request, by the request's number and who started it: its answer names it. */
  const starts = new Map<string, { device: string; name: string }>();
  /**
   * A message of the bot to request `n`; its name is the one returned. An answer names the start of the request, which is delivered
   * first where the bot has not started it.
   */
  function reply(n: number, options: Reply = {}): string {
    const { row = "control-answer", sender = BOT } = options;
    const turn = `${n} ${sender}`;
    if (row === "control-answer" && !starts.has(turn)) reply(n, { ...options, row: "started" });
    replies += 1;
    const name = hexOf(0x80 + replies, 16);
    const asked = (row === "control-answer" ? starts.get(turn) : ref(n)) as {
      device: string;
      name: string;
    };
    if (row === "started") starts.set(turn, { device: sender, name });
    const content =
      row === "control-answer"
        ? (options.content ?? { markdown: "", panel: "files" })
        : (options.content ?? {});
    deliver(
      view(sender, name, row, options.channel ?? requestOf(n).channel, JSON.stringify(content), {
        re: { device: fromHex(asked.device), name: fromHex(asked.name) },
        files: row === "control-answer" ? [...(options.files ?? [])] : [],
      }),
    );
    return name;
  }

  const calls = (method: string) =>
    fake.calls.filter((call) => call.method === method).map((call) => call.argument);
  /** The names of every message the exchange asked to delete. */
  const deleted = () =>
    new Set(
      calls("deleteMessages").flatMap((argument) =>
        (argument as ArgOf<"channels:delete-messages">).targets.map((target) => target.name),
      ),
    );

  devices();
  profile(SERVED);
  arrangement(PANELS);

  return {
    exchange,
    reading,
    link,
    host,
    fake,
    held,
    answers,
    sent,
    names,
    ref,
    requestOf,
    echo,
    reply,
    view,
    deliver,
    delivered,
    devices,
    profile,
    arrangement,
    undelivered,
    calls,
    deleted,
    /** Waits until `count` requests were handed to the link and their answers to the send taken. */
    async requests(count: number): Promise<void> {
      await until(() => sent.length === count, `request ${count}`);
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

export type ExchangeRig = ReturnType<typeof exchangeRig>;

/** A file of a bot's answer, its blob `blob` repeated. */
export const answerFile = (blob = 0xb1, name = "files.json"): FileView => ({
  blob: fromHex(hexOf(blob, 32)),
  size: 10,
  type: "application/octet-stream",
  name,
});

export const fileBytes = (text: string): Results["files:fetch"] => ({
  is: "file",
  bytes: new TextEncoder().encode(text),
});
