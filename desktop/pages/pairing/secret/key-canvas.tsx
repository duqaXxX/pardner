/**
 * The recovery key drawn on a canvas, never as text (P9 design 4.3; the frozen app's `SecretDrawView`): one `fillText` of one
 * character for each symbol, groups of four, seven groups a row. So nothing of it can be selected or copied, and the
 * accessibility tree has the canvas's name and no value.
 */
import { useEffect, useRef } from "react";
import { RECOVERY_SYMBOLS } from "../../../recovery-text.ts";
import type { Sheet } from "./sheet-model.ts";

const FONT = '500 22px "JetBrains Mono"';
/** `KeyLayout` of the frozen app's `SecretViews.swift`: its groups, the gap between two, a row's height and its baseline. */
const GROUP = 4;
const GROUPS_PER_ROW = 7;
const GROUP_GAP = 16;
const ROW = 38;
const BASELINE = 26;

function paint(canvas: HTMLCanvasElement, symbols: Uint8Array) {
  const context = canvas.getContext("2d");
  if (!context) return;
  context.font = FONT;
  const advance = context.measureText("0").width;
  const group = GROUP * advance;
  const width = GROUPS_PER_ROW * group + (GROUPS_PER_ROW - 1) * GROUP_GAP;
  const ratio = window.devicePixelRatio;
  canvas.width = Math.ceil(width * ratio);
  canvas.height = ROW * 2 * ratio;
  canvas.style.width = `${canvas.width / ratio}px`;
  // A new size resets the context's state.
  context.scale(ratio, ratio);
  context.font = FONT;
  context.fillStyle = getComputedStyle(canvas).color;
  symbols.forEach((value, i) => {
    const at = Math.floor(i / GROUP);
    context.fillText(
      RECOVERY_SYMBOLS.charAt(value),
      (at % GROUPS_PER_ROW) * (group + GROUP_GAP) + (i % GROUP) * advance,
      Math.floor(at / GROUPS_PER_ROW) * ROW + BASELINE,
    );
  });
}

export function KeyCanvas({ sheet }: { sheet: Sheet }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const draw = () => {
      if (element.isConnected) sheet.withSymbols((symbols) => paint(element, symbols));
    };
    // A canvas draws with whatever font is in, in one colour and at one density: the key waits for its font, and is drawn
    // again when the appearance changes or the window moves to a screen of another density.
    void document.fonts.load(FONT, "0").then(draw, draw);
    const appearance = new MutationObserver(draw);
    appearance.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    // A query holds one density, so each change asks for the next one (MDN, `Window.devicePixelRatio`).
    let density: MediaQueryList;
    const follow = () => {
      density = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      density.addEventListener("change", redraw, { once: true });
    };
    const redraw = () => {
      follow();
      draw();
    };
    follow();
    return () => {
      appearance.disconnect();
      density.removeEventListener("change", redraw);
      element.width = 0; // drops the pixels
    };
  }, [sheet]);
  return (
    <canvas
      ref={canvas}
      className="pd-secret-key"
      role="img"
      aria-label="Recovery key, shown on screen"
    />
  );
}
