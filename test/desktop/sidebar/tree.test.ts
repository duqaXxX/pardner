/** The tree the sidebar draws, its open sections, rows, counts and lines. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangementLine, unreadChannelsLine } from "../../../app/pages/shared/sentences.ts";
import {
  channelOrder,
  channelsSpaced,
  countsOf,
  creatingLine,
  emptyHint,
  holdsUnread,
  homeOf,
  refusalLine,
  rowName,
  sectionPath,
  showsEmptyRow,
  subtreeOf,
  toggleOpen,
  treeOf,
  visibleSections,
  waitingSum,
} from "../../../app/pages/sidebar/model/tree.ts";
import { channel, held, layout, section } from "./given.ts";

test("the tree keeps held channels in the content's order and the rest by id", () => {
  const sections = layout([0xa1, "Work", [6, 7, 3]], [0xa2, "Empty", []], [0xa3, "Gone", [8]]);
  assert.deepEqual(treeOf(held(5, 3, 4, 6), sections), {
    sections: [
      // 7 is not held: dropped; content order kept
      { id: section(0xa1), name: "Work", channels: [channel(6), channel(3)], depth: 0 },
      { id: section(0xa2), name: "Empty", channels: [], depth: 0 },
      { id: section(0xa3), name: "Gone", channels: [], depth: 0 },
    ],
    rest: [channel(4), channel(5)],
  });
});

test("with no arrangement every channel is under Channels", () => {
  assert.deepEqual(treeOf(held(5, 3), undefined), {
    sections: [],
    rest: [channel(3), channel(5)],
  });
  assert.deepEqual(treeOf([], undefined), { sections: [], rest: [] });
});

/** W (0xA1) holds C (0xA2) and D (0xA3), C holds E (0xA4); then H (0xA5). In the content's order E comes first, then H, W, D, C. */
const nest = () =>
  treeOf(
    held(1, 2, 3),
    layout(
      [0xa4, "E", [3], 0xa2],
      [0xa5, "H", []],
      [0xa1, "W", [1]],
      [0xa3, "D", [], 0xa1],
      [0xa2, "C", [2], 0xa1],
    ),
  );
const ids = (groups: readonly { id: string }[]) => groups.map((g) => g.id);
const sectionsOf = (...bytes: number[]) => bytes.map(section);

test("the tree draws each section then its subsections with their depth", () => {
  const tree = nest();
  assert.deepEqual(
    tree.sections.map((g) => [g.name, g.parent, g.depth]),
    [
      ["H", undefined, 0],
      ["W", undefined, 0],
      ["D", section(0xa1), 1],
      ["C", section(0xa1), 1],
      ["E", section(0xa2), 2],
    ],
    "a child may come before its parent in the content",
  );
  assert.deepEqual(ids(subtreeOf(tree, section(0xa1))), sectionsOf(0xa1, 0xa3, 0xa2, 0xa4));
  assert.deepEqual(ids(subtreeOf(tree, section(0xa2))), sectionsOf(0xa2, 0xa4));
  assert.deepEqual(ids(subtreeOf(tree, section(0xa3))), sectionsOf(0xa3), "a leaf");
  assert.deepEqual(subtreeOf(tree, "gone"), []);
});

test("the hidden Panels channel is in no section, nested ones included", () => {
  // The source leaves the Panels channel (5) out of the held channels; a content of another device may list it in any section.
  const tree = treeOf(
    held(1, 2),
    layout([0xa1, "W", [1, 5]], [0xa2, "C", [5, 2], 0xa1], [0xa3, "Only", [5], 0xa2]),
  );
  assert.deepEqual(
    tree.sections.map((g) => g.channels),
    [[channel(1)], [channel(2)], []],
  );
  assert.deepEqual(tree.rest, []);
});

test("a section nested to the protocol's limit of 64 is walked whole", () => {
  const sections = layout(
    ...Array.from({ length: 64 }, (_, i): [number, string, number[], number?] => [
      i + 1,
      `s${i}`,
      [],
      i === 0 ? undefined : i,
    ]),
  );
  const tree = treeOf([], sections);
  assert.equal(tree.sections.length, 64);
  assert.equal(tree.sections[63]?.depth, 63);
});

