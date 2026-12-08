/** What the sidebar's model tests start from: plain snapshot values of the reading model's types, and the ids of the Swift tests. */
import type { Hex } from "../../../desktop/pages/shared/reading/ids.ts";
import type {
  Section,
  SidebarChannel,
} from "../../../desktop/pages/shared/reading/sidebar-types.ts";

/** A channel's id: one byte, 32 times (Swift's `id(_:)`). */
export const channel = (byte: number): Hex => byte.toString(16).padStart(2, "0").repeat(32);

/** A section's id: 16 bytes, as the protocol makes it. */
export const section = (byte: number): string => byte.toString(16).padStart(2, "0").repeat(16);

/** The held channels as the source hands them out: by id, none waiting. */
export const held = (...bytes: number[]): SidebarChannel[] =>
  bytes
    .map(channel)
    .sort()
    .map((id) => ({ id, waiting: 0 }));

/** Sections in the content's order: each one's id byte, name, channel bytes and parent's id byte. */
export const layout = (
  ...rows: [byte: number, name: string, channels: number[], parent?: number][]
): Section[] =>
  rows.map(([byte, name, channels, parent]) => ({
    id: section(byte),
    name,
    channels: channels.map(channel),
    ...(parent !== undefined && { parent: section(parent) }),
  }));
