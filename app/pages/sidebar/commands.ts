/**
 * What the sidebar does with what the person asks: opening and closing a section, the menus it pops through the host, and what each choice of a menu does,
 * read from the sidebar as it is when the choice is made, not when the menu opened.
 */
import type { Content } from "../../host-interface.ts";
import type { Hex } from "../shared/reading/ids.ts";
import type { SidebarSnapshot } from "../shared/reading/sidebar-types.ts";
import type { MenuPoint } from "./keys.ts";
import { type ActQueue, channelMove, type End, moveStep } from "./model/acts.ts";
import { addMenu, channelMenu, MOVE_WORDS, type SectionEdit, sectionMenu } from "./model/menus.ts";
import { type Tree, toggleOpen } from "./model/tree.ts";
import type { SidebarProps } from "./sidebar.tsx";

type Form = Extract<Content, { kind: "form" }>["form"];

/** What the sidebar's items and keys ask of it; made once for the sidebar's life. */
export function sidebarCommands({
  props,
  view,
  queue,
  edit,
  askRemoval,
  keepFocus,
}: {
  /** The props and the readings of the last render. */
  props(): SidebarProps;
  view(): { snapshot: SidebarSnapshot; tree: Tree };
  queue: ActQueue;
  edit(next: SectionEdit): void;
  askRemoval(section: string): void;
  /** Asks that the focus go to the list item `key` (`channel:<id>`) when it is drawn again, if it is lost by then; `undefined` takes the ask back. */
  keepFocus(key: string | undefined): void;
}) {
  // Counts the New Section… requests, so that each field has an identity of its own.
  let openings = 0;
  const newSection = (channel?: Hex) =>
    edit({ is: "new", ...(channel !== undefined && { channel }), opening: ++openings });
  const form = (asked: Form) =>
    void props().host.openWindow({ content: { kind: "form", form: asked } });
  const current = () => view().snapshot.arrangement.current;

  /** `then` is told the end of the move the choice makes, if it makes one. */
  function channelChoice(channel: Hex, choice: string, then?: (end: End) => void) {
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
    else if (choice === MOVE_WORDS.channels) queue.make(channelMove(channel), then);
    else if (choice === MOVE_WORDS.up || choice === MOVE_WORDS.down) {
      const act = moveStep(tree, channel, choice === MOVE_WORDS.up ? "up" : "down");
      if (act) queue.make(act, then);
    } else queue.make(channelMove(channel, choice), then); // a section's id
  }

  /** Whether the choice of a channel's menu puts the channel in another place: Move Up, Move Down, Channels or a section's id. */
  const isMove = (choice: string) =>
    Object.values<string>(MOVE_WORDS).includes(choice) ||
    view().tree.sections.some((group) => group.id === choice);

  const setFolded = (section: string, folded: boolean) => {
    const now = props().open;
    if (now.includes(section) === folded) props().onOpen(toggleOpen(now, section));
  };

  return {
    choose: (channel: Hex) => props().onChoose(channel),
    setFolded,
    fold: (section: string) => setFolded(section, props().open.includes(section)),
    async addMenu(at?: MenuPoint) {
      const { host, ready } = props();
      const choice = await host.popMenu({
        items: addMenu({ ready, current: current() }),
        ...(at && { at }),
      });
      if (choice === "new-channel") form({ is: "create" });
      else if (choice === "new-section") newSection();
    },
    async channelMenu(channel: Hex, at?: MenuPoint) {
      const { host, ready, channels } = props();
      const items = channelMenu({
        channel,
        tree: view().tree,
        ready,
        current: current(),
        faulted: channels?.faulted ?? [],
      });
      const choice = await host.popMenu({ items, ...(at && { at }) });
      if (choice === null) return;
      // A row the keyboard moved is drawn again in its new place, which takes the focus from it: it is given back there, unless the move
      // is refused, which leaves the row where it was.
      if (!at || !isMove(choice)) return channelChoice(channel, choice);
      keepFocus(`channel:${channel}`);
      channelChoice(channel, choice, (end) => {
        if (end.is === "made") return;
        keepFocus(undefined);
        if (end.sentence !== undefined) queue.show(end.sentence);
      });
    },
    async sectionMenu(section: string, at?: MenuPoint) {
      const choice = await props().host.popMenu({
        items: sectionMenu(current()),
        ...(at && { at }),
      });
      if (choice === "rename") edit({ is: "rename", section });
      else if (choice === "remove") askRemoval(section);
    },
  };
}
