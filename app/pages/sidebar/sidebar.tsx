/**
 * The main window's sidebar: the sections and the
 * channels with their waiting counts and unread dots, and the foot. It reads the reading model through a `SidebarSource` and takes the rest from its
 * owner: the link's states, the open sections and the chosen channel are the shell's, and what the person asks goes back to it or to the host.
 * The open name field, the pending removal, the acts in flight and a drag (`drag.ts`) are its own, and go with it. Every name reaches the page as a React child or an attribute's value, isolated from the direction of its neighbours.
 */
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ChannelsState, HostApi, PersonRow } from "../../host-interface.ts";
import { type PersonsHost, PersonsMenu } from "../persons/menu.tsx";
import { Avatar } from "../shared/avatar.tsx";
import { Button } from "../shared/components/button.tsx";
import { Dialog } from "../shared/components/dialog.tsx";
import { Tooltip } from "../shared/components/tooltip.tsx";
import { Gear, Person, PlusBold } from "../shared/icons.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import type { SidebarSource } from "../shared/reading/sidebar-types.ts";
import { refusedItems } from "../shared/refused.ts";
import { arrangementLine } from "../shared/sentences.ts";
import { sidebarCommands } from "./commands.ts";
import { useRowDrag } from "./drag.ts";
import { menuPoint, useListKeys } from "./keys.ts";
import { actQueue } from "./model/acts.ts";
import type { Light } from "./model/light.ts";
import { afterDone, keptEdit, liveEdit, type SectionEdit } from "./model/menus.ts";
import {
  channelsSpaced,
  comingOf,
  countsOf,
  creatingLine,
  holdsComing,
  holdsUnread,
  homeOf,
  refusalLine,
  rowName,
  showsEmptyRow,
  treeOf,
  visibleSections,
  waitingSum,
  withAbove,
} from "./model/tree.ts";
import { NameField } from "./name-field.tsx";
import { ChannelItem, EmptyRow, indent, SectionItem } from "./rows.tsx";
import "./sidebar.css";

export interface SidebarProps {
  source: SidebarSource;
  host: Pick<HostApi, "arrange" | "openWindow" | "acknowledgeUndelivered"> & PersonsHost;
  /** Every person of the app, as `persons:changed` last said: the menu of the person's row. */
  persons: readonly PersonRow[];
  /** The device list is read: `link:devices` has rows. */
  ready: boolean;
  /** The connection light, as `link:light` last said. */
  light: Light;
  /** What `link:channels` last said, none before it spoke. */
  channels?: Pick<ChannelsState, "creating" | "refusal" | "undelivered">;
  /** The sections open in this window; every other one is closed. */
  open: readonly string[];
  onOpen(open: string[]): void;
  /** The channel on screen, none while the board or the `Repositories` page is. */
  chosen?: Hex;
  onChoose(channel: Hex): void;
  /**
   * The channel the person, or what opened the window, put on screen: its row is brought into view. None on the board or the page,
   * under the start cover, and for the channel that stands in while none is picked.
   */
  picked?: Hex;
  /** The channels with a reply not read, none when absent. */
  unread?: ReadonlySet<Hex>;
  /** `Delete Channel…`: the owner asks before anything is deleted. */
  onDelete(channel: Hex): void;
  /** The `Sessions` entry, above the sections. */
  board?: ReactNode;
  /** The `Repositories` entry, under it. */
  repositories?: ReactNode;
  /** The usage boxes, above the person's row. */
  foot?: ReactNode;
  /** The app's version, always at the foot's bottom right, and whether some part has an update, which Settings, About starts. */
  version?: { app?: string; update: boolean };
}

