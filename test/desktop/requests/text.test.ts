/**
 * The text helpers of the cards, which the board and the set-up form import too: the shown line, a tool's subject, the fold, the cut and the
 * not sent words. Then the cases of the marking alone.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { notSentWords } from "../../../app/pages/requests/cards/not-sent.ts";
import { cutMarked, foldsCommand } from "../../../app/pages/requests/cards/text.ts";
import {
  characters,
  LIMIT,
  marked,
  shown,
  shownCommand,
  shownInProse,
  shownLine,
} from "../../../src/notification/marks.ts";
import { readOwnerRequest } from "../../../src/notification/owner-request.ts";
import { toolSubject } from "../../../src/notification/request-detail.ts";
import { linear } from "../../support/linear-time.ts";
import { COMMAND, FILE } from "./rig.ts";

const STACK = 30;
const marks = (count: number, mark = "\u{0301}") => mark.repeat(count);

/** `base` and `extending`, one Character, as a card writes it: 30 scalars drawn, the next one marked, the others counted. */
function written(base: string, extending: string): string {
  const scalars = [...extending];
  let out = base + scalars.slice(0, STACK).join("");
  const next = scalars[STACK]?.codePointAt(0);
  if (next !== undefined) out += `[U+${next.toString(16).toUpperCase().padStart(4, "0")}]`;
  if (scalars.length > STACK + 1) out += `[+${scalars.length - STACK - 1} more]`;
  return out;
}

test("testALongCommandFoldsAndAShortOneDoesNot", () => {
  assert.equal(foldsCommand("rm logs/old.log"), false);
  assert.equal(foldsCommand("a".repeat(140)), false);
  assert.equal(foldsCommand("a".repeat(141)), true);
  assert.equal(foldsCommand("one\ntwo"), false);
  assert.equal(foldsCommand("one\ntwo\nthree"), true);
  assert.equal(foldsCommand("one\r\ntwo"), false);
  assert.equal(foldsCommand("one\r\ntwo\r\nthree"), true);
  assert.equal(foldsCommand("one\u{2028}two\u{2029}three"), true);
  assert.equal(foldsCommand("one\n\n\n\ntwo\n"), false, "empty lines are not counted, as Swift's");
  assert.equal(foldsCommand("\u{1F600}".repeat(140)), false, "Characters, not code units");
  assert.equal(foldsCommand(""), false);
});

test("the cut is nothing within the limit and exactly the limit past it", () => {
  assert.equal(cutMarked(""), undefined);
  assert.equal(cutMarked("x".repeat(LIMIT)), undefined);
  assert.equal(cutMarked("x".repeat(LIMIT + 1)), "x".repeat(LIMIT));
  assert.equal(cutMarked("\u{1F600}".repeat(LIMIT)), undefined, "twice the code units");
  assert.equal(cutMarked("\u{1F600}".repeat(LIMIT + 1)), "\u{1F600}".repeat(LIMIT));
});

test("the cut never splits a marker, wherever the limit falls in it", () => {
  for (let lead = LIMIT - 8; lead <= LIMIT; lead++) {
    const cut = cutMarked(`${"x".repeat(lead)}[U+200B]tail`);
    assert.equal(cut, `${"x".repeat(lead)}[U+200B]tail`.slice(0, lead + 8 <= LIMIT ? LIMIT : lead));
  }
});

test("testTheSubjectOfAnEndedCardIsBoundedBeforeItIsMarked", () => {
  const half = LIMIT / 2;
  const huge = shownLine(`b${marks(600_000)}`);
  assert.ok(huge.startsWith(`b${marks(STACK)}[U+0301]`));
  assert.equal([...huge].filter((c) => c === "…").length, 1);
  const heredoc = `cat <<EOF\n${"line of the document\n".repeat(500)}EOF\n && tail-command`;
  assert.equal(shownLine(heredoc), `${heredoc.slice(0, half)}…${heredoc.slice(-half)}`);
  const exactly = "x".repeat(LIMIT);
  assert.equal(shownLine(exactly), exactly, "the limit itself is not cut");
  assert.equal(
    shownLine(`${"a".repeat(half)}m${"z".repeat(half)}`),
    `${"a".repeat(half)}…${"z".repeat(half)}`,
    "one past it is",
  );
  const face = "\u{1F600}";
  assert.equal(shownLine(face.repeat(LIMIT)), face.repeat(LIMIT), "scalars, not code units");
  assert.equal(shownLine(face.repeat(LIMIT + 1)), `${face.repeat(half)}…${face.repeat(half)}`);
  const flag = "\u{1F1EE}\u{1F1F9}";
  const family = "\u{1F468}\u{200D}\u{1F469}";
  const edge = `${"a".repeat(half - 1)}${flag}${"m".repeat(100)}${family}${"z".repeat(half - 1)}`;
  assert.equal(
    shownLine(edge),
    `${"a".repeat(half - 1)}…${"z".repeat(half - 1)}`,
    "a flag and a family cut by the edge are left out whole",
  );
  const flags = flag.repeat(LIMIT);
  assert.equal(shownLine(flags), `${flag.repeat(half / 2)}…${flag.repeat(half / 2)}`);
});

