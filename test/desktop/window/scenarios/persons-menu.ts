/**
 * The persons' menu in the real app (persons design, P7), over a data folder of two persons. The phases and the names are said on each
 * person's link process, as the link says them; what each panel tells is read from disk, and the menus from the main window's page and
 * the application menu.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { app, Menu } from "electron";
import type { Running } from "../../../../desktop/main/app.ts";
import { appWindows } from "../app-windows.ts";
import { waitFor } from "../wait.ts";

type Person = ReturnType<Running["persons"]["current"]>;

/** The start of a PNG: enough for a picture that is stored, never drawn. */
const PICTURE = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export default async function (running: Running) {
  const { persons } = running;
  app.focus = () => {};
  const data = app.getPath("userData");
  const folders = { one: data, two: join(data, "persons", "2") };
  const who = (folder: string): unknown => {
    try {
      return JSON.parse(readFileSync(join(folder, "who.json"), "utf8"));
    } catch {
      return null;
    }
  };
  const [one, two] = [...persons.all()] as [Person, Person];
  await Promise.all([one.phased, two.phased]);
  const say = (person: Person, event: string, payload: unknown) =>
    (person as unknown as { linkProcess(): { emit(name: string, message: unknown): void } })
      .linkProcess()
      .emit("message", { is: "event", event, payload });
  // The names are told once: a panel that is still loading would miss them.
  const panel = (person: Person) =>
    waitFor("the panel's load", () => !person.windows.panel().webContents.isLoading());
  await Promise.all([panel(one), panel(two)]);
  const named = (person: Person, name: string, icon?: Uint8Array) => {
    say(person, "link:phase", { is: "paired" });
    say(person, "link:reading", {
      is: "names",
      value: {
        do: "names",
        names: [{ row: "person", target: new Uint8Array(32).fill(7), name, ...(icon && { icon }) }],
      },
    });
  };

  /** What `script` answers in the one main window, once it is truthy. */
  const inMain = async <T>(what: string, script: string): Promise<T> => {
    let answer: unknown;
    await waitFor(what, async () => {
      const mains = appWindows(running).filter(
        (window) => !window.isDestroyed() && window.webContents.getURL() === "app://main/",
      );
      const [main] = mains;
      if (mains.length !== 1 || !main || main.webContents.isLoading()) return false;
      answer = await main.webContents.executeJavaScript(script);
      return Boolean(answer);
    });
    return answer as T;
  };
  const TRIGGER = `document.querySelector(".pd-persons-trigger")`;
  /**
   * The names in the open menu of the person's row, and the checked one, once the menu holds `names` with `checked` checked: a page
   * draws what it is told a moment after it is told.
   */
  const listed = (names: string[], checked: string) =>
    inMain<{ names: string[]; checked: string[] }>(
      `the menu of ${names.join()} with ${checked} checked`,
      `(() => {
        const menu = document.querySelector(".pd-persons");
        if (!menu) return null;
        if (!menu.matches(":popover-open")) ${TRIGGER}?.click();
        const texts = (rows) => [...menu.querySelectorAll(rows)].map((e) => e.textContent);
        const names = texts(".pd-persons-text bdi");
        const checked = texts('[aria-checked="true"] .pd-persons-text bdi');
        return JSON.stringify([names, checked]) === ${JSON.stringify(JSON.stringify([names, [checked]]))}
          && { names, checked };
      })()`,
    );

  const submenu = () =>
    Menu.getApplicationMenu()?.items[0]?.submenu?.items.find((item) => item.label === "Person")
      ?.submenu?.items ?? [];
  const inAppMenu = () => submenu().map((item) => (item.checked ? `✓ ${item.label}` : item.label));
  const press = (label: string) =>
    submenu()
      .find((item) => item.label === label)
      ?.click();

  named(one, "Sam", PICTURE);
  named(two, "Test");
  await waitFor("the first's who.json", () => who(folders.one) !== null);
  await waitFor("the second's who.json", () => who(folders.two) !== null);
  const stored = [who(folders.one), who(folders.two)];
  const first = { menu: await listed(["Sam", "Test"], "Sam"), app: inAppMenu() };

  press("Test");
  await waitFor("the switch", () => persons.current() === two);
  named(two, "Test");
  const second = { menu: await listed(["Sam", "Test"], "Test"), app: inAppMenu() };

  // Their pairing ends: nothing of theirs is shown under the old name, and their screen has the way back.
  say(two, "link:phase", { is: "unpaired" });
  await waitFor("their who.json gone", () => who(folders.two) === null);
  await inMain(
    "the row of the pairing screen by number",
    `document.querySelector(".pd-gate .pd-persons-trigger > bdi")?.textContent === "Person 2"`,
  );
  const unpaired = { app: inAppMenu() };

  press("Add Person…");
  await waitFor("the third", () => persons.current().name === "3");
  const added = await inMain<{ row: string; names: string[] }>(
    "the way back on the new person's first screen",
    `(() => {
      const row = ${TRIGGER};
      if (!row || row.querySelector(":scope > bdi")?.textContent !== "Person 3") return null;
      row.click();
      const menu = document.querySelector(".pd-persons");
      return { row: "Person 3", names: [...menu.querySelectorAll("[data-entry]")]
        .map((e) => e.querySelector(".pd-persons-text bdi")?.textContent) };
    })()`,
  );
  await inMain(
    "the press on Sam",
    `(() => { document.querySelector('.pd-persons [data-person="1"] [data-entry]').click(); return true; })()`,
  );
  await waitFor("the way back", () => persons.current() === one);
  return { stored, first, second, unpaired, added, back: inAppMenu() };
}