/** The sidebar, as high and as wide as what holds it. */
export function Sidebar(props: SidebarProps) {
  const { source, host, ready, light, channels, open, chosen, picked, unread } = props;
  const { board, repositories, foot, version } = props;
  // Called on the source, never detached: a class source reads `this`.
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source]);
  const snapshot = useSyncExternalStore(subscribe, () => source.get());
  const { names, arrangement, personName } = snapshot;
  const tree = useMemo(
    () => treeOf(snapshot.channels, arrangement.sections),
    [snapshot.channels, arrangement.sections],
  );
  const counts = useMemo(() => countsOf(snapshot.channels), [snapshot.channels]);
  const coming = useMemo(() => comingOf(snapshot.channels), [snapshot.channels]);
  const visible = visibleSections(tree, open);
  const line = arrangementLine(arrangement, "sections", light);
  const creating = creatingLine(channels?.creating, snapshot.channels);
  const refusal = refusalLine(channels?.refusal);
  const home = picked === undefined ? undefined : homeOf(tree, picked)?.id;
  // The picked channel and the section it sits in: what is opened and scrolled to once. None while that cannot be told (the channel is
  // not held, as after a link that starts over, or is in no section while the sections are still to be read), so that it is not taken
  // for a channel coming on screen when it can be told again.
  const place =
    picked !== undefined &&
    snapshot.channels.some((channel) => channel.id === picked) &&
    (home !== undefined || arrangement.current)
      ? `${picked}/${home ?? ""}`
      : undefined;

  // What the handlers read: the props and the readings of the last render, behind objects that never change. `view` is written while
  // rendering, since a field that goes asks it before the commit's effects run.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const view = useRef({ snapshot, tree, visible });
  view.current = { snapshot, tree, visible };

  // The sections the person made and has not seen yet: an act names no id, so each is known by its name among the sections that were not
  // there when it was asked.
  const asked = useRef<{ name: string; known: ReadonlySet<string> }[]>([]);
  // The channels the person moved into another section here, until the move is drawn. A move made on another Mac is in none.
  const moved = useRef<{ channel: Hex; section: string }[]>([]);
  // A section was asked open for what has just arrived, which is drawn in the render after this one.
  const opening = useRef(false);
  const openedFor = useRef<string>(undefined);
  const scrolledTo = useRef<string>(undefined);
  const [queue] = useState(() =>
    actQueue({
      arrange: async (argument) => {
        const { act } = argument;
        let forget: () => void;
        if (act.is === "new") {
          const made = {
            name: act.name,
            known: new Set(view.current.tree.sections.map((group) => group.id)),
          };
          asked.current.push(made);
          forget = () => {
            asked.current = asked.current.filter((one) => one !== made);
          };
        } else if (
          act.is === "move-channel" &&
          act.section !== undefined &&
          homeOf(view.current.tree, act.channel)?.id !== act.section
        ) {
          const move = { channel: act.channel, section: act.section };
          moved.current.push(move);
          forget = () => {
            moved.current = moved.current.filter((one) => one !== move);
          };
        } else return latest.current.host.arrange(argument);
        // Noted before the call: the section, or the move, can arrive ahead of the call's answer.
        let queued = false;
        try {
          const sent = await latest.current.host.arrange(argument);
          queued = sent.is === "queued";
          return sent;
        } finally {
          if (!queued) forget();
        }
      },
      current: () => latest.current.source.get().arrangement.current,
    }),
  );
  const problem = useSyncExternalStore(queue.subscribe, queue.problem);
  // A name, a section or a channel's deletion the relay refused for good is back as it was, and is said once (messages design 10).
  const undelivered = channels?.undelivered;
  useEffect(() => {
    for (const { channel, name, sentence } of refusedItems(undelivered, [
      "channel-name",
      "sidebar",
      "channel-deletion",
    ])) {
      queue.show(sentence);
      void host.acknowledgeUndelivered({ channel, names: [name] }).catch(() => {});
    }
  }, [undelivered, queue, host]);
  // A section made here opens as it arrives, and so does the section a channel was moved into here, with those above it: before the frame
  // that would draw it closed. So do the sections of the channel on screen, however it was chosen, when it comes on screen or changes
  // section; one folded by hand after that stays folded. One effect, so that no opening is computed over another not yet drawn.
  useLayoutEffect(() => {
    const comesOn = place !== undefined && openedFor.current !== place;
    if (picked === undefined || comesOn) openedFor.current = place;
    if (!comesOn && asked.current.length === 0 && moved.current.length === 0) return;
    const arrived: string[] = [];
    asked.current = asked.current.filter((made) => {
      const found = tree.sections.find(
        (group) =>
          group.name === made.name && !made.known.has(group.id) && !arrived.includes(group.id),
      );
      if (found) arrived.push(found.id);
      return !found;
    });
    const wanted = new Set(arrived);
    moved.current = moved.current.filter((move) => {
      if (homeOf(tree, move.channel)?.id !== move.section) return true;
      for (const id of withAbove(tree, move.section)) wanted.add(id);
      return false;
    });
    if (comesOn && home !== undefined) for (const id of withAbove(tree, home)) wanted.add(id);
    const closed = [...wanted].filter((id) => !latest.current.open.includes(id));
    if (closed.length === 0) return;
    opening.current = true;
    latest.current.onOpen([...latest.current.open, ...closed]);
  }, [tree, home, place, picked]);

  const [edit, setEditState] = useState<SectionEdit>();
  const editRef = useRef<SectionEdit>(undefined);
  const [setEdit] = useState(() => (next: SectionEdit | undefined) => {
    editRef.current = next;
    setEditState(next);
  });
  const [removing, setRemoving] = useState<string>();
  const refocus = useRef<string>(undefined);
  const [actions] = useState(() =>
    sidebarCommands({
      props: () => latest.current,
      view: () => view.current,
      queue,
      edit: setEdit,
      askRemoval: setRemoving,
      keepFocus: (key) => {
        refocus.current = key;
      },
    }),
  );
  const keys = useListKeys(actions);
  // The row of the channel on screen is brought into view once, in the first render that draws it.
  useLayoutEffect(() => {
    if (picked === undefined) scrolledTo.current = undefined;
    if (place === undefined || scrolledTo.current === place) return;
    const row = keys.ref.current?.querySelector(`[data-channel="${picked}"]`);
    if (!row) return;
    row.scrollIntoView({ block: "nearest" });
    scrolledTo.current = place;
  });
  const drag = useRowDrag(
    keys.ref,
    () => ({
      tree: view.current.tree,
      open: latest.current.open,
      current: view.current.snapshot.arrangement.current,
    }),
    queue.make,
  );

  // A rename of a section no longer shown closes, and so does the question of a removal; neither comes back with the section.
  const shownEdit = keptEdit(edit, visible);
  const removed = visible.find((group) => group.id === removing);
  useLayoutEffect(() => {
    if (edit !== undefined && shownEdit === undefined) setEdit(undefined);
    if (removing !== undefined && removed === undefined) setRemoving(undefined);
  });

  // What the focus is given back to once the item `key` stands again: after a field ended by Return or Esc, its section or the list; after a
  // move chosen from the keyboard, the moved row, which is drawn again where it went. It waits while the focus is still on that item or on
  // its `…` (the move has not reached the page), and is dropped when the focus is elsewhere or a press says the person went on. In the
  // render where a section was asked open the row is not drawn yet, so it waits for the next.
  useLayoutEffect(() => {
    if (opening.current) {
      opening.current = false;
      return;
    }
    const key = refocus.current;
    if (key === undefined || editRef.current !== undefined) return;
    const on = document.activeElement;
    if (on === document.body) {
      refocus.current = undefined;
      keys.focus(key);
    } else if (
      !(
        on instanceof HTMLElement &&
        on.closest("[data-row]")?.querySelector<HTMLElement>("[data-nav]")?.dataset.nav === key
      )
    )
      refocus.current = undefined;
  });
  useEffect(() => {
    const dropped = () => {
      refocus.current = undefined;
    };
    document.addEventListener("pointerdown", dropped, true);
    return () => document.removeEventListener("pointerdown", dropped, true);
  }, []);

  const nameField = (field: SectionEdit, start: string) => {
    const live = () => liveEdit(field, editRef.current, view.current.visible);
    return (
      <NameField
        key={field.is === "new" ? `new-${field.opening}` : field.section}
        edit={field}
        start={start}
        current={arrangement.current}
        queue={queue}
        live={live}
        onDone={(byKey) => {
          if (byKey && live())
            refocus.current = field.is === "new" ? "" : `section:${field.section}`;
          setEdit(afterDone(field, editRef.current));
        }}
      />
    );
  };

  const channelItem = (id: Hex, depth: number) => (
    <ChannelItem
      key={id}
      id={id}
      name={rowName(names.channels, id)}
      chosen={chosen === id}
      waiting={counts.get(id) ?? 0}
      counting={coming.has(id)}
      unread={unread?.has(id) ?? false}
      depth={depth}
      actions={actions}
    />
  );

  return (
    <div className="pd-side" data-ground="side">
      {/* biome-ignore lint/a11y/noStaticElementInteractions: the list's keys move among its buttons, and its press starts their drag */}
      <div
        className="pd-side-list scroll"
        ref={keys.ref}
        onFocus={keys.onFocus}
        onKeyDown={keys.onKeyDown}
        onPointerDown={drag.pointerDown}
        onScroll={drag.refresh}
      >
        {board && <div data-row>{board}</div>}
        {repositories && <div data-row>{repositories}</div>}
        {line !== undefined && <p className="pd-side-line">{line}</p>}
        {problem !== undefined && <p className="pd-side-line pd-side-problem">{problem}</p>}
        {shownEdit?.is === "new" && nameField(shownEdit, "")}
        {visible.map((group) => {
          const isFolded = !open.includes(group.id);
          return (
            <div
              className={group.depth > 0 ? "pd-side-block pd-side-nested" : "pd-side-block"}
              key={group.id}
            >
              {shownEdit?.is === "rename" && shownEdit.section === group.id ? (
                <div style={indent(group.depth)}>{nameField(shownEdit, group.name)}</div>
              ) : (
                <SectionItem
                  id={group.id}
                  name={group.name}
                  depth={group.depth}
                  folded={isFolded}
                  waiting={isFolded ? waitingSum(tree, group.id, counts) : undefined}
                  counting={isFolded && holdsComing(tree, group.id, coming)}
                  unread={isFolded && unread !== undefined && holdsUnread(tree, group.id, unread)}
                  actions={actions}
                />
              )}
              {!isFolded && group.channels.map((id) => channelItem(id, group.depth + 1))}
              {!isFolded && showsEmptyRow(tree, group) && (
                <EmptyRow section={group.id} depth={group.depth + 1} />
              )}
            </div>
          );
        })}
        <div
          className={
            channelsSpaced(tree, shownEdit?.is === "new")
              ? "pd-side-block pd-side-channels pd-side-spaced"
              : "pd-side-block pd-side-channels"
          }
        >
          <div className="pd-side-head">
            <span className="pd-side-title-channels">{"Channels".toUpperCase()}</span>
            <Tooltip text="New channel or section">
              <Button
                kind="icon"
                aria-label="New channel or section"
                aria-haspopup="menu"
                disabled={!ready && !arrangement.current}
                onClick={(event) =>
                  void actions.addMenu(
                    event.detail === 0 ? menuPoint(event.currentTarget) : undefined,
                  )
                }
              >
                <PlusBold />
              </Button>
            </Tooltip>
          </div>
          {creating !== undefined && <p className="pd-side-creating">{creating}</p>}
          {refusal !== undefined && <p className="pd-side-line pd-side-refusal">{refusal}</p>}
          {tree.rest.map((id) => channelItem(id, 0))}
        </div>
      </div>
      <div className="pd-side-foot">
        {foot}
        <div className="pd-side-user">
          <PersonsMenu
            rows={props.persons}
            host={host}
            label="Persons and profile"
            className="pd-side-profile"
            onProfile={() =>
              void host.openWindow({ content: { kind: "settings", pane: "Profile" } })
            }
          >
            <Avatar
              name={personName ?? ""}
              pictures={snapshot.personIcon && [snapshot.personIcon]}
              size={28}
              symbol={personName === undefined ? <Person /> : undefined}
            />
            <bdi
              className={
                personName === undefined
                  ? "pd-side-person pd-side-unnamed pd-one-line"
                  : "pd-side-person pd-one-line"
              }
            >
              {personName ?? "Set your name"}
            </bdi>
          </PersonsMenu>
          <Tooltip text="Settings…">
            <Button
              kind="icon"
              aria-label="Settings…"
              onClick={() =>
                void host.openWindow({ content: { kind: "settings", pane: "General" } })
              }
            >
              <Gear />
            </Button>
          </Tooltip>
        </div>
        {version && (
          <div className="pd-side-version">
            {version.update && (
              <button
                type="button"
                className="pd-side-update"
                aria-label="Update: open About in Settings"
                onClick={() =>
                  void host.openWindow({ content: { kind: "settings", pane: "About" } })
                }
              >
                <span className="pd-side-update-dot" aria-hidden="true" />
                Update
              </button>
            )}
            <span className="pd-one-line" data-value="app-version">
              {version.app ?? ""}
            </span>
          </div>
        )}
      </div>
      <Dialog
        open={removed !== undefined}
        role="alertdialog"
        destructive
        title={
          <>
            Remove section “<bdi>{removed?.name}</bdi>”?
          </>
        }
        confirmLabel="Remove"
        onConfirm={() => {
          if (removed) queue.make({ is: "remove", section: removed.id });
          setRemoving(undefined);
        }}
        onCancel={() => setRemoving(undefined)}
      >
        Its channels go to Channels, and its sections move up one level.
      </Dialog>
    </div>
  );
}
