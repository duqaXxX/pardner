/**
 * Which changes of the permission mode are the agent's own: the ones neither a mode call nor an
 * approval's allow asked of the session. What the SDK writes and reads is ordered here, as
 * measured on SDK 0.3.356, Claude Code 2.1.356 (2027-01-01): a call that changes the mode is
 * reported once, after its response; one that changes nothing or is refused is not reported; a
 * call written before an allow is overridden by it.
 */

import type { PermissionMode } from "../seam.ts";

/** A mode call as it was written. */
interface Call {
  readonly mode: PermissionMode;
  /** The mode in force before it. */
  readonly before: PermissionMode | null;
}

/** A report that is still to come, of a call or of an allow (`call` null). */
interface Expected {
  mode: PermissionMode;
  readonly call: Call | null;
  answered: boolean;
}

/** How a mode call ended. */
export interface ModeCall {
  /** The response came, with the mode it names if it names one. */
  answered(mode: PermissionMode | undefined): void;
  refused(): void;
}

export class ModeReports {
  readonly #moved: (mode: PermissionMode) => void;
  // The mode the process will be in once it takes what was written to it.
  #asked: PermissionMode | null = null;
  // The call that set `#asked`, while nothing later did.
  #setBy: Call | null = null;
  #expected: Expected[] = [];
  // Unanswered calls that asked the mode already in force: they report nothing.
  readonly #unchanged = new Set<Call>();
  // A report read while one of ours was expected is older than that call, and overridden by it.
  #behind: { readonly mode: PermissionMode; readonly call: Call } | null = null;
  // A report taken for a call's, while no later move was told: the agent's own move if that call
  // turns out refused.
  #matched: { readonly mode: PermissionMode; readonly call: Call } | null = null;
  // A move found to be the agent's own after all, told once nothing else is expected.
  #own: PermissionMode | null = null;

  constructor(moved: (mode: PermissionMode) => void) {
    this.#moved = moved;
  }

  /** The mode the initialization result names. */
  start(mode: PermissionMode | null): void {
    this.#asked ??= mode;
  }

  /** A mode call as it is written. */
  calling(mode: PermissionMode): ModeCall {
    const call: Call = { mode, before: this.#asked };
    if (mode === this.#asked) this.#unchanged.add(call);
    else this.#expected.push({ mode, call, answered: false });
    this.#asked = mode;
    this.#setBy = call;
    return {
      answered: (answered) => this.#answered(call, answered ?? mode),
      refused: () => this.#refused(call),
    };
  }

  /** An allow with a mode, as it is handed to the SDK: written at once, and never refused. */
  allowed(mode: PermissionMode): void {
    if (mode !== this.#asked) this.#expected.push({ mode, call: null, answered: true });
    this.#asked = mode;
    this.#setBy = null;
  }

  /** A `status` record that names a mode, as soon as it is read. */
  status(mode: PermissionMode): void {
    const at = this.#expected.findIndex((entry) => entry.mode === mode);
    if (at !== -1) {
      const call = this.#expected[at]?.call;
      this.#matched = call ? { mode, call } : null;
      // The entries before it report nothing any more.
      this.#expected.splice(0, at + 1);
      this.#behind = null;
      this.#own = null;
      return;
    }
    const [next] = this.#expected;
    if (next !== undefined) {
      this.#behind = next.call === null ? null : { mode, call: next.call };
      return;
    }
    const still = [...this.#unchanged].find((call) => call.mode !== mode);
    if (still !== undefined) {
      // Older than that call, which now changes the mode back and says so.
      this.#unchanged.delete(still);
      this.#expected.push({ mode: still.mode, call: still, answered: false });
      this.#behind = { mode, call: still };
      return;
    }
    this.#tell(mode);
  }

  /** A turn's `init`: the report of an answered call that has not come by now never will. */
  turnStarted(): void {
    const dropped = this.#expected.filter((entry) => entry.answered);
    if (dropped.length === 0) return;
    this.#expected = this.#expected.filter((entry) => !entry.answered);
    if (dropped.some((entry) => entry.call !== null && entry.call === this.#behind?.call)) {
      this.#behind = null;
    }
    this.#own = null;
  }

  #answered(call: Call, mode: PermissionMode): void {
    this.#unchanged.delete(call);
    const entry = this.#expected.find((one) => one.call === call);
    if (entry !== undefined) entry.answered = true;
    if (mode !== call.mode) {
      // The agent keeps another mode: that is the one it is in, and the one a report would name.
      if (this.#setBy === call) this.#asked = mode;
      if (mode === call.before) {
        this.#expected = this.#expected.filter((one) => one !== entry);
      } else if (entry !== undefined) {
        entry.mode = mode;
      } else {
        this.#expected.push({ mode, call, answered: true });
      }
    }
    this.#tellOwn();
  }

  #refused(call: Call): void {
    this.#unchanged.delete(call);
    this.#expected = this.#expected.filter((entry) => entry.call !== call);
    if (this.#setBy === call) {
      this.#asked = call.before;
      this.#setBy = null;
    }
    const own = [this.#behind, this.#matched].find((report) => report?.call === call);
    if (this.#behind?.call === call) this.#behind = null;
    if (own) this.#own = own.mode;
    this.#tellOwn();
  }

  #tellOwn(): void {
    const own = this.#own;
    if (own !== null && this.#expected.length === 0) this.#tell(own);
  }

  #tell(mode: PermissionMode): void {
    this.#asked = mode;
    this.#setBy = null;
    this.#behind = null;
    this.#matched = null;
    this.#own = null;
    this.#moved(mode);
  }
}
