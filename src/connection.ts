import { el, fmtSize } from "./dom";
import { icon } from "./icons";
import { LEVEL_LABEL, type Level } from "./protocol";
import { connectionPath } from "./route";
import { showSheet } from "./shell";

export function connectionButton(open: () => void): HTMLButtonElement {
  return el("button", { class: "inspect", onclick: open }, ["Connection", icon("chev-r")]);
}

// Count payload submitted to the channel, never an inferred total from ICE
// stats. A completed send does not establish that the other tab saved a file.
export class Traffic {
  files = 0;
  prefetch = 0;
  control = 0;
  active: { path: string; sent: number; size: number; started: number } | null = null;
}

export function peerReport(name: string, level: Level, pc: RTCPeerConnection, traffic?: Traffic, disconnect?: () => void) {
  const rows = el("dl");
  const field = (label: string, value = "") => {
    const cell = el("dd", {}, [value]);
    rows.append(el("dt", {}, [label]), cell);
    return cell;
  };
  const route = field("Path", "Unknown");
  field("Permission", LEVEL_LABEL[level]);
  const files = traffic && field("File data");
  const prefetch = traffic && field("Prefetch");
  const control = traffic && field("Control data");
  const activity = el("p", { class: "activity", hidden: true });
  const element = el("section", { class: "peerrow" }, [
    el("div", { class: "peer-title" }, [
      name,
      disconnect && el("button", { class: "disconnect", "aria-label": "Disconnect " + name, onclick: disconnect }, ["Disconnect"]),
    ]),
    activity, rows,
  ]);
  let refreshAt = 0;
  let checking = false;
  function refresh(): void {
    const now = performance.now();
    if (!checking && now >= refreshAt) {
      checking = true;
      void connectionPath(pc).then((value) => {
        route.textContent = value;
        checking = false;
        refreshAt = performance.now() + 3000;
      });
    }
    if (!traffic || !files || !prefetch || !control) return;
    files.textContent = fmtSize(traffic.files);
    prefetch.textContent = fmtSize(traffic.prefetch);
    control.textContent = fmtSize(traffic.control);
    const active = traffic.active;
    activity.hidden = !active;
    if (active) {
      const speed = Math.round(active.sent * 1000 / Math.max(1, now - active.started));
      activity.replaceChildren(
        el("span", { class: "ellipsis", title: active.path }, [active.path]),
        fmtSize(active.sent) + " of " + fmtSize(active.size) + " · " + fmtSize(speed) + "/s",
      );
    }
  }
  return { element, refresh };
}

export function showConnection(peers: () => ReturnType<typeof peerReport>[], status?: HTMLElement): void {
  const empty = el("p", {}, ["No one connected yet."]);
  const list = el("div", { class: "peers" });
  const panel = el("div", {}, [
    empty, list,
    el("small", {}, [
      "WebRTC uses DTLS to encrypt files in transit. It doesn’t verify who opened the link.",
    ]),
    status,
  ]);
  showSheet("Connection", panel, "connection");
  // Keep existing controls and keyboard focus intact as other peers come and go.
  function refresh(): void {
    if (!panel.isConnected) return;
    const entries = peers();
    empty.hidden = entries.length > 0;
    const nodes = new Set<Element>(entries.map((entry) => entry.element));
    for (const child of Array.from(list.children)) {
      if (nodes.has(child)) continue;
      if (child.contains(document.activeElement)) {
        panel.closest("dialog")?.querySelector<HTMLButtonElement>(".dialog-head button")?.focus();
      }
      child.remove();
    }
    for (const entry of entries) {
      if (!list.contains(entry.element)) list.append(entry.element);
      entry.refresh();
    }
    window.setTimeout(refresh, 400);
  }
  refresh();
}
