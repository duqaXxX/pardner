/** What the window tests of the Files panel and the repository view do on their page. */
import { hexOf } from "../reading/fixtures.ts";
import type { Page } from "../window/page-driver.ts";

/** `Refresh` pressed (`button`) once the link queues the next request under the message name `name`. */
export async function refresh(page: Page, button: string, name: number): Promise<void> {
  await page.set({ send: { is: "queued", name: hexOf(name, 16) } });
  await page.click(button);
}
