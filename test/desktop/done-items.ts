/** The change requests and repositories of a `work` field's `done`, for the tests that write one: each passes its own fields. Synthetic content. */
import type { DoneItem, DoneRepository } from "../../src/protocol/work-done.ts";

export const GITHUB = { name: "GitHub", change: "pull request", sign: "#" };

/** A change request the thread opened, still open. */
export const pull = (number: number, more: Partial<DoneItem> = {}): DoneItem => ({
  kind: "change",
  number,
  did: ["opened"],
  state: "open",
  title: `Request ${number}`,
  url: `https://github.com/example/shop/pull/${number}`,
  own: true,
  ...more,
});

export const repository = (more: Partial<DoneRepository> = {}): DoneRepository => ({
  name: "example/shop",
  host: GITHUB,
  commits: [],
  items: [],
  ...more,
});