test("a section that is not open hides everything under it", () => {
  const tree = nest();
  let open: string[] = [];
  const shown = () => ids(visibleSections(tree, open));
  assert.deepEqual(shown(), sectionsOf(0xa5, 0xa1), "with none open, the top level alone");
  open = toggleOpen(open, section(0xa1));
  assert.deepEqual(shown(), sectionsOf(0xa5, 0xa1, 0xa3, 0xa2), "E is under C, which is closed");
  open = toggleOpen(open, section(0xa2));
  assert.deepEqual(shown(), ids(tree.sections));
  open = toggleOpen(open, section(0xa1));
  assert.deepEqual(shown(), sectionsOf(0xa5, 0xa1), "a closed parent hides an open child");
  open = toggleOpen(open, section(0xa1));
  assert.deepEqual(shown(), ids(tree.sections), "C is still open under W");
});

test("a second toggle closes the section, and the list given is not written", () => {
  const first = toggleOpen(toggleOpen([], section(2)), section(1));
  assert.deepEqual(first, sectionsOf(2, 1));
  assert.deepEqual(toggleOpen(first, section(2)), sectionsOf(1));
  assert.deepEqual(first, sectionsOf(2, 1));
});

test("the order of rows is the sections' channels as drawn, then Channels", () => {
  const tree = treeOf(held(1, 2, 3, 4), layout([0xa1, "W", [3]], [0xa2, "C", [1], 0xa1]));
  assert.deepEqual(channelOrder(tree), [channel(3), channel(1), channel(2), channel(4)]);
});

test("a channel's home is the section that lists it", () => {
  const tree = nest();
  assert.equal(homeOf(tree, channel(2))?.id, section(0xa2));
  assert.equal(homeOf(tree, channel(9)), undefined);
});

test("the path holds the section names from the top level down", () => {
  const tree = treeOf(
    held(3, 4, 5, 6),
    layout(
      [0xa1, "Personal", [3]],
      [0xa2, "Pardner", [4], 0xa1],
      [0xa3, "deep work", [5], 0xa2],
      [0xa4, "Other", []],
    ),
  );
  assert.deepEqual(sectionPath(tree, channel(3)), ["Personal"]);
  assert.deepEqual(sectionPath(tree, channel(4)), ["Personal", "Pardner"]);
  assert.deepEqual(sectionPath(tree, channel(5)), ["Personal", "Pardner", "deep work"]);
  assert.deepEqual(sectionPath(tree, channel(6)), [], "held, listed by no section");
  assert.deepEqual(sectionPath(tree, channel(9)), [], "not held");
  assert.deepEqual(sectionPath(treeOf(held(3), undefined), channel(3)), [], "never told");
});

test("No channels shows in a section that holds nothing, not even a subsection", () => {
  const tree = treeOf(held(1), layout([0xa1, "W", []], [0xa2, "C", [], 0xa1], [0xa3, "D", [1]]));
  assert.deepEqual(
    tree.sections.map((g) => showsEmptyRow(tree, g)),
    [false, true, false],
  );
});

test("a folded section counts the sessions waiting in its channels and its subsections'", () => {
  const counts = countsOf([
    { id: channel(1), waiting: 2 },
    { id: channel(2), waiting: 0 },
    { id: channel(3), waiting: 1 },
  ]);
  const tree = treeOf(
    held(1, 2, 3),
    layout([0xa1, "Both", [2]], [0xa2, "Inside", [1], 0xa1], [0xa3, "Quiet", []], [0xa4, "Q", [3]]),
  );
  assert.equal(waitingSum(tree, section(0xa1), counts), 2, "the subsection's");
  assert.equal(waitingSum(tree, section(0xa2), counts), 2);
  assert.equal(waitingSum(tree, section(0xa3), counts), undefined, "the next one is no subsection");
  assert.equal(waitingSum(tree, section(0xa4), counts), 1);
  assert.equal(waitingSum(tree, "gone", counts), undefined);
});

