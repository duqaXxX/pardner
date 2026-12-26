/**
 * The phone's chooser of files (iPhone composer tools design, section 2): a file input of the page, which iOS
 * answers with its own menu (the photo library, the camera and the Files picker). The chosen files go where
 * a paste's do. It takes no `accept`, so that any file can be chosen.
 */
export function pickFiles(take: (files: readonly File[]) => void): void {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = true;
  input.hidden = true;
  // In the document while the menu is up, so that it is not collected before it answers.
  document.body.append(input);
  input.addEventListener("cancel", () => input.remove());
  input.addEventListener("change", () => {
    input.remove();
    take([...(input.files ?? [])]);
  });
  input.click();
}
