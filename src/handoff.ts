import { confirmAction } from "./confirm";
import { el } from "./dom";
import { LEVEL_LABEL, type Level } from "./protocol";
import { showSheet } from "./shell";

const scope = {
  view: "preview files",
  download: "preview and download files",
  manage: "download files and end this share for everyone",
};

export function showHandoff(level: Level, url: string, rotate: () => void): void {
  const label = LEVEL_LABEL[level];
  const qr = el("div", { class: "qr" }, ["Preparing QR code…"]);
  const feedback = el("small", { role: "status" });
  const share = el("button", { class: "native-share", hidden: !navigator.share }, ["Share link…"]);
  share.onclick = async () => {
    if (!share.isConnected) return;
    try {
      await navigator.share({ url });
    } catch (err) {
      if (!(err instanceof Error && err.name === "AbortError")) {
        feedback.textContent = "Sharing unavailable. Close this window and use Copy link.";
      }
    }
  };
  const reset = confirmAction("Replace link",
    "The old " + label + " link will stop working and disconnect everyone using it. Other links stay active.", rotate);
  reset.classList.add("rotate-link");
  showSheet(label + " link", el("div", {}, [
    qr,
    el("small", { class: level === "manage" ? "manager-scope" : "" }, ["Anyone with this code can " + scope[level] + "."]),
    el("div", { class: "actions" }, [share, reset]),
    feedback,
  ]), "handoff");

  // Encode the entire fragment locally. A closed or replaced sheet must
  // never redisplay an earlier capability when the module finishes loading.
  void import("uqr").then(({ renderSVG }) => {
    if (!qr.isConnected) return;
    let modules = 0;
    const svg = renderSVG(url, {
      border: 4, ecc: "M", pixelSize: 1, whiteColor: "#e7edf2", blackColor: "#090e14",
      onEncoded: ({ size }) => { modules = size; },
    });
    if (!modules) throw new Error("Invalid QR grid");
    const available = Math.min(qr.clientWidth, window.innerHeight * 0.78, 256);
    const side = modules * Math.max(1, Math.floor(available / modules));
    const image = el("img", {
      src: "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svg),
      alt: label + " link QR code", width: side, height: side,
    });
    // Recompute the integer pixel pitch on rotation and while zooming.
    // Browsers without CSS round() keep the initial size and the CSS cap.
    image.style.width = "round(down, min(100%, 78svh, 256px), " + modules + "px)";
    qr.replaceChildren(image);
  }).catch(() => {
    qr.textContent = "Couldn’t make a QR code. Use Copy link.";
  });
}