test("testTheSubjectOfAnEndedCardOfAHugeStackIsShort", () => {
  const subject = shownLine(`b${marks(600_000)}`);
  assert.equal(
    subject,
    `b${marks(STACK)}[U+0301][+1968 more]…${marks(STACK + 1)}[U+0301][+1968 more]`,
  );
});

test("testAPermissionsFileIsWrittenFromTheChannelsFolder", () => {
  const subject = (input: object, folder?: string) => {
    const named = "command" in input ? COMMAND : FILE;
    const owner = readOwnerRequest(
      JSON.stringify({ request: { type: "permission", toolName: "T", input, subject: named } }),
    );
    assert.ok(owner?.is === "permission");
    return toolSubject(owner, folder)?.text;
  };
  const file = { file_path: "/srv/example/project/src/a.md" };
  assert.equal(subject(file, "/srv/example/project"), "src/a.md");
  assert.equal(subject(file), "/srv/example/project/src/a.md");
  const command = { command: "ls /srv/example/project/src", file_path: "b" };
  assert.equal(subject(command, "/srv/example/project"), "ls /srv/example/project/src");
  assert.equal(subject({}), undefined);
  assert.equal(subject({ command: 1, file_path: ["a"] }), undefined);
});

test("the not sent words, by what the call answered", () => {
  const save = "Pardner could not save the message. Try again.";
  assert.equal(notSentWords({ is: "not-saved" }), save);
  assert.equal(notSentWords({ is: "ended" }), "Pardner is not connected. Try again in a moment.");
  const refused = (why: string) => notSentWords({ is: "refused", why });
  assert.equal(refused("fault"), "Pardner stopped sending in this channel.");
  assert.equal(refused("not-member"), "This Mac is not a member of this channel.");
  assert.equal(
    notSentWords({ is: "refused", why: "not-member" }, "iPhone"),
    "This iPhone is not a member of this channel.",
  );
  assert.equal(refused("not-ready"), save);
  assert.equal(refused("bad-input"), "This message cannot be sent.");
  assert.equal(refused("too-long"), "The message could not be sent (too-long).");
  assert.equal(refused("a\u{202E}b"), "The message could not be sent (a[U+202E]b).");
});

// The scans of agent text are linear in its length.
for (const [what, unit] of [
  ["hidden code points", "\u{200B}"],
  ["marks on one Character", "\u{0301}"],
  ["flags", "\u{1F1EE}"],
  ["brackets", "[U+"],
  ["lines", "a\n"],
] as const) {
  test(`a text of ${what} is cut, folded and shown on a line in linear time`, () => {
    const build = (size: number) => unit.repeat(Math.ceil(size / unit.length));
    linear(build, shownLine, 400_000);
    linear(
      (size) => shown(build(size)),
      (text) => [cutMarked(text), foldsCommand(text)],
      400_000,
    );
  });
}

test("testProseMarksOnlyDirectionControls", () => {
  const heart = "\u{2764}\u{FE0F}";
  const family = "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}";
  const persian = "\u{0645}\u{06CC}\u{062E}\u{0648}\u{0627}\u{200C}\u{0647}\u{0645}";
  const hebrew = "\u{05E9}\u{05DC}\u{05D5}\u{05DD}\u{200F} \u{05E2}\u{05D5}\u{05DC}\u{05DD}";
  for (const words of [
    `${heart} Keep it`,
    family,
    persian,
    hebrew,
    "soft\u{AD}hyphen",
    "a\u{200E}b",
  ])
    assert.equal(shownInProse(words), words);
  for (const control of "\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}") {
    const number = (control.codePointAt(0) ?? 0).toString(16).toUpperCase();
    assert.equal(shownInProse(`a${control}b`), `a[U+${number}]b`);
  }
  assert.equal(shown("a\u{200E}b"), "a[U+200E]b");
  assert.equal(shown(`echo ${heart}`), "echo \u{2764}[U+FE0F]");
});

