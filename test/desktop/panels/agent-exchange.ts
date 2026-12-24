/**
 * What the link delivers of one request of an agent's view (#617), queued as `name` in the Panels channel: the relay's echo of it and
 * the bot's answer. Synthetic content.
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

export type Sent = Extract<ArgOf<"channels:send">["message"], { is: "prompt" }>;

const platform = {
  sha256: (data: Uint8Array) => new Uint8Array(createHash("sha256").update(data).digest()),
};

/** The echo of `message` and the answer of `markdown` to it, with `agent.json` as its file when `file`; they take two positions. */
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
    kind: 2,
    text: made.is === "draft" ? made.draft.content : "",
    sender: ALICE,
    name,
    to: BOT,
    position,
  });
  const said = view({
    kind: 5,
    text: { markdown, panel: "agent" },
    sender: BOT,
    name: name ^ 0xff,
    re: [ALICE, name],
    position: position + 1,
    ...(file && { files: [fileView(name, "agent.json", "application/json")] }),
  });
  return [echo, said] as unknown as Json[];
}

/**
 * Answers request `n` of an agent's view, queued as `name`, once the page has made it: the next request is queued as `name + 1`, and
 * the link delivers the echo of this one and the bot's message of `markdown`, with `value` as its `agent.json` when given.
 */
export async function answerExchange(
  page: Page,
  n: number,
  {
    name,
    position,
    markdown = "",
    value,
  }: { name: number; position: number; markdown?: string; value?: object },
): Promise<void> {
  await waitFor(`request ${n + 1}`, async () => (await calls(page, "send")).length > n, 10_000);
  const { message } = (await calls(page, "send"))[n] as ArgOf<"channels:send">;
  await page.set({
    ...(value && {
      fetchFile: { is: "file", bytes: new TextEncoder().encode(JSON.stringify(value)) },
    }),
    send: { is: "queued", name: hexOf(name + 1, 16) },
  });
  await tell(page, {
    is: "delivered",
    views: agentExchange(message as Sent, { name, position, markdown, file: value !== undefined }),
  });
}
