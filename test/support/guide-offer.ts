/** What `/guide` is told when the agent and the chat declare every capability, as Claude and the memory chat do. */
import type { GuideOffer } from "../../src/core/guide.ts";

export const EVERYTHING_OFFERED: GuideOffer = {
  folderTrust: true,
  bypass: true,
  plan: true,
  modelWord: "model",
  effortWord: "effort",
  advisorWord: "advisor",
  commands: true,
  questions: true,
  backgroundTasks: true,
  sessionListing: true,
  loadedContext: true,
  forks: true,
  fileUpload: true,
  filePicker: true,
  fileLimit: 1 << 20,
  diff: true,
  rewind: true,
  next: true,
  threadTags: true,
  threadPins: true,
  threadDelete: true,
  channelClean: true,
  shell: true,
  updates: true,
};
