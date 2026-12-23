/** How a task's ends are written into a reply: each subagent's card under its own end line. */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { TurnRenderer } from "../../../src/core/reply/renderer.ts";
import { type EndLine, writeEnds } from "../../../src/core/sessions/session.ts";
import * as texts from "../../../src/core/texts.ts";

function recorder(): [TurnRenderer, string[]] {
  const written: string[] = [];
  const renderer = {
    feedLine: async (text: string) => {
      written.push(`line ${text}`);
    },
    feedCard: async (_id: string, title: string, body: string) => {
      written.push(`card ${title}: ${body}`);
    },
  } as unknown as TurnRenderer;
  return [renderer, written];
}

test("two subagents that end together each have their card under their own line", async () => {
  const [renderer, written] = recorder();
  const ends: EndLine[] = [
    {
      text: '✓ Agent "a" finished',
      step: null,
      card: { id: "message-1", agent: "a", agentType: "a", title: "Message from a", body: "A" },
    },
    {
      text: '✓ Agent "b" finished',
      step: null,
      card: { id: "message-2", agent: "b", agentType: "b", title: "Message from b", body: "B" },
    },
    { text: '✓ Background command "c" completed (exit code 0)', step: null, card: null },
  ];
  await writeEnds(renderer, ends, async (text) => {
    written.push(`opening ${text}`);
  });
  assert.deepEqual(written, [
    'opening ✓ Agent "a" finished',
    "card Message from a: A",
    'line ✓ Agent "b" finished',
    "card Message from b: B",
    'line ✓ Background command "c" completed (exit code 0)',
  ]);
});

test("ends with no card are one text, as before", async () => {
  const [renderer, written] = recorder();
  await writeEnds(
    renderer,
    [
      { text: "one", step: null, card: null },
      { text: "two", step: null, card: null },
    ],
    async (text) => {
      written.push(`opening ${text}`);
    },
  );
  assert.deepEqual(written, ["opening one\ntwo"]);
});

const words = (title: string, status: "complete" | "error" = "complete") => ({
  title,
  output: null,
  status,
  kind: "agent" as const,
  fold: texts.AGENTS_FINISHED,
});

test("a renderer that draws steps gets one step per end, each card under its end", async () => {
  const [renderer, written] = recorder();
  Object.assign(renderer, {
    drawsSteps: true,
    feedStep: async (step: { title: string; status: string }) => {
      written.push(`step ${step.status} ${step.title}`);
    },
  });
  const ends: EndLine[] = [
    {
      text: '✓ Agent "a" finished',
      step: words('Agent "a" finished'),
      card: { id: "message-1", agent: "a", agentType: "a", title: "Message from a", body: "A" },
    },
    { text: '✗ Agent "b" failed', step: words('Agent "b" failed', "error"), card: null },
    // An end with no words of its own (its line says it) writes nothing.
    { text: "", step: null, card: null },
  ];
  await writeEnds(renderer, ends, async (text) => {
    written.push(`opening ${text}`);
  });
  assert.deepEqual(written, [
    'step complete Agent "a" finished',
    "card Message from a: A",
    'step error Agent "b" failed',
  ]);
});

test("ends with steps reach a renderer that draws none as the joined text", async () => {
  const [renderer, written] = recorder();
  await writeEnds(
    renderer,
    [
      { text: "one", step: words("one"), card: null },
      { text: "two", step: words("two"), card: null },
    ],
    async (text) => {
      written.push(`opening ${text}`);
    },
  );
  assert.deepEqual(written, ["opening one\ntwo"]);
});
