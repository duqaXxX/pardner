/** The Settings window's page (P9 design 4.5). */
import { createRoot } from "react-dom/client";
import "../shared/tokens.css";
import "../shared/fonts.css";
import "../shared/base.css";
import { Settings } from "./settings.tsx";

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
createRoot(root).render(<Settings />);
