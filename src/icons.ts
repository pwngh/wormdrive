/**
 * @pwngh/wormdrive
 *
 * Copyright (c) Preston Neal
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE.md file in the root directory of this source tree.
 *
 * @license MIT
 */

/**
 * Inline SVG icon set — hand-drawn 24×24 stroke paths, no dependencies.
 *
 * Paths are inlined as plain strings and built into <svg> at runtime rather than
 * pulled from an icon library or sprite sheet: it keeps the bundle free of a font/
 * image dependency and lets every icon inherit `currentColor`, so a single CSS rule
 * recolors them. Styled via CSS (`svg.icon` + size/color classes); stroke is currentColor.
 */

import type { FileKind } from "./protocol";

// The dog-eared page body and its folded corner, hoisted out so the plain `file`
// and the lined `file-lines` icons share one outline instead of re-typing the
// (error-prone) path data twice.
const FILE_OUTLINE = "M13 2.5H6.8a1.3 1.3 0 0 0-1.3 1.3v16.4a1.3 1.3 0 0 0 1.3 1.3h10.4a1.3 1.3 0 0 0 1.3-1.3V8Z";
const FILE_CORNER = "M13 2.5V8h5.5";

// Name -> ordered list of `d` strings. Each icon is one or more stroked paths drawn
// in sequence; `satisfies` pins the value shape without widening the key union, so
// `IconName` below stays exactly the set of names defined here.
const PATHS = {
  folder: ["m3.4 18.6-1.8-12A2.7 2.7 0 0 1 4.3 3.5h3.2c2.3 0 2.5 2.24 4.8 2.24h6.08c1.61 0 2.48 1.1 2.68 2.6l.19 1.5M3.55 17.43l2.61-5.12a3.96 3.96 0 0 1 3.56-2.18h11.1c1.68 0 2.22 1.05 1.58 2.5l-2.51 5.63a3.64 3.64 0 0 1-3.38 2.24H5.43c-1.62 0-2.57-1.23-1.88-3.07Z"],
  copy: ["M8.7 4.6a3.13 3.13 0 0 1 3.46-2.23l6.44.54a3.22 3.22 0 0 1 3 3.48l-.54 6.4a3.43 3.43 0 0 1-1.61 2.65M2.7 10.36c-.15-2.18 1.1-3.6 3.26-3.78l5.19-.41c.95-.08 1.58.15 2.37.8l2.44 2.05c.71.6 1 1.25 1.08 2.2l.5 6.04a3.42 3.42 0 0 1-3.16 3.81l-7.33.61a3.42 3.42 0 0 1-3.78-3.19ZM11.17 6.42l.17 2.04a2.15 2.15 0 0 0 2.43 2.04l2.82-.23"],
  play: ["M6.5 6.1c0-1.2 1.14-1.9 2.17-1.3l10.07 5.92c1.03.61 1.03 1.96 0 2.56L8.67 19.2c-1.03.6-2.17-.1-2.17-1.3Z"],
  pause: ["M8.2 4.7v14.6M15.8 4.7v14.6"],
  frames: ["M3 8V5a1.7 1.7 0 0 1 1.7-1.7H8M16 3.3h3.3A1.7 1.7 0 0 1 21 5v3M3 16v3a1.7 1.7 0 0 0 1.7 1.7H8M16 20.7h3.3A1.7 1.7 0 0 0 21 19v-3"],
  pen: ["M4 15 16 3l5 5-12 12-6 1zM13 6l5 5"],
  menu: ["M2.7 6.3a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0-7.2 0ZM14.1 6.3a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0-7.2 0ZM2.7 17.7a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0-7.2 0ZM14.1 17.7a3.6 3.6 0 1 0 7.2 0a3.6 3.6 0 1 0-7.2 0Z"],
  plus: ["M12 4v16M4 12h16"],
  arrow: ["M4 12h16m-6-6 6 6-6 6"],
  "chev-d": ["M7 10l5 5 5-5"],
  check: ["M5 12l4 4L19 6"],
  download: ["M12 3v13m-5-5 5 5 5-5M4 16v4h16v-4"],
  file: [FILE_OUTLINE, FILE_CORNER],
  "file-lines": [FILE_OUTLINE, FILE_CORNER, "M9 13.5h6", "M9 17h4"],
  code: ["m8.5 9-3.3 3 3.3 3", "m15.5 9 3.3 3-3.3 3"],
  grid: [
    "M4.5 6A1.5 1.5 0 0 1 6 4.5h12A1.5 1.5 0 0 1 19.5 6v12a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18Z",
    "M4.5 9.75h15",
    "M4.5 14.25h15",
    "M11 4.5v15",
  ],
  image: [
    "M4.5 6A1.5 1.5 0 0 1 6 4.5h12A1.5 1.5 0 0 1 19.5 6v12a1.5 1.5 0 0 1-1.5 1.5H6A1.5 1.5 0 0 1 4.5 18Z",
    "M10.2 9.2a1.3 1.3 0 1 1-2.6 0 1.3 1.3 0 0 1 2.6 0Z",
    "m5.5 17.5 4.2-5 3.2 3.6 2.4-2.8 3.6 4.2",
  ],
  x: ["m6.5 6.5 11 11", "m17.5 6.5-11 11"],
  "chev-l": ["M14.5 6.5 9 12l5.5 5.5"],
  "chev-r": ["M9.5 6.5 15 12l-5.5 5.5"],
  search: ["m15.9 15.9 5.1 5.1", "M10.6 17.2a6.6 6.6 0 1 1 0-13.2 6.6 6.6 0 0 1 0 13.2Z"],
  trash: [
    "M4.5 6.5h15",
    "M9 6.5V5a1.5 1.5 0 0 1 1.5-1.5h3A1.5 1.5 0 0 1 15 5v1.5",
    "m6.5 6.5.9 12.6a1.5 1.5 0 0 0 1.5 1.4h6.2a1.5 1.5 0 0 0 1.5-1.4l.9-12.6",
    "M10 10.5v6",
    "M14 10.5v6",
  ],
} satisfies Record<string, string[]>;

