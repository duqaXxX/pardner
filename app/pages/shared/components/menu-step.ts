/** Where the arrows, Home and End move the focus in a menu of `count` entries from the one `at`; undefined for any other key. */
export const menuStep = (key: string, at: number, count: number): number | undefined =>
  ({
    ArrowDown: (at + 1) % count,
    ArrowUp: (at - 1 + count) % count,
    Home: 0,
    End: count - 1,
  })[key];
