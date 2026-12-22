/**
 * What a request's card shows while it is not ended, and its buttons with the answer each sends.
 * Everything an agent or a bot wrote comes out marked: a command by the command rule, a tool's name,
 * an input, a plan and a folder by the code rule, other words by the prose one. What an answer carries is as the request wrote it.
 */
import type { ArgOf } from "../../../host-interface.ts";
import { shown, shownCommand, shownInProse } from "../../shared/markdown/marks.ts";
import { memo, ownerRequest } from "../../shared/reading/derived.ts";
import { parseObject } from "../../shared/reading/ids.ts";
import type { Message } from "../../shared/reading/message.ts";
import { busy } from "../../shared/reading/naming.ts";
import { indented, type OwnerRequest } from "../../shared/reading/owner-request.ts";
import type { ReadingState } from "../../shared/reading/reading.ts";
import {
  type AnswerEntry,
  DEFAULT,
  effortOptions,
  modelOptions,
  questionAnswer,
  questionChoice,
  setupSelection,
  shownModel,
} from "./entry.ts";
import { cutMarked, foldsCommand, THEN_BYPASS } from "./text.ts";

export type Answer = Extract<ArgOf<"channels:send">["message"], { is: "reply" }>["answer"];

export interface Button {
  readonly title: string;
  /** What it sends; absent while it is disabled. */
  readonly answer?: Answer;
}

export interface Controls {
  readonly primary: Button;
  readonly secondary?: Button;
  /** The card waits out a terminal's running turn: its one button is `Cancel`, which Escape presses and Return never does. */
  readonly wait: boolean;
}

/** A text drawn up to the cut; `cut` says `Show all` has more. */
export interface Bounded {
  readonly text: string;
  readonly cut: boolean;
}

export type CardBody =
  | {
      readonly is: "setup";
      /** Empty hides the picker, as `efforts` does. */
      readonly models: readonly { value: string; name: string }[];
      readonly model: string;
      readonly efforts: readonly { value: string; name: string }[];
      readonly effort: string;
      /** The switch, where the bot offers it. */
      readonly bypass?: boolean;
    }
  | {
      readonly is: "command";
      readonly tool: string;
      readonly description?: string;
      readonly command: string;
      /** Two lines, with `Show full command`, until the entry's `showAll`. */
      readonly folds: boolean;
      /** The input's other fields, which change what the call does. */
      readonly rest?: Bounded;
    }
  | {
      readonly is: "input";
      readonly tool: string;
      readonly description?: string;
      /** The input, or the plan in place of it. */
      readonly input: Bounded;
    }
  | {
      readonly is: "question";
      readonly questions: readonly {
        readonly header?: string;
        readonly text: string;
        readonly multiSelect: boolean;
        readonly options: readonly {
          /** As the request wrote it: what a pick and the answer name it by. */
          readonly label: string;
          readonly shown: string;
          readonly description?: string;
          readonly picked: boolean;
        }[];
        readonly other: string;
      }[];
    }
  | { readonly is: "shell"; readonly command: string; readonly folder: string }
  | { readonly is: "hold"; readonly busy: string }
  | { readonly is: "none" };

/** The card's heading; an ended command card goes back to the bot's title. */
export function cardHeading(request: Message, ended: boolean): string {
  const owner = ownerRequest(request);
  if (owner?.is === "setup") return "Set up this session";
  if (owner?.is === "shell") return "Run this command?";
  // The bot's own question names the busy session by the relay's thread id: the line under it names it by its title.
  if (owner?.is === "hold") return "Send anyway?";
  const title = request.body.is === "request" ? request.body.title : "";
  // A title that says bypass follows is kept: the card says what the approval turns on.
  const asks = !ended && owner?.is === "permission" && !title.endsWith(THEN_BYPASS);
  return asks && texts(owner).command ? "Allow this command?" : shownInProse(title);
}

type Permission = Extract<OwnerRequest, { is: "permission" }>;

/** A text marked whole, and cut when it is past the limit. */
interface Marked {
  readonly full: string;
  readonly short: string | undefined;
}

/** A command with what is left of its input, or the input alone (or the plan in place of it). */
type Texts =
  | {
      readonly command: Marked & { readonly folds: boolean };
      readonly rest?: Marked;
      readonly input?: undefined;
    }
  | { readonly input: Marked; readonly command?: undefined; readonly rest?: undefined };

const marked = (text: string, mark = shown): Marked => {
  const full = mark(text);
  return { full, short: cutMarked(full) };
};

const bounded = (text: Marked, showAll: boolean): Bounded =>
  showAll || text.short === undefined
    ? { text: text.full, cut: false }
    : { text: text.short, cut: true };