export type IconName = keyof typeof PATHS;

const SVG_NS = "http://www.w3.org/2000/svg";

/**
 * Build a fresh <svg> element for the named icon.
 *
 * Created via `createElementNS` with the explicit SVG namespace — `createElement`
 * would yield an inert HTML element that browsers won't render as a vector. A new
 * node is returned per call (no caching/cloning) so callers can append the same icon
 * in multiple places without sharing a live DOM node. `aria-hidden` is set because
 * every icon here is decorative and sits next to a text label.
 */
export function icon(name: IconName, cls = "ic"): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", `icon ${cls} icon-${name}`);
  svg.setAttribute("aria-hidden", "true");
  for (const d of PATHS[name]) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

// Maps every `FileKind` (plus the synthetic "dir") to a glyph. Deliberately many-to-one:
// pdf/doc/text all reuse `file-lines` since we don't ship distinct format glyphs, and
// color (via `.icon-<kind>`) carries the per-kind distinction instead of shape. Keyed by
// the full union so adding a `FileKind` is a compile error until it's given an icon.
const KIND_ICON: Record<FileKind | "dir", IconName> = {
  dir: "folder",
  text: "file-lines",
  code: "code",
  pdf: "file-lines",
  sheet: "grid",
  doc: "file-lines",
  image: "image",
  media: "play",
  other: "file",
};

/** Colored file-type icon for table rows; color comes from `.icon-<kind>`. */
export function kindIcon(kind: FileKind | "dir"): SVGSVGElement {
  return icon(KIND_ICON[kind], `fic icon-${kind}`);
}

// A 20-unit grid keeps the finder squares and small modules on whole pixels.
export function qrMark(): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", "20");
  svg.setAttribute("height", "20");
  svg.setAttribute("aria-hidden", "true");
  for (const [x, y] of [[2, 2], [13, 2], [2, 13]] as const) {
    const rect = document.createElementNS(SVG_NS, "rect");
    rect.setAttribute("x", String(x));
    rect.setAttribute("y", String(y));
    rect.setAttribute("width", "5");
    rect.setAttribute("height", "5");
    rect.setAttribute("rx", ".75");
    rect.setAttribute("fill", "none");
    rect.setAttribute("stroke", "currentColor");
    rect.setAttribute("stroke-width", "2");
    svg.append(rect);
  }
  const modules = document.createElementNS(SVG_NS, "path");
  modules.setAttribute("d", "M12 12h3v3h-3zM17 12h2v4h-2zM12 17h4v2h-4zM17 17h2v2h-2z");
  modules.setAttribute("fill", "currentColor");
  svg.append(modules);
  return svg;
}
