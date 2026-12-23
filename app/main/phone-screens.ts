/**
 * The phone's screens as the main half sees them (iPhone app design, M5). One page draws every screen,
 * so a bot's set-up and a new thread's settings, which the Mac gives windows of their own, are screens
 * of that page: they are followed under its view's id, one at a time, and each ends as such a window
 * closing does. There is no composer window on a phone.
 */
import { endsPairing } from "./composer-drafts.ts";
import type { Setups } from "./composer-setup.ts";
import type { Starts } from "./composer-start.ts";
import { type Form, holdsAMessage, settingUp } from "./form-rules.ts";
import type { MainWindows } from "./main-half.ts";
import type { Forms } from "./page-handlers.ts";
import type { Router } from "./router.ts";

/** A screen that holds a form the main half follows. */
type Followed = Form & { is: "setup" | "start" };

export interface PhoneScreens extends MainWindows, Pick<Forms, "take"> {
  /** The page's view as it is now. */
  opened(view: number): void;
  /** The view is gone, with the screens it drew. */
  gone(view: number): void;
  /** The set-up the view `id` shows. */
  setupOf(id: number): { channel: string; bot: string } | undefined;
}

/** The phone's screens, as the main half's windows and forms. */
export function createPhoneScreens(deps: {
  router: Pick<Router, "deliver">;
  /** The composer's flows, which are made after their windows. */
  flows(): { setups: Pick<Setups, "step">; starts: Pick<Starts, "closed"> };
  /** The pairing ended: what the phone keeps of its drafts goes. */
  unpaired(): void;
}): PhoneScreens {
  let view: number | undefined;
  let shown: { view: number; form: Followed; taken: boolean } | undefined;

  /** The screen is over: the set-up's composer hears it, and the message a set-up held goes back. */
  function end(): void {
    if (shown === undefined) return;
    const { view: id, form } = shown;
    shown = undefined;
    const { setups, starts } = deps.flows();
    if (form.is === "start") {
      starts.closed(id);
      return;
    }
    deps.router.deliver("setup:changed", { channel: form.channel, bot: form.bot, step: "closed" });
    setups.step(id, "closed");
  }
  const showing = (is: Followed["is"], channel: string, bot: string) =>
    shown !== undefined &&
    shown.form.is === is &&
    shown.form.channel === channel &&
    shown.form.bot === bot
      ? shown
      : undefined;

  return {
    opened: (id) => {
      view = id;
    },
    gone(id) {
      if (view === id) view = undefined;
      if (shown?.view === id) end();
    },
    async open(content) {
      if (view === undefined || content.kind !== "form") return undefined;
      const { form } = content;
      if (form.is !== "setup" && form.is !== "start") return undefined;
      const same = showing(form.is, form.channel, form.bot);
      // As the Mac answers for a window that is open.
      if (same !== undefined)
        return { is: settingUp(same.form, form.channel, form.bot) ? "setting-up" : "busy" };
      // The page draws one of these screens at a time, so the one before is over.
      end();
      shown = { view, form, taken: false };
      return { is: "opened" };
    },
    take(id) {
      if (shown?.view !== id || shown.taken) return null;
      shown.taken = true;
      return { kind: "form", form: shown.form };
    },
    close(id) {
      if (shown?.view === id) end();
    },
    setupOf(id) {
      if (shown?.view !== id || shown.form.is !== "setup") return undefined;
      const { channel, bot } = shown.form;
      return { channel, bot };
    },
    setupWindow(channel, bot) {
      const screen = showing("setup", channel, bot);
      return screen && holdsAMessage(screen.form, channel, bot) ? screen.view : undefined;
    },
    startWindow: (channel, bot) => showing("start", channel, bot)?.view,
    composerOpen: () => false,
    closeComposer: () => {},
    phase(phase) {
      if (!endsPairing(phase)) return;
      end();
      deps.unpaired();
    },
  };
}
