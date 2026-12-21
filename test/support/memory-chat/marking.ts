/**
 * A chat that marks what each of its writing members produces, so that a test can tell which one
 * wrote a value: `escape` wraps its text in `<e>..</e>` and `code` in `<c>..</c>`. Every other
 * member is the memory chat's own.
 */
import assert from "node:assert/strict";
import type { ChatProvider, Markup } from "../../../src/chat/seam.ts";

/** `inner` with its `escape` and `code` marked. */
export function marking(inner: ChatProvider): ChatProvider {
  const marks = {
    escape: (text: string, markup: Markup) => `<e>${inner.escape(text, markup)}</e>`,
    code: (text: string, _markup: Markup) => `<c>${text}</c>`,
  };
  return new Proxy(inner, {
    get(target, property) {
      if (property === "escape" || property === "code") return marks[property];
      const member = Reflect.get(target, property, target);
      return typeof member === "function" ? member.bind(target) : member;
    },
  });
}

/**
 * What a text the marking chat's flow wrote must show: each of `values` as `<c>value</c>`, and no
 * mark of either member between two backticks (an escape, or a code span written twice). The
 * values hold no backtick, so every backtick of the text is a template's own.
 */
export function assertMarked(shown: string, values: readonly string[]): void {
  for (const value of values) {
    assert.ok(shown.includes(`<c>${value}</c>`), `${value} is not shown as a code span: ${shown}`);
  }
  const parts = shown.split("`");
  assert.equal(parts.length % 2, 1, `an unpaired backtick: ${shown}`);
  for (const inside of parts.filter((_, index) => index % 2 === 1)) {
    assert.ok(!/<[ec]>/.test(inside), `a mark stands inside a backtick span: ${shown}`);
  }
}

/** What the plain memory chat's `code` writes for `text`: a template filled for it is filled with this. */
export function ticked(text: string): string {
  return `\`${text}\``;
}
