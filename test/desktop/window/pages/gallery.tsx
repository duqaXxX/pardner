// The test entry of the shared components' gallery: the one screen that shows each component in each
// state. It is built for the tests only; the app's `main` entry does not import it.
import "./problems.ts";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../../../../desktop/pages/shared/tokens.css";
import "../../../../desktop/pages/shared/base.css";
import { GALLERY_HOSTILE } from "./gallery-texts.ts";
import { Gallery } from "./gallery-view.tsx";

const root = document.getElementById("root") as HTMLElement;
flushSync(() => createRoot(root).render(<Gallery hostile={GALLERY_HOSTILE} />));
document.documentElement.dataset.ready = "true";
