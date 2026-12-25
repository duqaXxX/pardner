/** The root a page's entry draws into (#699). */
import { createRoot, type Root } from "react-dom/client";

/** The page's `#root`, to draw into; a page without one is a defect of the build. */
export function pageRoot(): Root {
  const root = document.getElementById("root");
  if (root === null) throw new Error("the page has no #root element");
  return createRoot(root);
}
