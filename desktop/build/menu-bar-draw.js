/**
 * The page's half of `menu-bar-images.ts`, which loads it into its window: the canvas is the page's,
 * and the main process has none. It answers the PNG of one drawing, as base64. The mascot is
 * 18 points square, the logo's bubble and hat cropped to the 54 units that hold them, with the
 * hat's outline, its band, the eyes and the mouth cut out; the dot of 7 points stands 3 to its right.
 * With a `turn` the dot is an arc in its place: 270 degrees, its gap at the top at no turn, as the
 * panel's arc, turned that part of a full turn clockwise.
 */
function draw(spec, paths, scale) {
  const side = 18;
  // A layer of its own, so that a dimmed mascot is composited whole and its cut-outs stay clear.
  const mascot = new OffscreenCanvas(side * scale, side * scale);
  const ctx = mascot.getContext("2d");
  ctx.scale((side * scale) / 54, (side * scale) / 54);
  ctx.translate(-3, -7);
  ctx.fillStyle = spec.ink;
  ctx.strokeStyle = spec.ink;
  ctx.fill(new Path2D(paths.bubble));
  const oval = (x, y, rx, ry) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, 2 * Math.PI);
    ctx.fill();
  };
  // rotate(-14 27 29) translate(4.6 -3.3) scale(0.7), as the logo's hat.
  ctx.save();
  ctx.translate(27, 29);
  ctx.rotate((-14 * Math.PI) / 180);
  ctx.translate(-27 + 4.6, -29 - 3.3);
  ctx.scale(0.7, 0.7);
  const hat = new Path2D(paths.hat);
  ctx.fill(hat);
  ctx.globalCompositeOperation = "destination-out";
  ctx.lineWidth = 4;
  ctx.lineJoin = "round";
  ctx.stroke(hat);
  ctx.stroke(new Path2D(paths.band));
  ctx.restore();
  ctx.globalCompositeOperation = "destination-out";
  if (spec.face === "closed") {
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    for (const [x0, xc, x1, y0, yc] of [
      [23, 26, 29, 39.5, 42.2],
      [35, 38, 41, 39.5, 42.2],
      [28, 32, 36, 46, 48.6],
    ] ) {
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.quadraticCurveTo(xc, yc, x1, y0);
      ctx.stroke();
    }
  } else if (spec.face === "dots") {
    for (const x of [23.5, 32, 40.5]) oval(x, 42, 3.4, 3.4);
  } else {
    for (const x of [26, 38]) oval(x, 39, 3.4, 3.4);
    oval(32, 47, 2.8, 3.2);
  }

  const width = side + (spec.dot === undefined ? 0 : 3 + 7);
  const image = new OffscreenCanvas(width * scale, side * scale);
  const out = image.getContext("2d");
  out.globalAlpha = spec.dimmed ? 0.4 : 1;
  out.drawImage(mascot, 0, 0);
  if (spec.dot !== undefined) {
    out.globalAlpha = 1;
    out.scale(scale, scale);
    out.fillStyle = spec.dot;
    out.strokeStyle = spec.dot;
    out.lineWidth = 1.5;
    out.beginPath();
    if (spec.turn === undefined) {
      out.ellipse(side + 3 + 3.5, side / 2, 3.5, 3.5, 0, 0, 2 * Math.PI);
      out.fill();
    } else {
      const from = (spec.turn - 1 / 8) * 2 * Math.PI;
      // The radius is to the middle of the line: the arc is as wide as the dot.
      out.arc(side + 3 + 3.5, side / 2, 3.5 - out.lineWidth / 2, from, from + 1.5 * Math.PI);
      out.stroke();
    }
  }
  return image.convertToBlob({ type: "image/png" }).then(
    (blob) =>
      new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
        reader.readAsDataURL(blob);
      }),
  );
}
