/**
 * What the window tests of the request cards have in common: the app's own window with a request of the bot's in a thread that is open in
 * the panel, real keys with their `keypress` (which is what activates a focused button), and what the page sent. The requests are the ones
 * of `test/chat/relay/app-answers.json`, the shapes the bot sends. Synthetic content.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { OutboxItem } from "../../../app/host-interface.ts";
import { ALICE_ID, BOT_ID, CHANNEL_ID, delivered, Talk } from "../conversation/data.ts";
import type { Fixtures } from "../fake-host.ts";
import { hexOf } from "../reading/fixtures.ts";
import { BOT, keyOf, type Ref } from "../rows/session.ts";
import { type KeyEvent, literal, type Page } from "../window/page-driver.ts";
import {
  answered,
  arrived,
  calls,
  columnAnswered,
  frames,
  names,
  open,
  openedOn,
  PREFS,
  paired,
  tell,
} from "../window/shell.ts";
import { type Deck, ONE_ID, T0, TWO_ID } from "./deck.ts";

const CASES: { name: string; request: Record<string, unknown> }[] = JSON.parse(
  readFileSync(join(import.meta.dirname, "..", "..", "chat", "relay", "app-answers.json"), "utf8"),
).cases;
/** The request of the case `name` of the shared answers. */
export const fixture = (name: string): Record<string, unknown> => {
  const found = CASES.find((c) => c.name === name);
  if (!found) throw new Error(`no case ${name}`);
  return found.request;
};

export const bash = (command: string, more: Record<string, unknown> = {}) => ({
  type: "permission",
  toolName: "Bash",
  input: { command },
  title: null,
  description: null,
  plan: null,
  ...more,
});

/** Read marks under which every reply of a `Deck` is unread until it is marked. */
export const READ = { ...PREFS, read: { floor: T0 - 1, marks: {} } };

export const PANEL = "#pd-panel";
export const CARD = `${PANEL} .pd-card`;
export const PRIMARY = `${CARD} .pd-card-actions .pd-button-prominent`;
export const SECONDARY = `${CARD} .pd-card-actions .pd-button-plain`;
export const NOTE = `${CARD} .pd-card-note`;
export const LINE = `${CARD} .pd-card-line`;
export const OPTION = `${CARD} .pd-card-option`;
export const OTHER = `${CARD} .pd-card-other`;

export const has = (selector: string) => `document.querySelector(${literal(selector)}) !== null`;
export const gone = (selector: string) => `document.querySelector(${literal(selector)}) === null`;
export const reads = (selector: string, text: string) =>
  `document.querySelector(${literal(selector)})?.textContent === ${literal(text)}`;
/** The texts of every element `selector` names. */
export const texts = (page: Page, selector: string): Promise<string[]> =>
  page.eval(`[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`);

/** The name the host queues every message under. */
export const QUEUED = "ab".repeat(16);

/** A talk whose thread holds one request of the bot's. */
export function asking(request: unknown, title = "Allow Bash?"): { talk: Talk; ref: Ref } {
  const talk = new Talk();
  const ref = ask(talk, request, title);
  return { talk, ref };
}

export const ask = (talk: Talk, request: unknown, title = "Allow Bash?"): Ref =>
  talk.put(
    9,
    BOT,
    { thread: ALICE_ID + hexOf(talk.prompt[1], 16), request, title },
    { re: talk.prompt, inThread: true },
  );

/** The window, paired, with the talk's thread open in the panel and its card drawn. */
export async function app(page: Page, talk: Talk, fixtures: Fixtures = {}): Promise<void> {
  await open(page, {
    ...openedOn(CHANNEL_ID),
    send: { is: "queued", name: QUEUED },
    ...fixtures,
  });
  await paired(page);
  await tell(page, { is: "loaded" }, delivered(talk), { is: "unreached" });
  await page.until(has(".pd-block"));
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
  await openPanel(page, talk);
  await page.eval(`void (window.__ups = 0, addEventListener("keyup", () => window.__ups++, true))`);
}

