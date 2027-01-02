/**
 * Which usage a device shows for each bot (paged-history design 4.8). A file of its own: it keeps what it is given, and the app's
 * reading model loads `bot-state.ts`, which keeps nothing.
 */
import type { Usage } from "./bot-state.ts";
import { readItem } from "./items.ts";
import { Latest } from "./latest.ts";

/** Which usage a device shows for each bot: its newest `usage` that reads (`Latest`). */
export class Usages extends Latest<Usage> {
  constructor() {
    super("usage", (content) => {
      const got = readItem("usage", content, "app");
      return got.is === "read" ? got.value : undefined;
    });
  }
}
