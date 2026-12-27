/**
 * A tool's subject (push design 4): which input of a call is shown, what it is, and which other inputs change nothing of what runs.
 * The agent module declares them (`ToolVocabulary.subjects`), the bot names the one of each permission request, and every device
 * shows that one.
 */
export interface ToolSubject {
  readonly key: string;
  readonly is: "file" | "command";
  readonly quiet: readonly string[];
}

/** The first of `subjects` whose key `input` holds as text; null when it holds none of them. */
export function subjectOf(
  subjects: readonly ToolSubject[],
  input: Readonly<Record<string, unknown>>,
): ToolSubject | null {
  return subjects.find(({ key }) => typeof input[key] === "string") ?? null;
}