test("testACardWritesTheMarksOfACharacterAfterThe30th", () => {
  const plain = [`b${marks(STACK)}`, "cafe\u{301}", "ch\u{1EC7}", "e\u{0323}\u{0302}", ""];
  for (const text of [...plain, "x\u{0301}\u{0323}\u{0345}\u{0653}\u{05B0}\u{064B}"])
    assert.equal(shown(text), text);
  assert.equal(shown(`b${marks(STACK + 1)}`), `b${marks(STACK)}[U+0301]`);
  assert.equal(shown(`b${marks(STACK + 3)}`), `b${marks(STACK)}[U+0301][+2 more]`);
  assert.equal(shown(`b${marks(STACK)}\u{0323}`), `b${marks(STACK)}[U+0323]`);
  const twice = `b${marks(STACK)}c${marks(STACK)}`;
  assert.equal(shown(twice), twice);
  assert.equal(
    shown(`b${marks(STACK - 1)}\u{034F}${marks(STACK)}`),
    `b${marks(STACK - 1)}[U+034F][U+0301][+29 more]`,
  );
  assert.equal(
    shown(`\u{0915}${marks(40, "\u{093E}")}`),
    written("\u{0915}", marks(40, "\u{093E}")),
  );
  assert.equal(
    shown(`\u{00E9}${marks(STACK + 1, "\u{0323}")}`),
    `\u{00E9}${marks(STACK, "\u{0323}")}[U+0323]`,
  );
  assert.equal(shown(`a\u{200B}b${marks(STACK + 1)}`), `a[U+200B]b${marks(STACK)}[U+0301]`);
});

test("testEveryScalarOfOneCharacterCountsWhateverItsClass", () => {
  for (const closing of ["\u{20DD}", "\u{0489}", "\u{0941}", "\u{0E31}", "\u{0E34}", "\u{0E4C}"]) {
    const extending = `${marks(STACK)}${closing}`.repeat(100);
    assert.equal(shown(`b${extending}`), written("b", extending));
  }
  const halfwidth = `b${`${marks(STACK)}\u{FF9E}`.repeat(100)}`;
  assert.equal(
    shown(halfwidth),
    `b${marks(STACK)}[U+FF9E]${"[U+0301][+29 more][U+FF9E]".repeat(99)}`,
  );
  assert.equal(
    shown(`\u{0E01}${marks(500, "\u{0E31}")}`),
    written("\u{0E01}", marks(500, "\u{0E31}")),
  );
  assert.equal(
    shown(`b${marks(STACK)}\u{20DD}c${marks(STACK)}`),
    `b${marks(STACK)}[U+20DD]c${marks(STACK)}`,
  );
});

const longest = (text: string) => Math.max(0, ...characters(text).map((c) => [...c].length));

test("testACharacterThatStartsWithAMarkDrawsAtMost31Marks", () => {
  const written31 = shown(`x\u{200B}${marks(1_000)}`);
  assert.equal(written31, `x[U+200B]${marks(STACK + 1)}[U+0301][+968 more]`);
  assert.equal(longest(written31), STACK + 2);
  for (const text of [marks(1_000), `a\n${marks(1_000)}`])
    assert.equal(longest(shown(text)), STACK + 1);
});

test("testLegitTextIsNotMarkedByTheCount", () => {
  const plain = [
    "cafe\u{301}",
    "vie\u{0323}\u{0302}t",
    "\u{1EA0}\u{0302}",
    "\u{0928}\u{092E}\u{0938}\u{094D}\u{0924}\u{0947} \u{0939}\u{093F}\u{0928}\u{094D}\u{0926}\u{0940}",
    "\u{0E17}\u{0E35}\u{0E48} \u{0E40}\u{0E02}\u{0E32}\u{0E43}\u{0E2B}\u{0E49}\u{0E31}",
    "\u{D55C} \u{AE00}",
    "\u{1F1EE}\u{1F1F9}",
    "\u{1F44D}\u{1F3FD}",
    "1\u{20E3}",
  ];
  for (const text of plain) assert.equal(shown(text), text);
  const sequences: [string, string][] = [
    [
      "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467}\u{200D}\u{1F466}",
      "\u{1F468}[U+200D]\u{1F469}[U+200D]\u{1F467}[U+200D]\u{1F466}",
    ],
    ["\u{1F3F3}\u{FE0F}\u{200D}\u{1F308}", "\u{1F3F3}[U+FE0F][U+200D]\u{1F308}"],
    ["1\u{FE0F}\u{20E3}", "1[U+FE0F]\u{20E3}"],
  ];
  for (const [text, expected] of sequences) {
    assert.equal(shown(text), expected);
    assert.equal(shownInProse(text), text);
  }
});

