/**
 * What the link delivers of one request of an agent's view (#617) or of a word for the owner alone, queued as `name` in the Panels
 * channel: the relay's echo of it and the bot's answer. Synthetic content.
 */
import { createHash } from "node:crypto";
import type { ArgOf, Json } from "../../../app/host-interface.ts";
import { writeDraft } from "../../../app/link/writers.ts";
import type { MessageView } from "../../../src/protocol/index.ts";
import { fileView, filled, hexOf, messageView } from "../reading/fixtures.ts";
import { ALICE, BOT } from "../rows/session.ts";
import type { Page } from "../window/page-driver.ts";
import { calls, tell } from "../window/shell.ts";
import { waitFor } from "../window/wait.ts";

/** The Panels channel of these tests. */
export const PANELS = hexOf(0x50, 32);

export type Sent = Extract<ArgOf<"channels:send">["message"], { is: "control" }>;

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

/**
 * The echo of `message`, the bot's start of it and its answer of `markdown`, with the request's own file when `file` (`agent.json`,
 * or `word.md`); they take three positions.
 */
export function agentExchange(
  message: Sent,
  {
    name,
    position,
    markdown,
    file,
    time,
  }: { name: number; position: number; markdown: string; file: boolean; time?: number },
): Json[] {
  const made = writeDraft(platform, message);
  const view = (options: Parameters<typeof messageView>[0]): MessageView => ({
    ...messageView({ ...options, ...(time !== undefined && { time }) }),
    channel: filled(0x50, 32),
  });
  const echo = view({
    row: "control",
    text: made.is === "draft" ? made.draft.content : "",
    sender: ALICE,
    name,
    to: BOT,
    position,
  });
  const panel = message.panel === "word" ? "word" : "agent";
  // The bot's start of the control, which its answer names.
  const start = view({
    row: "started",
    text: {},
    sender: BOT,
    name: name ^ 0x40,
    re: [ALICE, name],
    position: position + 1,
  });
  const said = view({
    row: "control-answer",
    text: { markdown, panel },
    sender: BOT,
    name: name ^ 0xff,
    re: [BOT, name ^ 0x40],
    position: position + 2,
    ...(file && {
      files: [
        panel === "word"
          ? fileView(name, "word.md", "application/octet-stream")
          : fileView(name, "agent.json", "application/json"),
      ],
    }),
  });
  return [echo, start, said] as unknown as Json[];
}

/**
 * Answers request `n`, queued as `name`, once the page has made it: the next request is queued as `name + 1`, and the link delivers
 * the echo of this one and the bot's message of `markdown`, with `value` as its `agent.json` or `text` as its `word.md` when given.
 */
export async function answerExchange(
  page: Page,
  n: number,
  {
    name,
    position,
    markdown = "",
    value,
    text,
  }: { name: number; position: number; markdown?: string; value?: object; text?: string },
): Promise<void> {
  await waitFor(`request ${n + 1}`, async () => (await calls(page, "send")).length > n, 10_000);
  const { message } = (await calls(page, "send"))[n] as ArgOf<"channels:send">;
  const content = text ?? (value && JSON.stringify(value));
  await page.set({
    ...(content !== undefined && {
      fetchFile: { is: "file", bytes: new TextEncoder().encode(content) },
    }),
    send: { is: "queued", name: hexOf(name + 1, 16) },
  });
  await tell(page, {
    is: "delivered",
    views: agentExchange(message as Sent, {
      name,
      position,
      markdown,
      file: content !== undefined,
    }),
  });
}
