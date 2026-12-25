import { existsSync } from "node:fs";
import type { Held, Phase } from "../../../../app/host-interface.ts";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";
import { CONTENT, ID, opening } from "../contents.ts";
import { draftOf, typed } from "../drafts.ts";
import { pageOf } from "../thread-views.ts";
import { waitFor } from "../wait.ts";

const HELD: Held = {
  bytes: new Uint8Array([104, 105]),
  name: "a b.txt",
  sender: "Mini",
  markName: "Mini",
  isBot: true,
  line: "/srv/a b.txt",
  read: "2 bytes",
};

/**
 * What the end of a pairing does to the open windows. The phases are told as the link's process tells them, so they take the product's
 * own path (`link-client.ts` to `followingPhases`); the system's Quick Look panel is replaced by a recorder.
 */
export default async function (running: Running) {
  const previewed: string[] = [];
  // For each close asked of the panel: whether the window was still there to close it.
  const unpreviewed: boolean[] = [];
  const all = () => appWindows(running).filter((window) => !window.isDestroyed());
  running.system.previewFile = (_id, path) => void previewed.push(path);
  running.system.closePreview = (id) =>
    void unpreviewed.push(all().some((window) => window.webContents.id === id));

  const main = running.window;
  const page = (script: string) => main.webContents.executeJavaScript(script);
  await page("window.phases = []; host.onPhase((phase) => window.phases.push(phase.is)); true");
  main.webContents.emit("did-finish-load");
  // The link says its own phase once at its launch: nothing is told before it, or it would come after.
  await waitFor("the link's first phase", async () =>
    ((await page("window.phases")) as string[]).some((is) => is !== "starting"),
  );
  const says = (payload: Phase) =>
    running.linkProcess()?.emit("message", { is: "event", event: "link:phase", payload });

  const open = async (script: string) => {
    const had = new Set(all());
    await page(`${script}.then(() => true)`);
    return all().filter((window) => !had.has(window));
  };
  const ask = (kind: keyof typeof CONTENT) => open(opening(CONTENT[kind]));
  const kinds = () =>
    all()
      .map((window) => new URL(pageOf(window).getURL()).host)
      .sort();

  says({ is: "paired" });
  const [file] = await ask("file");
  if (file === undefined) return { error: "no file window" };
  const fileId = file.webContents.id;
  for (const kind of ["table", "reply", "issue", "composer", "settings", "thread"] as const)
    await ask(kind);
  // The one form window is a bot's first set-up.
  const SETUP = { kind: "form", form: { is: "setup", channel: ID, bot: ID, mode: "first" } };
  const askSetupForm = () => open(`host.openWindow(${JSON.stringify({ content: SETUP })})`);
  const [form] = await askSetupForm();
  await file.webContents.executeJavaScript(
    'host.previewFile({ name: "b.pdf", bytes: new Uint8Array([104]) }).then(() => true)',
  );
  const [preview = ""] = previewed;

  // The link starting again ends no pairing.
  says({ is: "starting" });
  says({ is: "paired" });
  const kept = { windows: kinds(), preview: existsSync(preview), unpreviewed: unpreviewed.length };

  // The composer's message is held by the set-up that has started, after the link's start, which drops the drafts.
  const drafted = async () => {
    const { text, held = false } = await draftOf(main);
    return { text, held };
  };
  await typed(main, "do it", ID);
  await form?.webContents.executeJavaScript('host.setupStep({ step: "started" }).then(() => true)');

  // A fault that Retry answers ends none either, but Settings goes.
  says({ is: "fault", kind: "failed", advice: "Retry." });
  await waitFor("Settings to close", () => !kinds().includes("settings"));
  const faulted = { windows: kinds(), draft: await drafted() };
  const asked = [(await ask("settings")).length];
  says({ is: "starting" });
  asked.push((await ask("settings")).length);
  says({ is: "paired" });
  asked.push((await ask("settings")).length);

  says({ is: "removed" });
  await waitFor("the file window to end", () => file.isDestroyed());
  // The form's page ends on a turn after its window.
  await waitFor("the form to end", () => !kinds().includes("form"));
  const removed = {
    windows: kinds(),
    held: running.windows.takeHeld(fileId),
    preview: existsSync(preview),
    unpreviewed: [...unpreviewed],
    draft: await drafted(),
  };

  // An ask that a page sent before it heard of the end.
  const late = {
    file: (await ask("file")).length,
    table: (await ask("table")).length,
    reply: (await ask("reply")).length,
    issue: (await ask("issue")).length,
    settings: (await ask("settings")).length,
    form: (await askSetupForm()).length,
    thread: (await ask("thread")).length,
  };

  says({ is: "paired" });
  const again = {
    file: (await ask("file")).length,
    table: (await ask("table")).length,
    reply: (await ask("reply")).length,
    issue: (await ask("issue")).length,
    settings: (await ask("settings")).length,
    form: (await askSetupForm()).length,
    thread: (await ask("thread")).length,
  };

  // The pairing ends while a file's window still loads.
  for (const window of all()) if (new URL(pageOf(window).getURL()).host === "file") window.close();
  await waitFor("the file window to close", () => !kinds().includes("file"));
  const loading = running.windows.open(CONTENT.file as (typeof CONTENT)[string], HELD);
  says({ is: "unpaired" });
  const settled = await Promise.race([
    loading.then(
      () => true,
      () => true,
    ),
    new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 30_000)),
  ]);
  return { kept, faulted, asked, removed, late, again, loading: { settled, windows: kinds() } };
}
