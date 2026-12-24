import { Menu, type MenuItem } from "electron";
import { menuTemplate, withinWindow } from "../../../../desktop/main/system.ts";

/**
 * Builds the native menu the main process would pop (`menuTemplate`, what `electronSystem().popMenu`
 * shows) with Electron's own `Menu`, describes what it holds, and clicks every entry that can be
 * chosen to read which index each one answers. Nothing is popped: a pop waits for a person.
 */
export default function () {
  const clicked: number[] = [];
  const menu = Menu.buildFromTemplate(
    menuTemplate(
      [
        { label: "Rename…", enabled: true },
        {
          label: "Move to Section",
          enabled: true,
          items: [
            { label: "A", enabled: false },
            { label: "New Section…", enabled: true },
          ],
        },
        { label: "Delete", enabled: false },
      ],
      (index) => clicked.push(index),
    ),
  );
  const describe = (item: MenuItem): unknown => ({
    type: item.type,
    label: item.label,
    enabled: item.enabled,
    submenu: item.submenu?.items.map(describe),
  });
  const answered = (items: MenuItem[]) =>
    items.map((item) => {
      clicked.length = 0;
      item.click();
      return [...clicked];
    });
  const leaves = menu.items.flatMap((item) => (item.submenu ? item.submenu.items : [item]));
  // A menu of choices: the chosen one carries the system's check, and an entry that says nothing of it none.
  const choices = Menu.buildFromTemplate(
    menuTemplate(
      [
        { label: "api", enabled: true, checked: false },
        { label: "web", enabled: true, checked: true },
        { label: "Plain", enabled: true },
      ],
      () => {},
    ),
  );
  return {
    checks: choices.items.map(({ type, checked }) => ({ type, checked })),
    // A point inside the window stays, one past its content is brought to the edge.
    clamped: [
      withinWindow({ x: 12, y: 340 }, [248, 600]),
      withinWindow({ x: 100_000, y: 100_000 }, [248, 600]),
      withinWindow({ x: 300, y: 10 }, [248, 600]),
    ],
    shape: menu.items.map(describe),
    // Each leaf answers its own index; a submenu's parent answers none.
    answers: answered(leaves),
    parent: answered(
      menu.items.filter((item) => item.submenu !== undefined && item.submenu !== null),
    ),
    depth: menu.items.map(
      (item) => item.submenu?.items.map((inner) => inner.submenu ?? null) ?? null,
    ),
  };
}
