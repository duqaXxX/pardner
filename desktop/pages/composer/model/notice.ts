/** The notice of a text refused whole for its stack of combining marks (#307 of the frozen app, `ComposerModel.refuses`). */
import { TOO_LONG } from "../../../composer-rules.ts";
import { MAX_DRAFT } from "../../../host-interface.ts";
import { exceedsLimit, STACK_LIMIT } from "../../shared/markdown/marks.ts";

export const STACK_NOTICE = `That text was not added: one of its characters carries more than ${STACK_LIMIT} combining marks.`;

/**
 * The notice that refuses `text` brought into the field whole (a paste, a drop, a service): one of its Characters carries more than `STACK_LIMIT`
 * marks after its first, which would be laid out raw. Typed input is not asked, and the bot's guess has its own rule (it is never offered).
 */
export const stackRefused = (text: string): string | undefined =>
  exceedsLimit(text) ? STACK_NOTICE : undefined;

/**
 * The notice that refuses `text` brought into a field that holds `held`: the draft would pass the bound main takes (`composer:set`), which the
 * shape check would refuse as a whole, so the field never holds a text that cannot be kept (P7 plan 5.5).
 */
export const draftRefused = (held: string, text: string): string | undefined =>
  held.length + text.length > MAX_DRAFT ? TOO_LONG : undefined;
