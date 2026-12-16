/** What the search's page tests share: the page draws two search fields, so no id of one is fixed, and a test asks the page for the ids React made. */
import type { Page } from "./page-driver.ts";

/** The id of the top bar's input, which the focus names. */
export const barInput = (page: Page): Promise<string> =>
  page.eval(`document.querySelector(".pd-bar input[role=combobox]").id`);