test("a section holds an unread channel of its own or of a subsection", () => {
  const tree = treeOf(
    held(1, 2),
    layout([0xa1, "Both", []], [0xa2, "Inside", [1], 0xa1], [0xa3, "Quiet", [2]]),
  );
  const unread = new Set([channel(1)]);
  assert.equal(holdsUnread(tree, section(0xa1), unread), true, "the subsection's");
  assert.equal(holdsUnread(tree, section(0xa2), unread), true);
  assert.equal(holdsUnread(tree, section(0xa3), unread), false);
  assert.equal(holdsUnread(tree, "gone", unread), false);
});

test("a channel is named by its name, else by the first 4 bytes of its id", () => {
  const id = `a11ce001ff${"0".repeat(54)}`;
  assert.equal(rowName(new Map([[id, "docs"]]), id), "docs");
  assert.equal(rowName(new Map(), id), "a11ce001");
});

test("the lines say why the commands are off", () => {
  const line = (current: boolean, behind: boolean) =>
    arrangementLine({ current, behind }, "sections", "connected");
  assert.equal(line(false, false), "Reading your sections…");
  assert.equal(line(false, true), "Your sections from your other devices are still being read.");
  assert.equal(line(true, false), undefined);
  // The Settings window's row says the same over its own noun (#682).
  const settings = (behind: boolean) =>
    arrangementLine({ current: false, behind }, "settings", "connected");
  assert.equal(settings(false), "Reading your settings…");
  assert.equal(settings(true), "Your settings from your other devices are still being read.");
});

test("with no connection the lines say so, whatever is left to read", () => {
  for (const light of ["unreached", "ended", "other-key"] as const)
    for (const what of ["sections", "settings"] as const) {
      const line = (current: boolean, behind: boolean) =>
        arrangementLine({ current, behind }, what, light);
      const off = `Not connected. Your ${what} can be changed once connected.`;
      assert.equal(line(false, false), off, light);
      assert.equal(line(false, true), off, light);
      assert.equal(line(true, false), undefined, light);
    }
  // A connection's first read is still `reconnecting`: the light turns once it is served.
  assert.equal(
    arrangementLine({ current: false, behind: false }, "sections", "reconnecting"),
    "Reading your sections…",
  );
});

test("the sidebar shows the channel being created until the reading holds it", () => {
  assert.equal(creatingLine(undefined, []), undefined);
  assert.equal(creatingLine(channel(9), []), "Creating…");
  assert.equal(creatingLine(channel(9), held(8)), "Creating…");
  assert.equal(creatingLine(channel(9), held(9)), undefined);
});

test("a refused creation is told with its code", () => {
  assert.equal(
    refusalLine({ channel: channel(9), code: 7 }),
    "The relay refused the new channel (code 7).",
  );
  assert.equal(
    refusalLine({ channel: channel(9), code: 0 }),
    "The relay refused the new channel (code 0).",
  );
  assert.equal(refusalLine(undefined), undefined);
});

test("the Channels group takes more space only below a section or the New Section field", () => {
  const none = treeOf([], undefined);
  const some = treeOf([], layout([0xa1, "W", []]));
  assert.equal(channelsSpaced(none, false), false);
  assert.equal(channelsSpaced(some, false), true);
  assert.equal(channelsSpaced(none, true), true);
  assert.equal(channelsSpaced(some, true), true);
});

test("the empty window says what to do next, and nothing while either line could be false", () => {
  const hint = (devicesRead: boolean, hasBot: boolean, creating: boolean) =>
    emptyHint({ devicesRead, hasBot, creating });
  assert.equal(hint(false, false, false), undefined);
  assert.equal(hint(true, true, true), undefined, "a channel is being made");
  assert.equal(
    hint(true, true, false),
    "Make one with + beside Channels: it binds a folder on your bot's machine.",
  );
  assert.equal(
    hint(true, false, false),
    "Add your bot first: in Bots, Add a bot gives the text pardner setup asks for on the bot's machine.",
  );
});

test("with no channel, it says there are none only once the relay answered", () => {
  const line = (settled: boolean, stopped: boolean) => unreadChannelsLine({ settled, stopped });
  assert.equal(line(false, true), "Not connected. Your channels have not been read yet.");
  assert.equal(line(false, false), "Reading your channels…");
  assert.equal(line(true, false), undefined, "the relay answered");
  assert.equal(line(true, true), undefined, "answered, then the connection ended");
});
