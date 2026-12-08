/**
 * What the sidebar does with what the person asks: the folds, the menus it pops through the host, and what each choice of a menu does,
 * read from the sidebar as it is when the choice is made, not when the menu opened.
 */
import type { Content } from "../../host-interface.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { SidebarSnapshot } from "../shared/reading/sidebar-types.ts";
import { type ActQueue, channelMove, moveStep } from "./model/acts.ts";
import { addMenu, channelMenu, type SectionEdit, sectionMenu } from "./model/menus.ts";
import { type Tree, toggleFold } from "./model/tree.ts";
import type { SidebarProps } from "./sidebar.tsx";

type Form = Extract<Content, { kind: "form" }>["form"];

/** What the sidebar's items and keys ask of it; made once for the sidebar's life. */
export function sidebarCommands({
  props,
  view,
  queue,
  edit,
  askRemoval,
}: {
  /** The props and the readings of the last render. */
  props(): SidebarProps;
  view(): { snapshot: SidebarSnapshot; tree: Tree };
  queue: ActQueue;
  edit(next: SectionEdit): void;
  askRemoval(section: string): void;
}) {
  // Counts the New Section… requests, so that each field has an identity of its own.
  let openings = 0;
  const newSection = (channel?: Hex) =>
    edit({ is: "new", ...(channel !== undefined && { channel }), opening: ++openings });
  const form = (asked: Form) =>
    void props().host.openWindow({ content: { kind: "form", form: asked } });
  const current = () => view().snapshot.arrangement.current;

  function channelChoice(channel: Hex, choice: string) {
    const { snapshot, tree } = view();
    if (choice === "rename") {
      const name = snapshot.names.channels.get(channel);
      form({
        is: "rename",
        what: "channel",
        target: channel,
        ...(name !== undefined && { current: name }),
      });
    } else if (choice === "settings") form({ is: "settings", channel });
    else if (choice === "delete") props().onDelete(channel);
    else if (choice === "new-section") newSection(channel);
    else if (choice === "channels") queue.make(channelMove(channel));
    else if (choice === "move-up" || choice === "move-down") {
      const act = moveStep(tree, channel, choice === "move-up" ? "up" : "down");
      if (act) queue.make(act);
    } else queue.make(channelMove(channel, choice)); // a section's id
  }

  const setFolded = (section: string, folded: boolean) => {
    const now = props().folded;
    if (now.includes(section) !== folded) props().onFold(toggleFold(now, section));
  };

  return {
    choose: (channel: Hex) => props().onChoose(channel),
    setFolded,
    fold: (section: string) => setFolded(section, !props().folded.includes(section)),
    async addMenu() {
      const { host, ready } = props();
      const choice = await host.popMenu({ items: addMenu({ ready, current: current() }) });
      if (choice === "new-channel") form({ is: "create" });
      else if (choice === "new-section") newSection();
    },
    async channelMenu(channel: Hex) {
      const { host, ready, channels } = props();
      const items = channelMenu({
        channel,
        tree: view().tree,
        ready,
        current: current(),
        faulted: channels?.faulted ?? [],
      });
      const choice = await host.popMenu({ items });
      if (choice !== null) channelChoice(channel, choice);
    },
    async sectionMenu(section: string) {
      const choice = await props().host.popMenu({ items: sectionMenu(current()) });
      if (choice === "rename") edit({ is: "rename", section });
      else if (choice === "remove") askRemoval(section);
    },
  };
}
