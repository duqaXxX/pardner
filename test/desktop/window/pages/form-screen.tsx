// A form drawn as a screen (`app/pages/form/frame.ts`) on the fake host: leaving it is the screen's, which the body records.
import "./problems.ts";
import { createRoot } from "react-dom/client";
import { FormScreen } from "../../../../app/pages/form/frame.ts";
import { host } from "../../../../app/pages/form/host.ts";
import { Rename } from "../../../../app/pages/form/rename.tsx";

const screen: FormScreen = {
  host: {
    ...host,
    async closeWindow() {
      document.body.dataset.left = "screen";
      return undefined;
    },
  },
  device: "iPhone",
  openWorld() {
    throw new Error("no form of this page reads the world");
  },
};

createRoot(document.getElementById("root") as HTMLElement).render(
  <FormScreen.Provider value={screen}>
    <Rename form={{ is: "rename", what: "device", current: "Mac one" }} />
  </FormScreen.Provider>,
);
