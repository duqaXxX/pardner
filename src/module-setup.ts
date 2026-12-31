/**
 * What a module (an agent back end or a chat provider) tells `pardner setup` to ask of the owner
 * to write its variables into `.env`. The types live here, outside both seams, because both seams
 * use them and a seam imports nothing of the core.
 */

/** What a check says of an answer: a sentence that refuses it, or that it holds. */
export type Check =
  | { readonly refusal: string }
  | {
      /** The text written for the question's variable in place of the answer. */
      readonly value?: string;
    };

/** One question of a module's setup, and the check of its answer. */
export interface SetupQuestion {
  /** The variable of `.env` the answer is written to. */
  readonly variable: string;
  /** What is asked, without the leading `? `. */
  readonly message: string;
  /** Whether the answer is hidden as it is typed. */
  readonly secret: boolean;
  /** Judges a trimmed, non-empty answer; may call out to the chat or the machine. */
  check(answer: string): Promise<Check>;
}

/** The terminal of a module's last step. */
export interface SetupTerminal {
  say(line: string): void;
  /** A question of yes or no: false for No and for Ctrl-C. */
  confirm(question: string): Promise<boolean>;
}

/** How a module's last step ends; `stillIn`: the bot was in already, and nothing was added. */
export type SetupEnd = { name: string; stillIn?: boolean } | "again" | null;

/** What a module asks of the owner to write its variables. */
export interface ModuleSetup {
  /** Printed before the first question: what to do outside the terminal, with the link. */
  readonly intro: readonly string[];
  readonly questions: readonly SetupQuestion[];
  /**
   * Run once every question is answered and before `.env` is written, with the instance's configuration directory, under the
   * instance lock. Resolves to the bot's name once it is in, to `again` for the module's questions to be asked anew, or to
   * null when the owner ended it, having said so; a rejection is reported with its message. Nothing is written but on a name.
   */
  finish?(configDir: string, terminal: SetupTerminal): Promise<SetupEnd>;
}

/**
 * What only one module has, declared by the module so that no other file of `src/` holds it:
 * `test/vocabulary.test.ts` fails on each outside the module. A module with nothing to declare
 * says so with empty lists; the entry field is required, so that a new module has to decide.
 */
export interface ModuleWords {
  /** Matched anywhere in an identifier or a string, whatever the case: libraries, its own terms. */
  readonly names: readonly string[];
  /** Matched as a whole string literal, where a substring would hit plain English (`ts`, `blocks`). */
  readonly literals: readonly string[];
  /** Matched against a whole string literal: the shape of a family of names (API methods). */
  readonly patterns: readonly RegExp[];
}
