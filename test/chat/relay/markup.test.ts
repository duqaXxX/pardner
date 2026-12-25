/** How the relay chat writes a code span, and what the app's reader draws of it. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { Inbound } from "../../../src/chat/relay/inbound.ts";
import { codeSpan, markupSafe } from "../../../src/chat/relay/markup.ts";
import type { Outbox } from "../../../src/chat/relay/outbox.ts";
import { RelayProvider } from "../../../src/chat/relay/provider.ts";
import type { Store } from "../../../src/chat/relay/store.ts";
import type { ChatProvider, Markup } from "../../../src/chat/seam.ts";
import { Run } from "../../../src/protocol/outbox.ts";
import { drawn } from "../../desktop/markdown/drawn.ts";
import { platform } from "../../relay/support.ts";
import { linear } from "../../support/linear-time.ts";
import { inertOrder } from "./inert-order.ts";

const self = new Uint8Array(32).fill(7);

/** The relay provider over an outbox that is never used. */
function provider(): ChatProvider {
  const outbox = {} as unknown as Outbox;
  const store = {
    saved: { incarnation: undefined },
    lists: { decided: new Map() },
  } as unknown as Store;
  const inbound = new Inbound({
    platform,
    self,
    store,
    outbox,
    order: inertOrder(self),
    run: new Run(platform),
    fetch: async () => undefined,
    uploads: "uploads",
    images: undefined,
    card: () => undefined,
    log: () => {},
  });
  return new RelayProvider(self, outbox, inbound, platform, inertOrder(self));
}

test("a code span holds any text on one line, and the app's reader gives the text back", () => {
  assert.equal(codeSpan("/w/src/app"), "`/w/src/app`");
  assert.equal(codeSpan("a`b"), "``a`b``");
  assert.equal(codeSpan("`a"), "`` `a ``");
  assert.equal(codeSpan("a``"), "``` a`` ```");
  assert.equal(codeSpan("a\nb\r\tc"), "`a\\nb\\r\\tc`");
  assert.equal(codeSpan("a\u0085b\u2028c\u007f"), "`a\\u{85}b\\u{2028}c\\u{7f}`");
  // A non-ASCII name and an emoji go as they are.
  assert.equal(codeSpan("café 📁"), "`café 📁`");
  for (const name of ["a`b", "`a", "a``", "``", "a```b``c", "x\ny", "plain"]) {
    const { pieces } = drawn(codeSpan(name));
    const run = pieces[0]?.kind === "paragraph" ? pieces[0].runs : [];
    assert.equal(run.length, 1, name);
    assert.ok(run[0]?.code, name);
    assert.equal(run[0]?.text, name.replaceAll("\n", "\\n"), name);
  }
});

test("a code span holds a text with a blank at both ends as the app's reader gives it back", () => {
  for (const name of [" /w/x ", "  a  ", " `a` "]) {
    const { pieces } = drawn(codeSpan(name));
    const run = pieces[0]?.kind === "paragraph" ? pieces[0].runs : [];
    assert.equal(run[0]?.text, name, JSON.stringify(name));
  }
});

test("a code span keeps the blanks at the ends of a text whose middle is a no-break space", () => {
  // CommonMark strips one U+0020 at each end unless the text is all U+0020.
  assert.equal(codeSpan(" \u00a0 "), "`  \u00a0  `");
});

test("an empty text is one blank span, which pairs with nothing after it", () => {
  assert.equal(codeSpan(""), "` `");
  // A bare run of two backticks would pair with the next backtick of the paragraph.
  const { pieces } = drawn(`${codeSpan("")} then ${codeSpan("x")}`);
  const runs = pieces[0]?.kind === "paragraph" ? pieces[0].runs : [];
  assert.deepEqual(
    runs.map((run) => [run.text, Boolean(run.code)]),
    [
      [" ", true],
      [" then ", false],
      ["x", true],
    ],
  );
});

test("a text of blanks only is a span the reader gives back whole", () => {
  for (const name of [" ", "   "]) {
    const { pieces } = drawn(codeSpan(name));
    const run = pieces[0]?.kind === "paragraph" ? pieces[0].runs : [];
    assert.equal(run[0]?.text, name, JSON.stringify(name));
    assert.ok(run[0]?.code, JSON.stringify(name));
  }
});

for (const markup of ["notice", "reference"] as const satisfies readonly Markup[]) {
  test(`the relay chat's ${markup} code is the code span of the text`, () => {
    const relay = provider();
    for (const text of ["/w/src/app", "a`b", "", " x ", "a\nb"]) {
      assert.equal(relay.code(text, markup), codeSpan(text), JSON.stringify(text));
    }
  });
}

test("a text with 200,000 runs of backticks is written whole and not thrown on", () => {
  // A spread of the runs into `Math.max` overflows the stack at about 120,000 of them.
  const text = "`a".repeat(200_000);
  const span = codeSpan(text);
  assert.ok(span.startsWith("``") && span.endsWith("``"), "the fence is longer than any run");
});

test("the prose escape of a line break followed by a long run of tabs grows linearly", () => {
  // A line of tabs with nothing visible after it must not make the indentation rule backtrack.
  linear(
    (size) => `a\n${"\t".repeat(size)}`,
    (text) => markupSafe(text, "notice"),
    8_000,
  );
});