export async function openPanel(page: Page, talk: Talk): Promise<void> {
  await page.click(`.pd-block[data-message="${keyOf(talk.prompt)}"] .pd-summary`);
  await page.until(has(CARD));
  await page.eval("document.fonts.ready.then(() => true)");
  await frames(page);
}

const CHARS: Record<string, string> = { Enter: "\r", Space: " " };

/**
 * One real key, its `keypress` too for Return and Space, held for `repeats` more of the system's repeats; resolves once the page has heard
 * its release, so that what it did or did not do is done.
 */
export async function key(page: Page, keyCode: string, repeats = 0): Promise<void> {
  const char = CHARS[keyCode];
  const down = (modifiers: string[]): KeyEvent[] => [
    { type: "keyDown", keyCode, modifiers },
    ...(char === undefined ? [] : [{ type: "char" as const, keyCode: char, modifiers }]),
  ];
  const before = await page.eval<number>("window.__ups");
  await page.keys([
    ...down([]),
    ...Array.from({ length: repeats }, () => down(["isAutoRepeat"])).flat(),
    { type: "keyUp", keyCode },
  ]);
  await page.until(`window.__ups > ${before}`);
  await frames(page);
}

/** The answers of the replies the page asked the host to send, in order. */
export const sent = async (page: Page): Promise<unknown[]> =>
  (await calls(page, "send")).map((c) => (c as { message: { answer: unknown } }).message.answer);

/** Clicks the card's heading, which gives the card the keyboard. */
export async function focusCard(page: Page): Promise<void> {
  await page.click(`${CARD} .pd-card-heading`);
  await page.until(`document.activeElement?.matches(".pd-card")`);
}

/** What has the keyboard, named by its classes and its text. */
export const focused = (page: Page): Promise<string> =>
  page.eval(
    `((e) => e === document.body ? "body" : e.className + " " + (e.matches("button") ? e.textContent : ""))(document.activeElement)`,
  );

/** The outbox of the talk's channel as the link tells it. */
export const outbox = (
  page: Page,
  items: OutboxItem[] = [],
  undelivered: OutboxItem[] = [],
): Promise<void> =>
  page.emit("link:channels", {
    outboxes: { [CHANNEL_ID]: items },
    undelivered: { [CHANNEL_ID]: undelivered },
    faulted: [],
    unreadable: [],
  });

/** A kind 10 item of the outbox that answers the request `ref`. */
export const item = ([, at]: Ref, state: OutboxItem["state"], name = QUEUED): OutboxItem => ({
  name,
  kind: 10,
  to: BOT_ID,
  re: { device: BOT_ID, name: hexOf(at, 16) },
  content: '{"answer":{"allow":true,"type":"permission"}}',
  state,
  files: [],
});

/** What the link tells of a deck, where a test needs other than the whole of it. */
export interface Told {
  /** The channels of the window and their names; `alpha` and `beta` by default. */
  channels?: [string, string][];
  /** Whether the link has told that it holds every state; true by default. */
  stated?: boolean;
  /** Whether the link stays live for a test to say threads are on their way again: it is not told `unreached`. False by default. */
  coming?: boolean;
  /** The channels whose history is whole; both by default. A channel not done is asked each page again. */
  done?: string[];
}

/** `deck` delivered to `page`, with the rest a link tells of it, and the start cover gone. */
export async function deliver(
  page: Page,
  deck: Deck,
  { channels, done = [ONE_ID, TWO_ID], stated = true, coming = false }: Told = {},
): Promise<void> {
  await tell(
    page,
    { is: "delivered", views: deck.views as never },
    names(
      channels ?? [
        [ONE_ID, "alpha"],
        [TWO_ID, "beta"],
      ],
    ),
    { is: "loaded" },
    arrived,
    ...(stated ? [{ is: "states" } as const] : []),
    // Both readings: the column reads without the `Done` threads, the board with them.
    ...done.flatMap((channel) => [answered(channel), columnAnswered(channel)]),
    // A link with a thread on its way has not stopped.
    ...(coming ? [] : [{ is: "unreached" } as const]),
  );
  await page.until(`document.querySelector(".pd-cover").hasAttribute("data-done")`);
}
