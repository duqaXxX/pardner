import { BrowserWindow } from "electron";
import type { Content, Events, Json } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { fromHex } from "../../../../src/protocol/bytes.ts";
import { DEVICES } from "../../form/form-page.ts";
import { waitFor } from "../wait.ts";

/**
 * A name typed in the Profile pane and in `Edit bot`, and the window closed as its red button closes it
 * (P9 design 4.5, "Commit on close"): what the link's process was sent. The link's events are told as the
 * link tells them.
 */
export default async function (running: Running) {
  const main = running.window;
  await main.webContents.executeJavaScript(
    "window.phases = []; host.onPhase((phase) => window.phases.push(phase.is)); true",
  );
  main.webContents.emit("did-finish-load");
  await waitFor("the link's first phase", async () =>
    ((await main.webContents.executeJavaScript("window.phases")) as string[]).some(
      (is) => is !== "starting",
    ),
  );
  const link = running.linkProcess() as unknown as {
    postMessage(message: { is: string; channel?: string; argument?: unknown }): void;
    emit(name: "message", message: unknown): void;
  };
  const sent: unknown[] = [];
  const post = link.postMessage.bind(link);
  link.postMessage = (message) => {
    if (message.channel === "profile:set" || message.channel === "bots:set-note")
      sent.push({ channel: message.channel, argument: message.argument });
    post(message);
  };
  const says = <E extends keyof Events>(event: E, payload: Events[E]) =>
    link.emit("message", { is: "event", event, payload });
  says("link:phase", { is: "paired" });

  const BOT = "02".repeat(32);
  /** Opens the window of `content`, tells it what its page needs, types in `selector` and closes it. */
  async function typeAndClose(content: Content, selector: string, tell: () => void) {
    const had = new Set(BrowserWindow.getAllWindows());
    await running.windows.open(content);
    const window = BrowserWindow.getAllWindows().find((other) => !had.has(other));
    if (window === undefined) throw new Error("no window");
    const field = `document.querySelector(${JSON.stringify(selector)})`;
    const page = (script: string) => window.webContents.executeJavaScript(script);
    await waitFor("the page", () => page("document.querySelector('h1, h2') !== null"));
    // The page asked the link, as it started, to say its readings again, and the readings of the answer open with a `reset`: asking once more and
    // waiting for it keeps that reset from emptying what is told next.
    await page("host.sync().then(() => true)");
    tell();
    await waitFor("the field", () => page(`${field}?.disabled === false`)).catch(async (error) => {
      throw new Error(`${error.message}: ${await page("document.body.innerText")}`);
    });
    await page(
      // A block, not a function, around the `const`: CodeQL reads text built around a function as code to sanitize.
      `{ const input = ${field};
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "At close");
        input.dispatchEvent(new InputEvent("input", { bubbles: true })); }`,
    );
    await waitFor("the typed name", () => page(`${field}.value === "At close"`));
    const before = sent.length;
    window.close();
    await waitFor("the window to close", () => window.isDestroyed());
    await waitFor("the call of the closed window", () => sent.length > before);
  }

  await typeAndClose({ kind: "settings", pane: "Profile" }, "input[aria-label='Your name']", () =>
    says("link:reading", {
      is: "profile-write",
      value: { do: "profile-write", current: true, behind: false, base: true, notApplied: false },
    }),
  );
  const [self] = DEVICES.rows;
  if (self === undefined) throw new Error("no row");
  await typeAndClose(
    { kind: "form", form: { is: "edit-bot", bot: BOT } },
    "input[aria-label='Display name']",
    () => {
      says("link:devices", {
        ...DEVICES,
        rows: [self, { ...self, id: BOT, kind: "bot", isThisMac: false }],
      });
      // The form waits for the bot's profile: here one of a bot that takes no card.
      says("link:reading", {
        is: "profile",
        value: {
          do: "profile",
          bot: fromHex(BOT),
          profile: { name: "mini", models: [] },
        } as unknown as Json,
      });
    },
  );
  return { sent };
}