// The marked texts of a permission, once for each request: marking a megabyte takes a noticeable time, and `showAll` only moves the cut.
const texts = memo((p: Permission): Texts => {
  const fields = p.plan === undefined ? parseObject(p.input) : undefined;
  const command = fields?.command;
  if (!fields || typeof command !== "string" || command === "")
    return { input: marked(p.plan ?? p.input) };
  const text = marked(command, shownCommand);
  // `description` leaves the rest only when it is the string the card draws as the request's own.
  const rest = Object.entries(fields).filter(
    ([key, value]) => key !== "command" && !(key === "description" && value === p.description),
  );
  // Never `undefined` for a non-empty `rest`: it is part of the input, which `readOwnerRequest` wrote under the same limit.
  const more = rest.length > 0 ? indented(Object.fromEntries(rest)) : undefined;
  return {
    command: { ...text, folds: foldsCommand(text.full) },
    ...(more !== undefined && { rest: marked(more) }),
  };
});

// The owner confirms all of what runs: never cut.
const shellTexts = memo((s: Extract<OwnerRequest, { is: "shell" }>) => ({
  command: shownCommand(s.command),
  folder: `in ${shown(s.folder)}`,
}));

function permissionBody(p: Permission, { showAll }: AnswerEntry): CardBody {
  const { command, rest, input } = texts(p);
  const head = {
    tool: shown(p.toolName),
    ...(p.description !== undefined && { description: shownInProse(p.description) }),
  };
  if (!command) return { is: "input", ...head, input: bounded(input, showAll) };
  return {
    is: "command",
    ...head,
    command: command.folds ? bounded(command, showAll).text : command.full,
    folds: command.folds,
    ...(rest && { rest: bounded(rest, showAll) }),
  };
}

/** What the card of `request` draws between its heading and its buttons. */
export function cardBody(card: {
  readonly reading: ReadingState;
  readonly request: Message;
  readonly entry: AnswerEntry;
}): CardBody {
  const { entry } = card;
  const owner = ownerRequest(card.request);
  switch (owner?.is) {
    case "setup": {
      const selection = setupSelection(owner, entry);
      return {
        is: "setup",
        models: modelOptions(owner),
        model: shownModel(owner, selection),
        efforts: effortOptions(owner, selection.model).map((value) => ({
          value,
          name: value === DEFAULT ? "Default" : shownInProse(value),
        })),
        effort: selection.effort,
        ...(owner.bypassOffered && { bypass: selection.bypass }),
      };
    }
    case "permission":
      return permissionBody(owner, entry);
    case "question":
      return {
        is: "question",
        questions: owner.questions.map((question, index) => {
          const choice = questionChoice(entry, index);
          return {
            ...(question.header && { header: shownInProse(question.header) }),
            text: shownInProse(question.text),
            multiSelect: question.multiSelect,
            options: question.options.map(({ label, description }) => ({
              label,
              shown: shownInProse(label),
              ...(description !== undefined && { description: shownInProse(description) }),
              picked: choice.picked.includes(label),
            })),
            other: choice.other,
          };
        }),
      };
    case "shell":
      return { is: "shell", ...shellTexts(owner) };
    case "hold":
      return { is: "hold", busy: busy(owner.other, card.reading) };
    default:
      return { is: "none" };
  }
}

/** The buttons of a request's type and what each sends; none for a request this device cannot read. Whether a card has them at all is the state's. */
export function cardControls(
  owner: OwnerRequest | undefined,
  entry: AnswerEntry,
): Controls | undefined {
  const two = (first: string, yes: Answer, second: string, no: Answer): Controls => ({
    primary: { title: first, answer: yes },
    secondary: { title: second, answer: no },
    wait: false,
  });
  switch (owner?.is) {
    case "setup": {
      const selection = setupSelection(owner, entry);
      return {
        primary: { title: "Start", answer: { type: "setup", selection } },
        wait: false,
      };
    }
    case "permission":
      return two("Allow", { type: "permission", allow: true }, "Deny", {
        type: "permission",
        allow: false,
      });
    case "question": {
      const answers = owner.questions.map(
        (q, i) => [q.text, questionAnswer(q, questionChoice(entry, i))] as const,
      );
      const done = answers.every(([, answer]) => answer !== undefined);
      return {
        primary: {
          title: "Answer",
          ...(done && {
            answer: {
              type: "question",
              // `fromEntries`, so that a question whose text is `__proto__` is a key like any other.
              answers: Object.fromEntries(answers) as Record<string, string | string[]>,
              notes: {},
            },
          }),
        },
        secondary: { title: "Skip", answer: { type: "question", notes: {} } },
        wait: false,
      };
    }
    case "shell":
      return two("Run", { type: "shell", run: true }, "Don’t run", { type: "shell", run: false });
    case "hold":
      return two("Send anyway", { type: "hold", send: true }, "Don’t send", {
        type: "hold",
        send: false,
      });
    case "terminal": {
      // A terminal's running turn is only waited out: the bot sends once it ends, and Go would ask the same again (#141).
      if (owner.state === "busy")
        return {
          primary: { title: "Cancel", answer: { type: "terminal", go: false } },
          wait: true,
        };
      return two("Go", { type: "terminal", go: true }, "Cancel", { type: "terminal", go: false });
    }
    default:
      return undefined;
  }
}
