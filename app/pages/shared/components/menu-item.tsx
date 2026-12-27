/**
 * One entry of a menu the page draws, which the menu's arrow keys move among: the entry under the pointer takes the focus, so that
 * the pointer's and the keys' highlight are one, and Tab passes it by.
 */
import type { ComponentProps } from "react";
import "./menu.css";

export function MenuItem({
  className,
  ...props
}: Omit<ComponentProps<"button">, "role"> & {
  role: "menuitem" | "menuitemradio" | "menuitemcheckbox";
}) {
  return (
    <button
      type="button"
      tabIndex={-1}
      onMouseEnter={(event) => event.currentTarget.focus()}
      {...props}
      className={className === undefined ? "pd-menu-item" : `pd-menu-item ${className}`}
    />
  );
}