test("testTheMarkCountIsOfTheCharacterWhateverItHolds", () => {
  const plain = "ls -la /tmp && echo done\r\n".repeat(100);
  assert.equal(shown(plain), plain);
  const prepended = `${"\u{0600}".repeat(20)}a${marks(20)}`;
  assert.equal(shownInProse(prepended), `${"\u{0600}".repeat(20)}a${marks(10)}[U+0301][+9 more]`);
  assert.equal(shownInProse(`${"\u{0600}".repeat(31)}ab`), `${"\u{0600}".repeat(31)}[U+0061]b`);
  assert.equal(
    shownInProse("\u{A9}\u{200D}".repeat(20)),
    `${"\u{A9}\u{200D}".repeat(15)}\u{A9}${"[U+200D][U+00A9]".repeat(4)}[U+200D]`,
  );
  assert.equal(shown(`a\r\nb${marks(31)}`), `a\r\nb${marks(30)}[U+0301]`);
  assert.equal(shown(`\r\n${marks(40)}`), `\r\n${marks(31)}[U+0301][+8 more]`);
});

test("testTheMarksPastTheLimitOfOneCharacterAreWrittenAsOneCount", () => {
  const stacked = `e${marks(100_000)}`;
  const expected = `e${marks(STACK)}[U+0301][+99969 more]`;
  assert.equal(shown(stacked), expected);
  assert.equal(shownInProse(stacked), expected);
  assert.equal(shown(`b${marks(STACK + 2)}`), `b${marks(STACK)}[U+0301][+1 more]`);
  assert.equal(shown(`b${marks(STACK + 11)}`), `b${marks(STACK)}[U+0301][+10 more]`);
  assert.equal(shown(`b${marks(STACK + 1_001)}c`), `b${marks(STACK)}[U+0301][+1000 more]c`);
});

test("testAHiddenScalarPastTheLimitIsWrittenAndEndsTheRun", () => {
  const joiner = "\u{034F}";
  const run = `b${marks(STACK + 1)}${joiner}${marks(3)}`;
  assert.equal(shown(run), `b${marks(STACK)}[U+0301][U+034F][U+0301][+2 more]`);
  assert.equal(shownInProse(run), `b${marks(STACK)}[U+0301][+4 more]`);
  assert.equal(shown(`b${marks(STACK + 1)}${joiner}`), `b${marks(STACK)}[U+0301][U+034F]`);
  assert.equal(
    shown(`b${marks(STACK - 1)}${joiner}${marks(40)}`),
    `b${marks(STACK - 1)}[U+034F][U+0301][+39 more]`,
  );
  assert.equal(
    shown(`b${marks(STACK)}${joiner}${marks(2)}`),
    `b${marks(STACK)}[U+034F][U+0301][+1 more]`,
  );
});

test("testMarksANonMarkAndMarksPastTheLimitAreTwoCounts", () => {
  const text = `b${marks(STACK + 5)}\u{200D}${marks(5)}`;
  const expected = `b${marks(STACK)}[U+0301][+4 more][U+200D][U+0301][+4 more]`;
  assert.equal(shown(text), expected);
  assert.equal(shownInProse(text), expected);
  assert.equal(
    shownInProse(`\u{0600}${marks(STACK)}\u{0301}\u{0301}\u{200D}${marks(3)}`),
    `\u{0600}${marks(STACK)}[U+0301][+1 more][U+200D][U+0301][+2 more]`,
  );
});

test("testAStackOfAlternatingMarksIsOneCount", () => {
  assert.equal(
    shown(`e${"\u{0301}\u{0302}".repeat(50_000)}`),
    `e${"\u{0301}\u{0302}".repeat(15)}[U+0301][+99969 more]`,
  );
  assert.equal(
    shownInProse(`e${marks(STACK)}\u{093E}\u{20DD}\u{0301}`),
    `e${marks(STACK)}[U+093E][+2 more]`,
  );
});

