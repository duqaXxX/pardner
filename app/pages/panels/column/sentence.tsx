/** What a panel and the viewer show of a bot's refusal: its sentence, another device's text. */
import { Runs } from "../../shared/markdown/inline.tsx";
import { inlines } from "../../shared/markdown/inline-parser.ts";
import { exceedsCharacters, shownInProse } from "../../shared/markdown/marks.ts";
import { type Inline, MOST_CHARACTERS } from "../../shared/markdown/tree.ts";

/** `words` as inline Markdown with its links removed; over the Markdown view's bound, as written. */
export function Sentence({ words }: { words: string }) {
  const runs: Inline[] = exceedsCharacters(words, MOST_CHARACTERS)
    ? [{ text: shownInProse(words) }]
    : inlines(words, new Map(), [], false, true, false, () => false);
  return <Runs inlines={runs} links={[]} />;
}
