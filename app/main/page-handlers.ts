/**
 * The requests both apps answer alike, beside the composer's (`composer-handlers.ts`): those of a window
 * or a screen that holds a form, those of the persons' menu, and those that hand something of a page to the
 * system. Each app gives what differs: where its forms are, whose page asks and what its system does.
 */
import type { ArgOf, Content, Held, Results } from "../host-interface.ts";
import type { Setups } from "./composer-setup.ts";
import { type MainHandlers, Refusal, type Sender } from "./router.ts";

/** A form's windows (the Mac) or screens (the phone). */
export interface Forms {
  open(content: Content, held?: Held, from?: number): Promise<Results["window:open"]>;
  /** The content the window `id` was opened with, once. */
  take(id: number): Content | null;
  close(id: number): void;
}

/** `window:open`, `window:content`, `window:close` and `setup:step`; `isSetup` says whether the sender shows a set-up. */
export function formHandlers(deps: {
  windows: Forms;
  setups: Pick<Setups, "opened" | "step">;
  isSetup(from: Sender): boolean;
}) {
  const { windows, setups } = deps;
  return {
    openWindow: async (from, asked) => {
      const { content } = asked;
      // The main process reads no file of a file's content: its bytes come in `held`, from the page that shows it.
      const held = "held" in asked ? asked.held : undefined;
      const answer = await windows.open(content, held, from.id);
      // A first set-up another window opened holds the channel's own composer's message; a change and a set-up of the channel's settings (`settings`) hold none.
      if (
        content.kind === "form" &&
        content.form.is === "setup" &&
        content.form.mode === "first" &&
        answer?.is === "opened"
      )
        setups.opened(from, content.form.channel, content.form.bot);
      return answer;
    },
    setupStep: (from, { step }) => {
      // The router lets only a set-up's window, or the phone's page, send this.
      if (deps.isSetup(from)) setups.step(from.id, step);
    },
    windowContent: (from) => windows.take(from.id),
    closeWindow: (from) => {
      windows.close(from.id);
    },
  } satisfies Partial<MainHandlers>;
}

/** `clipboard:write` and `link:open`, which opens `http:` and `https:` alone (design 4.1, layer 6). */
export function systemHandlers(system: {
  writeText(text: string): Promise<void>;
  /** The address as the platform's parser writes it, or undefined for one that is not to open. */
  checkedLink(url: string): string | undefined;
  openInBrowser(url: string): Promise<void>;
}) {
  return {
    writeClipboard: async (_, { text }) => {
      await system.writeText(text);
    },
    openLink: async (_, { url }) => {
      const href = system.checkedLink(url);
      if (href === undefined) throw new Refusal("link:open", "not allowed");
      await system.openInBrowser(href);
    },
  } satisfies Partial<MainHandlers>;
}

/** The persons' menu's requests from a page of one person: `tell` is that person's. */
export function personsHandlers(persons: {
  switchTo(person: string): Promise<void>;
  add(): Promise<boolean>;
  remove(person: string): Promise<void>;
  tell(who: ArgOf<"persons:tell">): void;
}) {
  return {
    switchPerson: (_, { person }) => persons.switchTo(person).then(() => undefined),
    addPerson: () => persons.add(),
    removePerson: (_, { person }) => persons.remove(person).then(() => undefined),
    tellPerson: (_, who) => {
      persons.tell(who);
    },
  } satisfies Partial<MainHandlers>;
}
