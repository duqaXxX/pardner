/**
 * The texts of a turn of the bot's, as they are written (messages design 5): a text is complete once a line or
 * a request follows it, and each piece, line and request says how many stand before it (`at`).
 */
export class TurnTexts {
  #texts: string[];
  #writing = false;
  #added = false;
  #partial: boolean;

  /**
   * `before`: the texts an earlier run wrote, which a turn taken up again goes on after; `partial`: it wrote a piece
   * the bot cannot open besides.
   */
  constructor(before: readonly string[] = [], partial = false) {
    this.#texts = [...before];
    this.#partial = partial;
  }

  /** Adds `markdown` to the text being written, or starts the next one; its `at`. */
  add(markdown: string): number {
    if (this.#writing) this.#texts[this.#texts.length - 1] += markdown;
    else this.#texts.push(markdown);
    this.#writing = true;
    this.#added = true;
    return this.#texts.length - 1;
  }

  /** A line or a request follows: the text being written is complete. The `at` of what follows. */
  step(): number {
    this.#writing = false;
    return this.#texts.length;
  }

  /** Whether this run wrote a text of the turn. */
  get added(): boolean {
    return this.#added;
  }

  /** The texts the closing message holds: none when the bot has not the whole of them, so that the pieces stay in view. */
  get whole(): readonly string[] {
    return this.#partial ? [] : this.#texts;
  }

  /** Lets go of the words, once the closing message holds them; what names the closed turn later keeps its `at`. */
  release(): void {
    this.#texts = this.#texts.map(() => "");
    this.#writing = false;
  }
}
