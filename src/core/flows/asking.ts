/**
 * The questions the daemon and the agent put to the owner, and what follows each answer: a
 * tool's permission, the agent's questions, the same-folder hold.
 */
import { answersFlow } from "./answers.ts";
import type { AnswersFlow, HoldFlow, TerminalFlow } from "./contract.ts";
import { holdFlow } from "./hold.ts";
import type { FlowDeps, Talk } from "./talk.ts";
import { terminalFlow } from "./terminal.ts";

/** The flows of this file, over one set of stores. */
export interface Asking {
  readonly hold: HoldFlow;
  readonly terminal: TerminalFlow;
  readonly answers: AnswersFlow;
}

export function asking(deps: FlowDeps, talk: Talk): Asking {
  return {
    hold: holdFlow(deps, talk),
    terminal: terminalFlow(deps, talk),
    answers: answersFlow(deps, talk),
  };
}
