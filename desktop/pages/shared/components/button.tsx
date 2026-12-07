import type { ButtonHTMLAttributes, Ref } from "react";
import "./button.css";

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className"> {
  kind?: "plain" | "icon" | "prominent";
  ref?: Ref<HTMLButtonElement>;
}

/** A button of the app's looks: plain, a 30 point icon button (give it an `aria-label`: it has no text) or the prominent one. */
export function Button({ kind = "plain", type = "button", ...rest }: ButtonProps) {
  return <button type={type} className={`pd-button pd-button-${kind}`} {...rest} />;
}
