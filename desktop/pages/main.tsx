import { createRoot } from "react-dom/client";
import { Frame } from "./frame.tsx";
import "./shared/tokens.css";
import "./shared/base.css";

const root = document.getElementById("root");
if (root === null) throw new Error("the page has no #root element");
createRoot(root).render(<Frame />);