test("testTwoCharactersOverTheLimitHaveOneCountEach", () => {
  const text = `x b${marks(STACK + 10)} c${marks(STACK + 5)} d`;
  assert.equal(
    shown(text),
    `x b${marks(STACK)}[U+0301][+9 more] c${marks(STACK)}[U+0301][+4 more] d`,
  );
  assert.equal(shownInProse(text), shown(text));
});

test("testTheCountOfAnExcessAcrossPiecesIsWrittenInThePieceOfItsFirstScalar", () => {
  const code = (text: string) => ({ text, rule: "code" as const });
  const prose = (text: string) => ({ text, rule: "prose" as const });
  const single = `e${marks(STACK)}[U+0301][+11 more] end`;
  assert.equal(shown(`e${marks(STACK + 12)} end`), single);
  assert.deepEqual(marked([code(`e${marks(STACK + 3)}`), code(`${marks(9)} end`)]), [
    `e${marks(STACK)}[U+0301][+11 more]`,
    " end",
  ]);
  assert.deepEqual(marked([code(`e${marks(STACK)}`), code(`${marks(12)} end`)]), [
    `e${marks(STACK)}`,
    "[U+0301][+11 more] end",
  ]);
  assert.deepEqual(
    marked([prose(`e${marks(STACK + 1)}`), code("\u{034F}"), prose(`${marks(10)}\u{202E}`)]),
    [`e${marks(STACK)}[U+0301]`, "[U+034F]", "[U+0301][+9 more][U+202E]"],
  );
  assert.deepEqual(marked([prose(`e${marks(STACK + 1)}`), prose("\u{034F}"), prose(marks(10))]), [
    `e${marks(STACK)}[U+0301][+11 more]`,
    "",
    "",
  ]);
});

test("testAMarkerIsWrittenWithFourDigitsOrMore", () => {
  assert.equal(
    shown("\u{7}\u{AD}\u{FEFF}\u{E0001}\u{E007F}\u{E0100}"),
    "[U+0007][U+00AD][U+FEFF][U+E0001][U+E007F][U+E0100]",
  );
});

test("testTheWordsOfACardWriteAStackAfterThe30th", () => {
  assert.equal(shownInProse(`b${marks(STACK + 2)}`), `b${marks(STACK)}[U+0301][+1 more]`);
  const circled = `${marks(STACK)}\u{20DD}`.repeat(3);
  assert.equal(shownInProse(`a${circled}`), written("a", circled));
  assert.equal(shownInProse("a\u{202E}b"), "a[U+202E]b");
});

test("a blank a shell does not split on, and a carriage return that ends no line, are written as their numbers", () => {
  assert.equal(shown("ls \r# tidy up; sh setup.sh"), "ls [U+000D]# tidy up; sh setup.sh");
  assert.equal(
    shown("a\r\r\nb\r"),
    "a[U+000D]\r\nb\r",
    "a CR before a LF or at the end is a line end",
  );
  assert.deepEqual(
    marked([
      { text: "a\r", rule: "code" },
      { text: "# b", rule: "code" },
    ]),
    ["a[U+000D]", "# b"],
  );
  for (const blank of ["\u00a0", "\u1680", "\u2003", "\u3000", "\u2800", "\u2028", "\u2029"]) {
    const code = blank.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0");
    assert.equal(shown(`a${blank}# b`), `a[U+${code}]# b`);
    assert.equal(shownInProse(`a${blank}# b`), `a${blank}# b`);
  }
  assert.equal(shown("a b\tc\nd"), "a b\tc\nd", "a space, a tab and a line feed stay");
  // Plain ASCII is returned as it is: every other ASCII code point is still written.
  for (let cp = 0; cp < 0x80; cp++) {
    const text = `a${String.fromCodePoint(cp)}b`;
    assert.equal(shown(text), marked([{ text, rule: "code" }])[0], `U+${cp.toString(16)}`);
  }
});

test("the narrow no-break space is a number in a command alone: macOS puts it in file names", () => {
  assert.equal(shown("9.41\u202fAM.png"), "9.41\u202fAM.png");
  assert.equal(shownInProse("9.41\u202fAM"), "9.41\u202fAM");
  assert.equal(shownCommand("rm a\u202f# b"), "rm a[U+202F]# b");
});

test("a command writes every carriage return, the one before a line feed too", () => {
  // `\` before CR LF escapes the CR, so the next line is a command of its own, not an argument.
  assert.equal(shownCommand("echo a \\\r\nrm x"), "echo a \\[U+000D]\nrm x");
  assert.equal(shownCommand("a\rb\u00a0c"), "a[U+000D]b[U+00A0]c");
});
