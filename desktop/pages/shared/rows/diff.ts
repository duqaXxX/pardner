/**
 * A line of a diff's body split into its parts (`DiffLine` of the Swift app). The daemon writes `<sign><square> <number> <text>` (`+🟩  7 text`),
 * the square being its colour for a chat that draws none; the app tints the whole line instead and leaves the square out (#138).
 */

/** How a line is tinted, by its first character (the seam's convention for `language` `diff`). */
export type DiffTint = "added" | "removed" | "plain";

export interface DiffLine {
  readonly tint: DiffTint;
  /** `+`, `-` or a space; empty for a line of another shape. */
  readonly sign: string;
  /** The line number as the daemon padded it, so that the numbers of one body line up. */
  readonly number: string;
  readonly text: string;
}

// A context line has two spaces where the square goes.
const NUMBERED = /^([-+ ])(?:\u{1F7E9}|\u{1F7E5}| {2}) ( *[0-9]+) (.*)$/su;

const tintOf = (line: string): DiffTint =>
  line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : "plain";

/** A line of git's own diff, whole: the daemon wrote none of it, so nothing in it is a square or a number. */
export const gitLine = (line: string): DiffLine => ({
  tint: tintOf(line),
  sign: "",
  number: "",
  text: line,
});

/** `line` read: one of another shape (`...` between hunks, `… +3 lines`, a body with no numbers) keeps all its words, with no sign and no number. */
export function diffLine(line: string): DiffLine {
  const tint = tintOf(line);
  const [, sign = "", number = "", text = line] = NUMBERED.exec(line) ?? [];
  return { tint, sign, number, text };
}

/** The lines of a row of a diff's body, cut at "\n" alone: a line may end in "\r". */
export const diffLines = (row: string): readonly DiffLine[] => row.split("\n").map(diffLine);
