/**
 * The channel's header (`ChannelHeader.swift`): `#name` on one line and the `…` menu of the channel's acts, popped through the host. The
 * Files and GitHub buttons come with their panels (P8).
 */
import { useSyncExternalStore } from "react";
import type { HostApi } from "../../host-interface.ts";
import { Button } from "../shared/components/button.tsx";
import type { Hex } from "../shared/reading/ids.ts";
import { bareChannelName } from "../shared/reading/naming.ts";
import type { SidebarSource } from "../shared/reading/sidebar-types.ts";
import { headerMenu } from "../sidebar/model/menus.ts";
import "./header.css";

export function ChannelHeader({
  channel,
  source,
  host,
  ready,
  faulted,
  onDelete,
}: {
  channel: Hex;
  source: SidebarSource;
  host: Pick<HostApi, "popMenu" | "openWindow">;
  /** The device list is read. */
  ready: boolean;
  faulted: boolean;
  /** `Delete Channel…`: the owner asks before anything is deleted. */
  onDelete(channel: Hex): void;
}) {
  const name = useSyncExternalStore(source.subscribe, () => bareChannelName(channel, source.get()));
  const actions = async () => {
    const choice = await host.popMenu({ items: headerMenu({ ready, faulted }) });
    if (choice === "delete") onDelete(channel);
    if (choice !== "rename") return;
    // The name as it is when the choice is made, not when the menu opened.
    const current = source.get().names.channels.get(channel);
    void host.openWindow({
      content: {
        kind: "form",
        form: {
          is: "rename",
          what: "channel",
          target: channel,
          ...(current !== undefined && { current }),
        },
      },
    });
  };
  return (
    <div className="pd-channel-header">
      <h1>
        #<bdi>{name}</bdi>
      </h1>
      <Button
        kind="icon"
        aria-label="Channel actions"
        aria-haspopup="menu"
        onClick={() => void actions()}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <circle cx="3" cy="8" r="1.4" />
          <circle cx="8" cy="8" r="1.4" />
          <circle cx="13" cy="8" r="1.4" />
        </svg>
      </Button>
    </div>
  );
}
