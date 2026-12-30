/** What `/guide` is told when the agent and the chat declare every capability, as Claude and the memory chat do. */
import type { GuideOffer } from "../../src/core/guide.ts";

export const EVERYTHING_OFFERED: GuideOffer = {
  folderTrust: true,
  bypass: true,
  plan: true,
  modelWord: "model",
  effortWord: "effort",
  commands: true,
  questions: true,
  backgroundTasks: true,
  sessionListing: true,
  loadedContext: true,
  fileUpload: true,
  fileLimit: 1 << 20,
  shell: true,
  updates: true,
};
