/** What the Settings window's page tests have in common: the window's opening, a pane, and what its controls say. */
import type { Content } from "../../../desktop/host-interface.ts";
import type { Fixtures } from "../fake-host.ts";
import { PREFS } from "../form/form-page.ts";
import { literal, type Page } from "../window/page-driver.ts";
import { waitFor } from "../window/wait.ts";

export { PREFS };

export type PaneName = NonNullable<Extract<Content, { kind: "settings" }>["pane"]>;

const FIXTURES: Fixtures = {
  prefs: PREFS,
  setPrefs: undefined,
  loginItem: "not-registered",
  notificationAccess: "undecided",
  closeWindow: undefined,
  sync: undefined,
};

/** Loads the Settings window opened on `pane` (none: as `Settings…` opens it), once the pane's header is drawn. */
export async function open(page: Page, pane?: PaneName, fixtures: Fixtures = {}): Promise<void> {
  const content: Content = { kind: "settings", ...(pane && { pane }) };
  await page.load(
    "settings.html",
    { ...FIXTURES, windowContent: content, ...fixtures },
    { kind: "settings", content },
  );
  await shows(page, pane ?? "General");
}

/** Waits until the pane's header says `title`. */
export const shows = (page: Page, title: string) =>
  page.until(`document.querySelector('.pd-pane h2')?.textContent === ${literal(title)}`);

/** The text of every element `selector` names, in order. */
export const texts = (page: Page, selector: string) =>
  page.eval<string[]>(
    `[...document.querySelectorAll(${literal(selector)})].map((e) => e.textContent)`,
  );

/** The page's button that says `text`, as an expression. */
const button = (text: string) =>
  `[...document.querySelectorAll('button')].find((b) => b.textContent === ${literal(text)})`;

/** A real click on the button that says `text`, once there is one. */
export async function press(page: Page, text: string): Promise<void> {
  await page.until(button(text));
  await page.eval(`(() => { ${button(text)}.dataset.pressed = "now"; })()`);
  await page.click("[data-pressed]");
  await page.eval(
    "(() => { document.querySelector('[data-pressed]')?.removeAttribute('data-pressed'); })()",
  );
}

/** Each segmented choice of the pane: its label, the segment chosen (null for none) and whether it is off. */
export const choices = (page: Page) =>
  page.eval<[string, string | null, boolean][]>(
    `[...document.querySelectorAll('[role=radiogroup]')].map((group) => [
      group.ariaLabel,
      group.querySelector('input:checked')?.parentElement.textContent ?? null,
      [...group.querySelectorAll('input')].every((input) => input.disabled),
    ])`,
  );

/** The segment `title` of the choice `label`, as a selector of its radio button. */
export const segment = (label: string, title: string) =>
  `[role=radiogroup][aria-label=${literal(label)}] input[value=${literal(title)}]`;

/** The arguments of each call of `method`, in order. */
export const asked = async (page: Page, method: string) =>
  (await page.calls()).filter((call) => call.method === method).map((call) => call.argument);

/** Waits until `method` was called `times` times. */
export async function called(page: Page, method: string, times = 1): Promise<void> {
  await waitFor(
    `${method} to be called ${times} times`,
    async () => (await asked(page, method)).length >= times,
  );
}
