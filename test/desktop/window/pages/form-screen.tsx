// A form in a frame that is no window (`app/pages/form/frame.ts`), as a screen of the phone is, on the fake host: leaving it is the
// frame's, which the body records, and a frame with no `fitWindow` takes no window's height.
import "./problems.ts";
import { createRoot } from "react-dom/client";
import { FormFrame } from "../../../../app/pages/form/frame.ts";
import { Rename } from "../../../../app/pages/form/rename.tsx";

const frame: FormFrame = {
  async closeWindow() {
    document.body.dataset.left = "screen";
    return undefined;
  },
};

createRoot(document.getElementById("root") as HTMLElement).render(
  <FormFrame value={frame}>
    <Rename form={{ is: "rename", what: "device", current: "Mac one" }} />
  </FormFrame>,
);
