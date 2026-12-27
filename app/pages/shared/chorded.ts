/** Whether a key is a chord, Command, Control or Option held: none of a control's own. */
export const chorded = (event: { metaKey: boolean; ctrlKey: boolean; altKey: boolean }): boolean =>
  event.metaKey || event.ctrlKey || event.altKey;
