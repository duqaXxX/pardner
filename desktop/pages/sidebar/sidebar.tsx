/**
 * The main window's sidebar: the header with the connection's dot, the sections and the
 * channels with their waiting counts, and the foot. It reads the reading model through a `SidebarSource` and takes the rest from its
 * owner: the link's states, the folds and the chosen channel are the shell's, and what the person asks goes back to it or to the host.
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
import type { ChannelsState, HostApi } from "../../host-interface.ts";
import { Avatar } from "../shared/avatar.tsx";
import { Button } from "../shared/components/button.tsx";
import { Dialog } from "../shared/components/dialog.tsx";
import { Tooltip } from "../shared/components/tooltip.tsx";
import { Logo } from "../shared/logo.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import type { SidebarSource } from "../shared/reading/sidebar-types.ts";
import { sidebarCommands } from "./commands.ts";
import { useRowDrag } from "./drag.ts";
import { Gear, Person, Plus } from "./icons.tsx";
import { menuPoint, useListKeys } from "./keys.ts";
import { actQueue } from "./model/acts.ts";
import { type Light, lightColour, lightWord } from "./model/light.ts";
import { afterDone, keptEdit, liveEdit, type SectionEdit } from "./model/menus.ts";
import {
  channelsSpaced,
  countsOf,
  creatingLine,
  refusalLine,
  rowName,
  sectionsLine,
  showsEmptyRow,
  treeOf,
  visibleSections,
  waitingSum,
} from "./model/tree.ts";
import { NameField } from "./name-field.tsx";
import { ChannelItem, EmptyRow, indent, SectionItem } from "./rows.tsx";
import "./sidebar.css";

export interface SidebarProps {
  source: SidebarSource;
  host: Pick<HostApi, "arrange" | "popMenu" | "openWindow">;
  light: Light;
  /** The device list is read: `link:devices` has rows. */
  ready: boolean;
  /** What `link:channels` last said, none before it spoke. */
  channels?: Pick<ChannelsState, "creating" | "refusal" | "faulted">;
  /** The sections folded on this Mac. */
  folded: readonly string[];
  onFold(folded: string[]): void;
  /** The channel on screen, none while the board is. */
  chosen?: Hex;
  onChoose(channel: Hex): void;
  /** `Delete Channel…`: the owner asks before anything is deleted. */
  onDelete(channel: Hex): void;
  /** The `Sessions` entry, above the sections. */
  board?: ReactNode;
  /** The usage boxes, above the person's row. */
  foot?: ReactNode;
  /** The app's version, always at the foot's bottom right, and whether some part has an update, which Settings, About starts. */
  version?: { app?: string; update: boolean };
  /** Why the app and the relay cannot work together (`updateBlock({ is: "link" })`), said with the light's word. */
  warning?: string;
}

function Header({ light, warning }: { light: Light; warning: string | undefined }) {
  const word = lightWord(light);
  const said = warning === undefined ? word : `${word}. ${warning}`;
  return (
    <header className="pd-side-header">
      <Logo size={32} bubble="var(--color-side-brand)" cut="var(--color-side)" />
      <span className="pd-side-title">Pardner</span>
      <Tooltip text={said}>
        <span
          className="pd-side-dot"
          role="img"
          aria-label={said}
          style={{ background: `var(${lightColour(light)})` }}
        />
      </Tooltip>
    </header>
  );
}

/** The sidebar, as high and as wide as what holds it. */
export function Sidebar(props: SidebarProps) {
  const { source, host, light, ready, channels, folded, chosen, board, foot, version, warning } =
    props;
  // Called on the source, never detached: a class source reads `this`.
  const subscribe = useCallback((listener: () => void) => source.subscribe(listener), [source]);
  const snapshot = useSyncExternalStore(subscribe, () => source.get());
  const { names, arrangement, personName } = snapshot;
  const tree = useMemo(
    () => treeOf(snapshot.channels, arrangement.sections),
    [snapshot.channels, arrangement.sections],
  );
  const counts = useMemo(() => countsOf(snapshot.channels), [snapshot.channels]);
  const visible = visibleSections(tree, folded);
  const line = sectionsLine(arrangement);
  const creating = creatingLine(channels?.creating, snapshot.channels);
  const refusal = refusalLine(channels?.refusal);

  // What the handlers read: the props and the readings of the last render, behind objects that never change. `view` is written while
  // rendering, since a field that goes asks it before the commit's effects run.
  const latest = useRef(props);
  useLayoutEffect(() => {
    latest.current = props;
  });
  const view = useRef({ snapshot, tree, visible });
  view.current = { snapshot, tree, visible };

  const [queue] = useState(() =>
    actQueue({
      arrange: (argument) => latest.current.host.arrange(argument),
      current: () => latest.current.source.get().arrangement.current,
    }),
  );
  const problem = useSyncExternalStore(queue.subscribe, queue.problem);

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
  const drag = useRowDrag(
    keys.ref,
    () => ({
      tree: view.current.tree,
      folded: latest.current.folded,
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
  // its `…` (the move has not reached the page), and is dropped when the focus is elsewhere or a press says the person went on.
  useLayoutEffect(() => {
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
      depth={depth}
      actions={actions}
    />
  );

  return (
    <div className="pd-side" data-ground="side">
      <Header light={light} warning={warning} />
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
        {line !== undefined && <p className="pd-side-line">{line}</p>}
        {problem !== undefined && <p className="pd-side-line pd-side-problem">{problem}</p>}
        {shownEdit?.is === "new" && nameField(shownEdit, "")}
        {visible.map((group) => {
          const isFolded = folded.includes(group.id);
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
                <Plus />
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
          <button
            type="button"
            className="pd-side-profile"
            aria-label="Your profile"
            onClick={() => void host.openWindow({ content: { kind: "settings", pane: "Profile" } })}
          >
            <Avatar
              name={personName ?? ""}
              pictures={snapshot.personIcon && [snapshot.personIcon]}
              size={28}
              symbol={personName === undefined ? <Person /> : undefined}
            />
            <bdi
              className={
                personName === undefined ? "pd-side-person pd-side-unnamed" : "pd-side-person"
              }
            >
              {personName ?? "Set your name"}
            </bdi>
          </button>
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
            <span data-value="app-version">{version.app ?? ""}</span>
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
