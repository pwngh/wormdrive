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
 * In-browser preview for image, audio, and video payloads once a transfer's blob
 * is in hand. The blob is the decrypted, fully-received file held only in memory;
 * nothing here touches the network. We hand the blob to the browser's native
 * <img>/<audio>/<video> decoders via object URLs rather than parsing formats
 * ourselves, so codec coverage tracks whatever the receiver's browser supports.
 */

import { el } from "../dom";
import { ext } from "../manifest";

// Extensions routed to <audio> instead of <video>. Container formats like ogg/m4a
// can hold either stream, so we resolve the ambiguous ones to audio here; anything
// not in this set falls through to <video>, which also handles bare video files.
const AUDIO_EXT = new Set(["mp3", "wav", "ogg", "oga", "m4a", "flac", "aac", "opus"]);

export function renderMedia(
  container: HTMLElement, name: string, kind: "image" | "media", blob: Blob, signal: AbortSignal,
): void {
  signal.throwIfAborted();
  const url = URL.createObjectURL(blob);
  const node = kind === "image"
    ? el("img", { class: "imgview", alt: name })
    : el(AUDIO_EXT.has(ext(name)) ? "audio" : "video", { class: "mediaview", controls: true });
  function release(): void {
    node.onerror = node.onload = null;
    node.removeAttribute("src");
    if (node instanceof HTMLMediaElement) node.load();
    URL.revokeObjectURL(url);
  }
  node.onerror = () => {
    release();
    container.textContent = ext(name) === "svg"
      ? "This SVG could not be displayed as an image. Ask for a PNG export."
      : "Your browser could not display this file.";
  };
  if (node instanceof HTMLImageElement) {
    node.onload = () => {
      if (node.naturalWidth * node.naturalHeight <= 32_000_000) return;
      release();
      container.textContent = "This image is too large to preview. Ask for a smaller copy.";
    };
  }
  signal.addEventListener("abort", release, { once: true });
  node.src = url;
  container.append(node);
}
