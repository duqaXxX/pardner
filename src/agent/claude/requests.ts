/**
 * The permission callback's arguments into the seam's requests, and the owner's answers into
 * what the SDK takes back.
 *
 * Claude Code asks through one callback for a tool it may not run and for a clarifying question.
 * The question is a call of the tool `AskUserQuestion`, and its answers travel back in the
 * updated input (code.claude.com/docs/en/agent-sdk/user-input): this is the permission protocol,
 * not rendering.
 */
import type { CanUseTool, PermissionMode, PermissionResult } from "@anthropic-ai/claude-agent-sdk";
import { isRecord } from "../../values.ts";
import type {
  PermissionAnswer,
  PermissionRequest,
  Question,
  QuestionAnswer,
  QuestionOption,
  QuestionRequest,
} from "../seam.ts";
import { string, words } from "./wire.ts";

export const QUESTION_TOOL = "AskUserQuestion";

/**
 * What the daemon reads of the callback's options. `title` was absent in both calls measured on
 * the TypeScript SDK 0.3.296 (2026-10-10); the request names its call (`toolUseID`).
 */
export type CallContext = Partial<
  Pick<Parameters<CanUseTool>[2], "toolUseID" | "title" | "description">
>;

type Input = Readonly<Record<string, unknown>>;

function optionOf(value: unknown): QuestionOption | null {
  if (!isRecord(value)) return null;
  const label = string(value.label);
  if (label === null) return null;
  return { label, description: words(value.description), preview: words(value.preview) };
}

function questionOf(value: unknown): Question | null {
  if (!isRecord(value) || !Array.isArray(value.options)) return null;
  const text = string(value.question);
  if (text === null) return null;
  const options: QuestionOption[] = [];
  for (const entry of value.options) {
    const option = optionOf(entry);
    if (option === null) return null;
    options.push(option);
  }
  return {
    header: string(value.header) ?? "",
    text,
    multiSelect: value.multiSelect === true,
    options,
  };
}

/**
 * The questions of an `AskUserQuestion` input, or null when it holds none or one the form
 * cannot show (a shape other than the measured one): the call then asks as any other tool.
 */
function questionsOf(input: Input): Question[] | null {
  if (!Array.isArray(input.questions) || input.questions.length === 0) return null;
  const questions: Question[] = [];
  for (const entry of input.questions) {
    const question = questionOf(entry);
    if (question === null) return null;
    questions.push(question);
  }
  return questions;
}

/**
 * One call of the permission callback as the request the core shows. The request names its call
 * only when `started` says the translator has emitted that call's start (the seam's contract of
 * `RequestHandler`): the core waits for a named call's start before it shows the request.
 * `verbOf` gives the terminal's words for a tool that is named otherwise (a call to an MCP tool).
 */
export function toRequest(
  toolName: string,
  input: Input,
  context: CallContext,
  started: (callId: string) => boolean,
  verbOf: (toolName: string) => string | null,
): PermissionRequest | QuestionRequest {
  const named = words(context.toolUseID);
  const callId = named !== null && started(named) ? named : null;
  const questions = toolName === QUESTION_TOOL ? questionsOf(input) : null;
  if (questions !== null) {
    return {
      type: "question",
      callId,
      toolName,
      title: words(context.title),
      questions,
    };
  }
  const verb = verbOf(toolName);
  return {
    type: "permission",
    callId,
    toolName,
    input,
    title: words(context.title),
    description: words(context.description),
    ...(verb !== null && { verb }),
  };
}

/**
 * The owner's answer to a permission request for a call that had `input`. A mode goes as a
 * session-only `setMode` update: on the approval of a plan it sets the mode that follows, over the
 * one Claude Code would restore (measured, SDK 0.3.350, 2026-12-17: one `system:status` with the
 * answer's mode before the call's result, no settings file written).
 */
export function permissionResult(answer: PermissionAnswer, input: Input): PermissionResult {
  if (!answer.allow) return { behavior: "deny", message: answer.message };
  if (answer.mode === undefined) return { behavior: "allow", updatedInput: { ...input } };
  return {
    behavior: "allow",
    updatedInput: { ...input },
    // The core sends only a mode this agent declared or reported (`permissionModes`, `info`).
    updatedPermissions: [
      { type: "setMode", mode: answer.mode as PermissionMode, destination: "session" },
    ],
  };
}

/** What `annotations` holds for one question: the notes and the preview of the option picked. */
type Annotation = { notes?: string; preview?: string };

/**
 * The annotations of an answer, keyed by question text (`sdk-tools.d.ts` 0.3.301). The terminal
 * sends the preview of the option picked with a single-select answer, and the model reads it
 * back as `selected preview:` (measured 2026-10-16); an answer typed under Other matches no
 * option and carries none.
 */
function annotationsOf(
  answer: Extract<QuestionAnswer, { answered: true }>,
  questions: readonly unknown[],
): Record<string, Annotation> {
  const found: Record<string, Annotation> = {};
  for (const entry of questions) {
    const question = questionOf(entry);
    if (question === null) continue;
    const annotation: Annotation = {};
    const note = Object.hasOwn(answer.notes, question.text) ? answer.notes[question.text] : "";
    if (note) annotation.notes = note;
    const given = Object.hasOwn(answer.answers, question.text)
      ? answer.answers[question.text]
      : null;
    if (typeof given === "string" && !question.multiSelect) {
      const preview = question.options.find((option) => option.label === given)?.preview;
      if (preview) annotation.preview = preview;
    }
    if (Object.keys(annotation).length > 0) found[question.text] = annotation;
  }
  return found;
}

/**
 * The owner's answer to a question whose call had `input`: the questions as Claude Code wrote
 * them, with the answer of each under its text, and the annotations when there are any.
 */
export function questionResult(answer: QuestionAnswer, input: Input): PermissionResult {
  if (!answer.answered) return { behavior: "deny", message: answer.message };
  const questions = Array.isArray(input.questions) ? input.questions : [];
  const annotations = annotationsOf(answer, questions);
  return {
    behavior: "allow",
    updatedInput: {
      questions,
      answers: answer.answers,
      ...(Object.keys(annotations).length > 0 ? { annotations } : {}),
    },
  };
}
