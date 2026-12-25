/**
 * Which usage a device shows for each bot (paged-history design 4.8). A file of its own: it keeps what it is given, and the app's
 * reading model loads `bot-state.ts`, which keeps nothing.
 */
import { readUsage, type Usage } from "./bot-state.ts";
import { KIND_USAGE } from "./kinds.ts";
import { Latest } from "./latest.ts";

/** Which usage a device shows for each bot: its newest kind 18 that reads (`Latest`). */
export class Usages extends Latest<Usage> {
  constructor() {
    super(KIND_USAGE, (content) => {
      const read = readUsage(content);
      return read.ok ? read.value : undefined;
    });
  }
}
