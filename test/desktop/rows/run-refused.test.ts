/** A refused deletion of a scheduled run's turn, as the thread draws it (messages design 10). The row is rendered through Vite. */
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { createElement, type FunctionComponent } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { runnerImport } from "vite";
import { isRunLine } from "../../../app/pages/shared/reading/thread.ts";
import { buildRows, notDeletedRows } from "../../../app/pages/shared/rows/thread-rows.ts";
import { BOT, keyOf, Session } from "./session.ts";

const ROOT = join(import.meta.dirname, "..", "..", "..");

test("a refused deletion of a scheduled run's reply says so in the thread", async () => {
  const { module } = await runnerImport<{ ReplyRow: FunctionComponent<Record<string, unknown>> }>(
    join(ROOT, "app", "pages", "thread", "rows.tsx"),
    {
      configFile: false,
      logLevel: "silent",
      root: ROOT,
      // The style sheets draw nothing here.
      plugins: [
        {
          name: "no-css",
          enforce: "pre",
          resolveId: (id) => (id.endsWith(".css") ? "\0no-css" : undefined),
          load: (id) => (id === "\0no-css" ? "export default {}" : undefined),
        },
      ],
    },
  );
  const session = new Session();
  const start = session.put("started", BOT, {}, { inThread: true });
  const own = { re: start, inThread: true };
  session.put(
    "line",
    BOT,
    { at: 0, title: "Running scheduled task", status: "complete", scheduledAt: 1_700_000_000_000 },
    own,
  );
  const rows = buildRows(
    session.thread,
    () => false,
    () => false,
    true,
  );
  const noted = notDeletedRows(
    session.thread,
    rows,
    new Map([[keyOf(start), "Not deleted. The relay is full."]]),
  );
  const drawn = rows.filter((row) => noted.has(row.id));
  assert.equal(drawn.length, 1);
  const [row] = drawn;
  assert.ok(row && row.content.is === "message" && isRunLine(session.thread, row.content.message));
  const html = renderToStaticMarkup(
    createElement(module.ReplyRow, {
      channel: "c",
      thread: session.thread.key,
      row,
      opening: false,
      sender: { id: "b", name: "atlas", bot: true },
      calls: [],
      as: "run",
      request: undefined,
      queued: false,
      refused: noted.get(row.id),
      offline: undefined,
      removed: undefined,
      folder: undefined,
      open: false,
      found: undefined,
      ids: "i",
      today: "t",
      files: {},
      opens: undefined,
      onToggle() {},
      onToggleStep() {},
      onOpenReply: undefined,
      onOpenAgent: undefined,
      card: undefined,
    }),
  );
  assert.match(html, /Not deleted\. The relay is full\./);
});
