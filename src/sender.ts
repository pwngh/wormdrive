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

// Sender: stage files in this tab, mint the three permission links, and act
// as the file server for connected peers over WebRTC data channels. All
// permission and destruction decisions are made (and enforced) here.

import { connectionButton, peerReport, showConnection, Traffic } from "./connection";
import { confirmAction } from "./confirm";
import { copyText, el, flash, fmtSize, randomId, safeEqual } from "./dom";
import { warpBurst, isPaused } from "./fx/blackhole";
import { showHandoff } from "./handoff";
import { icon, qrMark } from "./icons";
import { closeMenu, iconButton, sessionActions, showSheet } from "./shell";
import { classify, toManifest } from "./manifest";
import {
  CHUNK_SIZE,
  FLOW_STALL_MS,
  LEVELS,
  LEVEL_BLURB,
  LEVEL_LABEL,
  HANDSHAKE_MS,
  MAX_MANIFEST_ENTRIES,
  SNAPSHOT_LIMIT,
  entryBytes,
  creditExhausted,
  levelAllows,
  permissionDenial,
  snapshotFrames,
  type Level,
  type ReceiverToSender,
  type SenderToReceiver,
} from "./protocol";
import { offerPeer, waitForWritable, type Peer } from "./rtc";
import { wakeControl } from "./wake";
import { availableName, sampleFiles } from "./sample";
import { Signal } from "./signaling";

// Per-transfer credit state, live only while serving a file (see the flow-control
// note in protocol.ts). `id` ties acks to the active transfer; fields are inline.
interface Flow {
  id: number;
  sent: number;
  cancelled?: boolean;
  acked: number; // bytes the receiver reports having consumed for the active transfer
  waiter: (() => void) | null; // wakes serveFile when a fresh ack may free credit
}

// Per-peer connection state. `dc` is null until the data channel opens, `level`
// is null until the peer presents a valid token in its `hello` — both gates are
// checked before serving anything. `busy` enforces one transfer at a time per
// peer so a single channel can't fan out concurrent slices and starve its own
// backpressure window.
interface PeerCtx {
  id: string;
  peer: Peer;
  dc: RTCDataChannel | null;
  level: Level | null;
  busy: boolean;
  traffic: Traffic;
  report?: ReturnType<typeof peerReport>;
  // Whether this receiver advertised ack-based flow control in its `hello`.
  flowControl: boolean;
  pages: boolean;
  handshake?: number;
  // Per-transfer credit state while serving a file; null between transfers.
  flow: Flow | null;
}

// A file the user has queued, paired with its share-relative path. `path` is the
// manifest key (folder structure preserved); `file` is the live File handle we
// slice from on demand — nothing is read into memory until a peer asks for it.
interface Staged {
  path: string;
  file: File;
}

// Timings (ms).
const DENY_DROP_MS = 250; // let the "deny" frame flush before closing the peer
const COUNTDOWN_TICK_MS = 1000; // self-destruct countdown refresh cadence

/**
 * Mount the sender UI into `root` and own the entire share lifecycle: staging
 * files, opening the share (minting one token per permission level), serving
 * file bytes over WebRTC data channels, and destroying everything on demand or
 * on self-destruct.
 *
 * Everything lives inside this closure on purpose. The share's secrets — the
 * three tokens and the staged File handles — never leave the sender tab, so
 * there is no module-level state to leak across tabs or to accidentally persist;
 * a teardown that drops the closure's references is a complete wipe. Permission
 * and destruction are enforced here (not at the relay), because the relay only
 * forwards opaque signaling and never sees a token or a file.
 */
export function mountSender(root: HTMLElement): void {
  // ----- state -------------------------------------------------------------
  const staged = new Map<string, File>();
  const revisions = new Map<string, number>();
  let revision = 0;
  const snapshot = () => toManifest(staged).map((entry) => ({ ...entry, rev: revisions.get(entry.path) }));
  const peers = new Map<string, PeerCtx>();
  let signal: Signal | null = null;
  let shareId = "";
  let tokens: Record<Level, string> | null = null;
  let live = false;
  let sample = false;
  let blank: Document | null = null;
  let sampleFallback = false;
  let openingTimer = 0;
  let destructAt = 0;
  let destructTimer = 0;
  let countdownTimer = 0;

  // ----- skeleton ----------------------------------------------------------
  // role="alert" => implicit aria-live=assertive: errors/warnings are announced.
  const notice = el("p", { class: "notice", hidden: true, role: "alert" });
  let shareName = "Shared files";
  const destructSelect = el("select", { id: "self-destruct", "aria-label": "End share after" }, []);
  for (const [label, minutes] of [
    ["No timer", 0],
    ["5 minutes", 5],
    ["30 minutes", 30],
    ["1 hour", 60],
    ["6 hours", 360],
  ] as const) {
    destructSelect.append(el("option", { value: String(minutes) }, [label]));
  }

  const fileInput = el("input", { type: "file", multiple: true, hidden: true });
  const dirInput = el("input", { type: "file", hidden: true });
  dirInput.setAttribute("webkitdirectory", "");

  const prompt = el("span", { class: "dropzone-title" }, ["Drop files here"]);
  const dropZone = el("button", {
    class: "dropzone aperture", "aria-label": "Add files to the share", onclick: () => fileInput.click(),
  }, [el("span", {}, [icon("plus"), prompt])]);
  const choose = el("button", { class: "primary", onclick: () => fileInput.click() }, [icon("plus"), "Choose files"]);
  const choices = el("div", { class: "choices actions" }, [
    choose,
    el("button", { class: "quiet", onclick: () => dirInput.click() }, [icon("folder"), "Choose folder"]),
  ]);

  const stagedTable = el("div", { class: "filetable" });
  const totalLine = el("span", { class: "total" });
  const openButton = el("button", { class: "primary open-share", disabled: true }, ["Start sharing", icon("arrow")]);

  let collection = 0;
  let collecting = 0;
  const pageSize = 100;
  let page = 0;
  const previousPage = el("button", { class: "btn small" }, ["Previous"]);
  const nextPage = el("button", { class: "btn small" }, ["Next"]);
  const range = el("span", { class: "mono dim", role: "status", tabindex: "-1" });
  const pager = el("nav", { class: "staged-pages", "aria-label": "File pages" }, [previousPage, range, nextPage]);
  function goToPage(index: number): void {
    const control = index > page ? nextPage : previousPage;
    page = index;
    renderStaged();
    stagedTable.scrollTop = 0;
    (control.disabled ? range : control).focus();
  }
  // Holding Enter on Remove must not delete the next row when focus moves.
  stagedTable.addEventListener("keydown", (event) => {
    if (event.repeat && event.key === "Enter") event.preventDefault();
  });
  previousPage.onclick = () => goToPage(page - 1);
  nextPage.onclick = () => goToPage(page + 1);
  const clearButton = el("button", { class: "clear-files" }, ["Clear files"]);
  clearButton.addEventListener("click", () => {
    if (signal || live) return;
    closeMenu();
    collection++;
    collecting = 0;
    staged.clear();
    revisions.clear();
    shareName = "Shared files";
    notice.hidden = true;
    renderStaged();
    choose.focus();
  });
  const stageName = el("h2");
  const rename = iconButton("pen", "Rename share", () => {
    const edit = el("input", {
      id: "share-name", class: "nameinput", maxlength: "80", value: shareName, "aria-label": "Share name",
    });
    const form = el("form", {}, [edit, el("div", { class: "actions" }, [
      el("button", { class: "primary", type: "submit" }, ["Save name"]),
    ])]);
    form.onsubmit = (e) => {
      e.preventDefault();
      if (live || signal) return;
      shareName = edit.value.trim() || "Shared files";
      stageName.textContent = shareName;
      closeMenu();
    };
    showSheet("Share name", form);
    edit.select();
  }, "rename");
  const addFiles = el("button", { class: "add", onclick: () => fileInput.click() }, [icon("plus"), "Add files"]);
  const addFolder = el("button", { onclick: () => { closeMenu(); dirInput.click(); } }, ["Add folder"]);
  const timer = el("label", { class: "timer quiet" }, [destructSelect, icon("chev-d")]);
  const done = el("button", { class: "primary done-files", hidden: true }, ["Done"]);
  const controls = el("div", { class: "actions" }, [openButton, timer, done]);
  const stagePanel = el("section", { class: "stage", hidden: true }, [
    el("div", { class: "title" }, [stageName, rename]),
    el("div", { class: "summary" }, [totalLine, addFiles]),
    stagedTable, pager, controls,
  ]);

  const linksBox = el("div", { class: "share" });
  let peerNumber = 0;
  const statusLine = el("p", { class: "status-detail", "aria-live": "polite" });
  const wake = wakeControl(showNotice);
  const destroyButton = confirmAction("End share", "The link will close for everyone. Saved files stay on their devices.", () => {
    destroyShare("Share ended.");
  });
  const liveName = el("h2", { class: "live-name" });
  const clock = el("span");
  const filesButton = el("button", { class: "manage files-toggle", "aria-expanded": "false" });
  filesButton.onclick = () => {
    filesButton.setAttribute("aria-expanded", "true");
    updateStage();
    (sample ? done : addFiles).focus();
  };
  done.onclick = () => {
    filesButton.setAttribute("aria-expanded", "false");
    updateStage();
    filesButton.focus();
  };
  const connection = () => showConnection(
    () => [...peers.values()].flatMap((ctx) => ctx.level && ctx.report ? [ctx.report] : []),
    statusLine,
  );
  const detailsButton = connectionButton(connection);
  const meter = el("button", { class: "meter", "aria-label": "Connection details", onclick: connection });
  const livePanel = el("section", { class: "live-panel", hidden: true }, [
    el("div", { class: "status" }, [el("b"), "Live", clock]),
    liveName, filesButton, linksBox,
  ]);

  const demo = el("button", { class: "demo", onclick: startSample }, ["Try a sample share", icon("chev-r")]);
  const home = el("section", { class: "home" }, [
    el("h1", { class: "wordmark" }, ["Your tab", el("br"), "is the ", el("em", {}, ["drive."])]),
    el("p", { class: "intro" }, ["Share files until you close this tab."]),
    choices,
  ]);
  root.append(home, fileInput, dirInput, stagePanel, livePanel, notice);
  document.getElementById("center")!.append(dropZone, meter);

  function updateStage(): void {
    const idle = !live && staged.size === 0;
    const showLive = live && filesButton.getAttribute("aria-expanded") !== "true";
    const pageName = showLive ? "live" : idle ? "home" : "stage";
    root.dataset.phase = live ? "live" : idle ? "idle" : "staged";
    document.body.dataset.page = pageName;
    home.hidden = dropZone.hidden = !idle;
    meter.hidden = livePanel.hidden = !showLive;
    stagePanel.hidden = idle || showLive;
    clearButton.disabled = rename.disabled = destructSelect.disabled = !!signal;
    openButton.hidden = timer.hidden = rename.hidden = live;
    done.hidden = !live;
    stageName.textContent = stageName.title = shareName;
    addFiles.hidden = sample;
    if (sample) sessionActions(...(live ? [detailsButton, wake.button, destroyButton] : []));
    else if (live) sessionActions(addFolder, detailsButton, wake.button, destroyButton);
    else if (!idle) sessionActions(addFolder, clearButton);
    else sessionActions(demo);
  }
  updateStage();

  // ----- staging -----------------------------------------------------------
  function addStaged(items: Staged[]): void {
    if (items.length === 0) return;
    notice.hidden = true;
    let dropped = 0;
    const replaced = new Set<string>();
    const sizes = new Map(snapshot().map((entry) => [entry.path, entryBytes(entry)]));
    let bytes = 0;
    for (const size of sizes.values()) bytes += size;
    for (const { path, file } of items) {
      const clean = path.replace(/^\/+/, "");
      // Mirror the receiver's manifest path-shape validation (sanitizeManifest in
      // protocol.ts) so an honest folder doesn't build a manifest the receiver
      // rejects and disconnects on. The receiver caps path length at 1024 and
      // rejects backslashes and control bytes, so a single offending entry would
      // void the whole manifest there; skip it here too rather than serve a share
      // that dies.
      if (
        clean.length === 0 ||
        clean.length > 1024 ||
        clean.includes("\\") ||
        // eslint-disable-next-line no-control-regex
        /[\x00-\x1f\x7f]/.test(clean) ||
        clean.split("/").some((seg) => seg === "" || seg === "..")
      )
        continue;
      if (!staged.has(clean) && staged.size >= MAX_MANIFEST_ENTRIES) {
        dropped += 1;
        continue;
      }
      const size = entryBytes({ path: clean, kind: classify(clean), size: file.size, rev: revision + 1 });
      const next = bytes - (sizes.get(clean) ?? 0) + size;
      if (next > SNAPSHOT_LIMIT) {
        dropped++;
        continue;
      }
      sizes.set(clean, size);
      bytes = next;
      if (staged.has(clean)) replaced.add(clean);
      staged.set(clean, file);
      revisions.set(clean, ++revision);
    }
    if (dropped > 0) {
      showNotice(`${dropped} files skipped. Keep the list under ${MAX_MANIFEST_ENTRIES} files and 4 MiB of metadata.`);
    }
    const first = items[0];
    if (!signal && first && shareName === "Shared files") {
      const top = first.path.split("/")[0];
      if (top && first.path.includes("/")) shareName = top.slice(0, 80);
    }
    renderStaged();
    if (live) broadcastManifest(replaced);
  }

  function removeStaged(path: string): void {
    const oldPage = page;
    const position = [...stagedTable.querySelectorAll(".rowdel")].indexOf(document.activeElement as HTMLElement);
    staged.delete(path);
    revisions.delete(path);
    renderStaged();
    if (live) broadcastManifest();
    if (position >= 0) {
      const buttons = stagedTable.querySelectorAll<HTMLButtonElement>(".rowdel");
      (buttons[page < oldPage ? buttons.length - 1 : Math.min(position, buttons.length - 1)] ?? (live ? addFiles : choose)).focus();
    }
  }

  function renderStaged(): void {
    stagedTable.replaceChildren();
    updateStage();
    pager.hidden = staged.size <= pageSize;
    if (staged.size === 0) {
      page = 0;
      totalLine.textContent = "No files";
      filesButton.replaceChildren("Add files", icon("chev-r"));
      openButton.disabled = true;
      return;
    }
    const manifest = toManifest(staged);
    const total = manifest.reduce((sum, entry) => sum + entry.size, 0);
    // Retain just one page, including after moving past the last full page
    // or removing the last file on a partial page.
    page = Math.min(page, Math.floor((manifest.length - 1) / pageSize));
    const start = page * pageSize;
    const end = Math.min(start + pageSize, manifest.length);
    previousPage.disabled = start === 0;
    nextPage.disabled = end === manifest.length;
    range.textContent = `${start + 1}–${end} of ${manifest.length}`;
    for (const entry of manifest.slice(start, end)) {
      stagedTable.append(
        el("div", { class: "file filerow" }, [
          el("span", { class: "name path ellipsis", title: entry.path }, [entry.path]),
          el("span", { class: "size" }, [fmtSize(entry.size)]),
          sample ? null : el(
            "button",
            {
              class: "mini rowdel",
              title: `Remove ${entry.path}`,
              "aria-label": `Remove ${entry.path}`,
              onclick: () => removeStaged(entry.path),
            },
            [icon("x")],
          ),
        ]),
      );
    }
    totalLine.textContent = `${manifest.length} file${manifest.length === 1 ? "" : "s"} · ${fmtSize(total)}`;
    filesButton.replaceChildren(totalLine.textContent, icon("chev-r"));
    openButton.disabled = live || signal !== null || collecting > 0;
  }

  window.addEventListener("paste", (event) => {
    if (signal || live || sample || event.defaultPrevented || document.querySelector("dialog[open]") ||
        document.body.classList.contains("clean") ||
        (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable]"))) return;
    const data = event.clipboardData;
    if (!data) return;
    const files = Array.from(data.files);
    if (!files.length) {
      const text = data.getData("text/plain");
      if (!text) return;
      files.push(new File([text], "Snippet.txt", { type: "text/plain" }));
    }
    event.preventDefault();
    const names = new Set(staged.keys());
    addStaged(files.map((file) => ({ file, path: availableName(file.name || "Clipboard", names) })));
  });

  fileInput.addEventListener("change", () => {
    const files = fileInput.files ? [...fileInput.files] : [];
    if (!sample) addStaged(files.map((file) => ({ path: file.name, file })));
    fileInput.value = "";
  });

  dirInput.addEventListener("change", () => {
    const files = dirInput.files ? [...dirInput.files] : [];
    if (!sample) addStaged(files.map((file) => ({ path: file.webkitRelativePath || file.name, file })));
    dirInput.value = "";
  });

  // The whole page is the drop target — the aperture lights up as the cue.
  window.addEventListener("dragover", (event) => {
    event.preventDefault();
    if (sample || !event.dataTransfer?.types.includes("Files")) return;
    if (!dropZone.classList.contains("over")) warpBurst();
    root.classList.add("dragging");
    prompt.textContent = "Release to add";
    dropZone.classList.add("over");
  });
  window.addEventListener("dragleave", (event) => {
    if (!event.relatedTarget) {
      root.classList.remove("dragging");
      dropZone.classList.remove("over");
      prompt.textContent = "Drop files here";
    }
  });
  window.addEventListener("drop", (event) => {
    event.preventDefault();
    root.classList.remove("dragging");
    dropZone.classList.remove("over");
    prompt.textContent = "Drop files here";
    if (sample || !event.dataTransfer || document.querySelector("dialog[open]") || document.body.classList.contains("clean")) return;
    warpBurst();
    const batch = collection;
    collecting++;
    openButton.disabled = true;
    void collectDrop(event.dataTransfer).then((items) => {
      if (collection === batch) addStaged(items);
    }).catch(() => {
      if (collection !== batch) return;
      showNotice("Some files could not be opened. Choose them again.");
    }).finally(() => {
      if (collection !== batch) return;
      collecting--;
      openButton.disabled = !!signal || collecting > 0 || !staged.size;
    });
  });

  // ----- share lifecycle ---------------------------------------------------
  openButton.addEventListener("click", () => {
    void openShare();
  });

  // The share lives in this tab; an accidental close destroys it. Browsers
  // show a generic "leave site?" prompt while a share is live.
  const unloadGuard = (e: BeforeUnloadEvent): void => {
    if (live) e.preventDefault();
  };
  window.addEventListener("beforeunload", unloadGuard);

  function startSample(): void {
    if (live || signal || sample || collecting || staged.size) return;
    closeMenu();
    // Reserve the tab within the user gesture, but never navigate a tab the
    // user has repurposed while we wait for the signaling server.
    try {
      const tab = window.open("about:blank", "_blank");
      if (tab) {
        tab.opener = null;
        blank = tab.document;
      }
    } catch { /* A blocked popup gets a regular link instead. */ }
    sample = true;
    shareName = "Night sky";
    destructSelect.value = "0";
    addStaged(sampleFiles().map((file) => ({ path: file.name, file })));
    void openShare();
  }

  function finishSampleTab(open: boolean): boolean {
    const doc = blank;
    blank = null;
    try {
      const tab = doc?.defaultView;
      if (!tab || tab.closed || tab.document !== doc || tab.location.href !== "about:blank") return false;
      if (open) tab.location.replace(linkFor("download"));
      else tab.close();
      return true;
    } catch { return false; }
  }

  async function openShare(): Promise<void> {
    if (live || signal || collecting || !staged.size) return;
    openButton.disabled = clearButton.disabled = rename.disabled = destructSelect.disabled = true;
    openButton.textContent = "Opening…";
    notice.hidden = true;
    shareId = randomId(9);
    tokens = {
      view: randomId(16),
      download: randomId(16),
      manage: randomId(16),
    };

    const current = new Signal();
    signal = current;
    openingTimer = window.setTimeout(() => {
      if (signal !== current || live) return;
      showNotice("Opening took too long. Check your connection and try again.");
      teardown(false);
    }, HANDSHAKE_MS);
    signal.on("created", () => {
      window.clearTimeout(openingTimer);
      // The keepAlive replay re-sends `create` on reconnect, so the server
      // re-acks `created`. Don't re-run setup or re-arm the self-destruct.
      if (live) {
        setStatus("Ready for new connections.");
        return;
      }
      if (!staged.size) return teardown(false);
      live = true;
      openButton.replaceChildren("Start sharing", icon("arrow"));
      liveName.textContent = shareName.trim() || "Shared files";
      if (sample) sampleFallback = !finishSampleTab(true);
      updateStage();
      renderLinks();
      renderPeers();
      setStatus("Keep this tab open. Sleep or backgrounding can pause a transfer.");
      warpBurst();
      filesButton.focus();
      armDestruct();
    });
    signal.on("error", (msg) => {
      if (live) {
        setStatus("New connections paused. Existing transfers can continue. Start a new share when they finish.");
        return;
      }
      showNotice(msg.reason === "room-exists"
        ? "That link is already in use. Open the share again for a new link."
        : "The service is busy. Try opening the share again in a minute.");
      teardown(false);
    });
    signal.on("peer", (msg) => acceptPeer(msg.peerId, msg.ice));
    signal.on("signal", (msg) => peers.get(msg.from)?.peer.handleSignal(msg.data));
    signal.on("peer-gone", (msg) => {
      // A phone losing the signaling socket need not lose a healthy
      // channel. Only clear incomplete handshakes here.
      const ctx = peers.get(msg.peerId);
      if (!ctx?.level || ctx.dc?.readyState !== "open") dropPeer(msg.peerId);
    });
    signal.onDisconnect = () =>
      setStatus("Reconnecting for new visitors. Existing transfers can continue.");
    signal.onReconnect = () => setStatus("Restoring share links…");
    signal.keepAlive(() => ({ t: "create", shareId }));

    try {
      await current.connect();
      if (signal === current) current.send({ t: "create", shareId });
    } catch {
      if (signal !== current) return;
      showNotice("Could not open the share. Check your connection and try again.");
      teardown(false);
    }
  }

  function linkFor(level: Level): string {
    const token = tokens ? tokens[level] : "";
    return `${location.origin}${location.pathname}#r=${shareId}&t=${token}`;
  }

  let access: Level = "download";
  const permissions = { view: "can preview", download: "can download", manage: "can manage" };
  function renderLinks(): void {
    const picker = el("button", { class: "choose-access", "aria-haspopup": "dialog" });
    const copy = el("button", { class: "primary copy-link" }, [icon("copy"), "Copy link"]);
    const qr = el("button", { class: "quiet show-qr", "aria-haspopup": "dialog" }, [qrMark(), "QR code"]);
    qr.onclick = () => {
      if (!live || !tokens) return;
      const level = access;
      const url = linkFor(level);
      showHandoff(level, url, () => {
        if (!tokens || !live || url !== linkFor(level)) return;
        // Replace the capability before closing peers. Pending handshakes
        // are evaluated against the new token in handleMessage.
        tokens[level] = randomId(16);
        for (const ctx of peers.values()) {
          if (ctx.level === level) disconnectPeer(ctx);
        }
        renderPeers();
        renderLinks();
        linksBox.querySelector<HTMLButtonElement>(".show-qr")?.focus();
        const message = LEVEL_LABEL[level] + " link replaced.";
        showNotice(message);
        window.setTimeout(() => {
          if (notice.textContent === message) notice.hidden = true;
        }, 2800);
      });
    };
    picker.classList.toggle("manager-scope", access === "manage");
    picker.append(permissions[access], icon("chev-d"));
    copy.setAttribute("aria-label", "Copy " + LEVEL_LABEL[access] + " link");
    picker.onclick = () => {
      showSheet("Link access", el("div", { class: "options" }, LEVELS.map((level) =>
        el("button", {
          "data-level": level, "aria-pressed": String(access === level),
          onclick: () => {
            closeMenu();
            access = level;
            renderLinks();
            linksBox.querySelector("button")?.focus();
          },
        }, [
          el("span", {}, [LEVEL_LABEL[level], el("small", {}, [LEVEL_BLURB[level]])]),
          access === level ? icon("check") : null,
        ]),
      )), "permissions");
    };
    copy.onclick = async () => {
      if (!live || !tokens) return;
      const url = linkFor(access);
      const id = shareId;
      warpBurst();
      const ok = await copyText(url);
      if (!live || id !== shareId || !copy.isConnected) return;
      if (ok) flash(copy);
      else {
        const input = el("input", { readonly: true, class: "nameinput", value: url, "aria-label": "Share link" });
        showSheet("Copy the link", input);
        input.select();
      }
    };
    linksBox.replaceChildren(
      el("div", { class: "permission" }, ["Anyone with the link ", picker]),
      el("div", { class: "actions" }, [copy, qr]),
    );
    if (sampleFallback) {
      linksBox.append(el("p", { class: "notice" }, [
        el("a", { class: "sample-link", href: linkFor("download"), target: "_blank", rel: "noopener" },
          ["Open sample in a new tab ↗"]),
      ]));
    }
  }

  let meterTimer = 0;
  function renderPeers(): void {
    window.clearTimeout(meterTimer);
    if (!live) return;
    const online = [...peers.values()].filter((ctx) => ctx.level);
    const active = online.flatMap(({ traffic }) => traffic.active ? [traffic.active] : []);
    const single = active.length === 1 ? active[0] : undefined;
    let value = String(online.length);
    let note = online.length === 1 ? "peer connected" : "peers connected";
    if (single) {
      value = Math.floor(100 * single.sent / Math.max(1, single.size)) + "%";
      note = fmtSize(single.sent) + " sent";
    } else if (active.length) {
      value = String(active.length);
      note = "transfers";
    }
    meter.replaceChildren(el("strong", {}, [value]), el("span", { class: "meter-note" }, [note]));
    meter.setAttribute("aria-label", value + " " + note + ". Connection details");
    if (active.length) meterTimer = window.setTimeout(renderPeers, 250);
  }

  let statusText = "Keep this tab open.";
  function setStatus(text: string): void {
    statusText = text;
    renderStatus();
  }

  function renderStatus(): void {
    statusLine.textContent = statusText;
    clock.textContent = destructAt > 0 ? countdownText() : "";
  }

  function showNotice(text: string): void {
    notice.textContent = text;
    notice.hidden = false;
  }

  // ----- peers -------------------------------------------------------------
  function acceptPeer(peerId: string, ice: unknown): void {
    // The relay may have dropped a peer whose data channel still works.
    // Keep the local ceiling even across relay restarts.
    if (!signal || peers.has(peerId) || peers.size >= 32) return;
    const peer = offerPeer(signal, peerId, ice);
    const ctx: PeerCtx = { id: peerId, peer, traffic: new Traffic(), dc: null, level: null, busy: false, flowControl: false, pages: false, flow: null };
    peers.set(peerId, ctx);
    const release = () => {
      if (peers.get(peerId) === ctx) dropPeer(peerId);
    };
    ctx.handshake = window.setTimeout(release, HANDSHAKE_MS);
    peer.pc.addEventListener("connectionstatechange", () => {
      if (peer.pc.connectionState === "failed") release();
    });
    renderPeers();

    void peer.channel
      .then((dc) => {
        if (peers.get(peerId) !== ctx) return;
        ctx.dc = dc;
        dc.onmessage = (event) => {
          void handleMessage(ctx, event.data);
        };
        dc.onclose = release;
        renderPeers();
      })
      .catch(release);
  }

  function dropPeer(peerId: string): void {
    const ctx = peers.get(peerId);
    if (!ctx) return;
    ctx.level = null;
    peers.delete(peerId);
    window.clearTimeout(ctx.handshake);
    ctx.peer.close();
    renderPeers();
  }

  const encoder = new TextEncoder();
  function sendCtl(ctx: PeerCtx, msg: SenderToReceiver): void {
    if (ctx.dc?.readyState !== "open") return;
    const channel = ctx.dc;
    const send = (frame: string) => {
      channel.send(frame);
      ctx.traffic.control += encoder.encode(frame).byteLength;
    };
    try {
      if (msg.t === "grant" || msg.t === "manifest") {
        const frames = snapshotFrames(msg, ctx.pages, ctx.peer.pc.sctp?.maxMessageSize ?? CHUNK_SIZE);
        if (!frames) {
          ctx.level = null;
          ctx.dc.send(JSON.stringify({ t: "deny", reason: "Folder list too large for this connection. Update both tabs or share a smaller folder." }));
          window.setTimeout(() => dropPeer(ctx.id), DENY_DROP_MS);
          return;
        }
        for (const frame of frames) send(frame);
      } else {
        send(JSON.stringify(msg));
      }
    } catch {
      dropPeer(ctx.id);
    }
  }

  async function handleMessage(ctx: PeerCtx, raw: unknown): Promise<void> {
    if (peers.get(ctx.id) !== ctx || typeof raw !== "string" || raw.length > 1024 * 1024) return;
    // Background tabs throttle timers, so the destruct deadline is also
    // enforced here: an expired share must refuse service even if its
    // setTimeout hasn't fired yet.
    if (destructAt > 0 && Date.now() >= destructAt) {
      destroyShare("Share auto-destructed.");
      return;
    }
    let msg: ReceiverToSender;
    try {
      msg = JSON.parse(raw) as ReceiverToSender;
    } catch {
      return;
    }

    if (!msg || typeof msg !== "object") return;
    if (msg.t === "hello") {
      if (ctx.level) return;
      if (!tokens || typeof msg.token !== "string") return;
      // Test the presented token against every level with a constant-time
      // compare, and don't break on the first hit: a short-circuit would leak
      // which level matched (and whether one did) through timing. The tokens are
      // distinct random ids, so at most one can match.
      let granted: Level | null = null;
      for (const level of LEVELS) {
        if (safeEqual(tokens[level], msg.token)) granted = level;
      }
      if (!granted) {
        sendCtl(ctx, { t: "deny", reason: "Bad or revoked link." });
        window.setTimeout(() => dropPeer(ctx.id), DENY_DROP_MS);
        return;
      }
      window.clearTimeout(ctx.handshake);
      ctx.level = granted;
      const name = "Peer " + String(++peerNumber).padStart(2, "0");
      ctx.report = peerReport(name, granted, ctx.peer.pc, ctx.traffic, () => {
        if (peers.get(ctx.id) !== ctx) return;
        closeMenu();
        disconnectPeer(ctx);
        renderPeers();
      });
      ctx.flowControl = msg.flow === true;
      ctx.pages = msg.pages === true;
      sendCtl(ctx, {
        t: "grant",
        level: granted,
        name: shareName.trim() || "Shared files",
        manifest: snapshot(),
      });
      renderPeers();
      return;
    }

    if (!ctx.level) return; // everything below requires a granted level

    if (msg.t === "get") {
      if (!Number.isSafeInteger(msg.id) || msg.id < 1 ||
          (msg.intent !== "preview" && msg.intent !== "download") ||
          typeof msg.path !== "string" || msg.path.length > 1024) return;
      const file = staged.get(msg.path);
      if (!file || (msg.rev !== undefined && msg.rev !== revisions.get(msg.path))) {
        sendCtl(ctx, { t: "file-err", id: msg.id, reason: "Gone — that file was destroyed." });
        return;
      }
      const denied = permissionDenial(ctx.level, classify(msg.path), msg.intent);
      if (denied) {
        sendCtl(ctx, { t: "file-err", id: msg.id, reason: denied });
        return;
      }
      if (ctx.busy) {
        sendCtl(ctx, { t: "file-err", id: msg.id, reason: "One transfer at a time." });
        return;
      }
      ctx.busy = true;
      try {
        const prefetch = msg.intent === "preview" && msg.prefetch === true;
        if (!prefetch) {
          ctx.traffic.active = { path: msg.path, size: file.size, sent: 0, started: performance.now() };
          renderPeers();
        }
        await serveFile(ctx, msg.id, msg.path, file);
      } finally {
        ctx.busy = false;
        ctx.traffic.active = null;
        if (peers.get(ctx.id) === ctx) renderPeers();
      }
      return;
    }

    if (msg.t === "cancel") {
      if (ctx.flow && ctx.flow.id === msg.id) {
        ctx.flow.cancelled = true;
        ctx.flow.waiter?.();
      }
      return;
    }

    if (msg.t === "ack") {
      // Credit from the receiver: advance the active transfer's acked count and
      // wake serveFile if it was parked waiting for room. Ignore stale acks (a
      // different/finished transfer) and any that don't move the count forward.
      const flow = ctx.flow;
      if (flow && msg.id === flow.id && Number.isSafeInteger(msg.bytes) && msg.bytes > flow.acked && msg.bytes <= flow.sent) {
        flow.acked = msg.bytes;
        flow.waiter?.();
      }
      return;
    }

    if (msg.t === "destroy") {
      if (levelAllows(ctx.level, "destroy")) destroyShare("Destroyed remotely by a Manager link.");
      else sendCtl(ctx, { t: "deny", reason: "This link cannot destroy the share." });
    }
  }

  async function serveFile(ctx: PeerCtx, id: number, path: string, file: File): Promise<void> {
    const dc = ctx.dc;
    if (!dc || dc.readyState !== "open") return;
    sendCtl(ctx, { t: "file-head", id, path, size: file.size, mime: file.type || "application/octet-stream" });
    // Credit state for this transfer, enforced only if the receiver asked for it.
    const flow: Flow | null = ctx.flowControl ? { id, sent: 0, acked: 0, waiter: null } : null;
    ctx.flow = flow;
    try {
      let sent = 0;
      for (let offset = 0; offset < file.size; offset += CHUNK_SIZE) {
        // Re-check ownership every chunk, not just at the start: a transfer can
        // span seconds, and the user may remove or replace this path mid-stream.
        // Comparing the File identity (not just presence) also catches a re-add
        // of the same path with different bytes, so we never splice two files.
        if (staged.get(path) !== file) {
          sendCtl(ctx, { t: "file-err", id, reason: "Transfer stopped — the file was destroyed." });
          return;
        }
        // Stay within a window of the bytes the receiver has actually consumed.
        // waitForWritable only watches the transport buffer, which empties as
        // soon as bytes reach the far tab — not when they reach its disk — so this
        // is the only thing that throttles a sender racing a slow receiver disk.
        if (flow) await awaitCredit(dc, flow, sent);
        if (flow?.cancelled) {
          sendCtl(ctx, { t: "file-err", id, reason: "Save cancelled." });
          return;
        }
        const chunk = await file.slice(offset, offset + CHUNK_SIZE).arrayBuffer();
        await waitForWritable(dc);
        if (flow?.cancelled || staged.get(path) !== file || !ctx.level || (destructAt > 0 && Date.now() >= destructAt)) {
          sendCtl(ctx, { t: "file-err", id, reason: "This file is no longer shared." });
          return;
        }
        dc.send(chunk);
        sent += chunk.byteLength;
        if (ctx.traffic.active) {
          ctx.traffic.active.sent = sent;
          ctx.traffic.files += chunk.byteLength;
        } else {
          ctx.traffic.prefetch += chunk.byteLength;
        }
        if (flow) flow.sent = sent;
      }
      sendCtl(ctx, { t: "file-eof", id });
    } catch {
      // Reached when the channel died (waitForWritable / awaitCredit saw a
      // close or error) or the receiver stalled past FLOW_STALL_MS. A stall does
      // NOT close the channel, so the receiver's onclose never fires and it would
      // wait forever on a transfer that never ends — tell it to fail and drain.
      // sendCtl is a no-op on a closed channel, so the channel-death case is
      // unaffected; the file-changed case returned earlier with its own file-err.
      sendCtl(ctx, { t: "file-err", id, reason: "Transfer stalled — no acknowledgment from the receiver." });
    } finally {
      ctx.flow = null;
    }
  }

  // Park until the receiver's acks free up credit (resolve), the channel closes,
  // or the receiver goes silent for FLOW_STALL_MS (reject — a wedged receiver must
  // not pin a transfer open). The ack handler calls flow.waiter on each advance.
  function awaitCredit(dc: RTCDataChannel, flow: Flow, sent: number): Promise<void> {
    // Clamp acked to what we've actually sent: an honest receiver can't consume
    // more than it was sent, and clamping keeps a bogus over-ack from driving the
    // subtraction negative and permanently disabling the window.
    if (!creditExhausted(sent, Math.min(flow.acked, sent))) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        cleanup();
        reject(new Error("receiver stalled"));
      }, FLOW_STALL_MS);
      const onClose = () => {
        cleanup();
        reject(new Error("channel closed"));
      };
      const cleanup = () => {
        window.clearTimeout(timer);
        flow.waiter = null;
        dc.removeEventListener("close", onClose);
        dc.removeEventListener("error", onClose);
      };
      flow.waiter = () => {
        if (flow.cancelled || !creditExhausted(sent, Math.min(flow.acked, sent))) {
          cleanup();
          resolve();
        }
      };
      dc.addEventListener("close", onClose);
      dc.addEventListener("error", onClose);
    });
  }

  function broadcastManifest(replaced = new Set<string>()): void {
    const manifest = snapshot();
    for (const ctx of peers.values()) {
      // Older receivers evict only vanished paths, so remove overwritten
      // names in a separate snapshot before republishing their new content.
      if (ctx.level && !ctx.pages && replaced.size) {
        sendCtl(ctx, { t: "manifest", manifest: manifest.filter((row) => !replaced.has(row.path)) });
      }
      if (ctx.level) sendCtl(ctx, { t: "manifest", manifest });
    }
  }

  // ----- destruction -------------------------------------------------------
  function armDestruct(): void {
    // Never stack timers: clear any previous arming before scheduling.
    if (destructTimer) window.clearTimeout(destructTimer);
    if (countdownTimer) window.clearInterval(countdownTimer);
    const minutes = Number(destructSelect.value);
    if (minutes <= 0) return;
    destructAt = Date.now() + minutes * 60_000;
    destructTimer = window.setTimeout(() => destroyShare("Share self-destructed."), minutes * 60_000);
    renderStatus();
    countdownTimer = window.setInterval(renderStatus, COUNTDOWN_TICK_MS);
  }

  function countdownText(): string {
    const left = Math.max(0, destructAt - Date.now());
    const mins = Math.floor(left / 60_000);
    const secs = Math.floor((left % 60_000) / 1000);
    return `· ends in ${mins}:${String(secs).padStart(2, "0")}`;
  }

  // Revoke access before waiting for the ordered channel's last frame to flush.
  function disconnectPeer(ctx: PeerCtx, ending = false): void {
    peers.delete(ctx.id);
    window.clearTimeout(ctx.handshake);
    ctx.level = null;
    const channel = ctx.dc;
    if (channel?.readyState !== "open") return ctx.peer.close();
    const timeout = window.setTimeout(() => ctx.peer.close(), 2000);
    channel.onmessage = null;
    channel.onclose = () => {
      window.clearTimeout(timeout);
      ctx.peer.close();
    };
    sendCtl(ctx, ending ? { t: "destroyed" } : { t: "deny", reason: "The sender disconnected this tab." });
    channel.close();
  }

  function destroyShare(reason: string): void {
    for (const ctx of peers.values()) disconnectPeer(ctx, true);
    teardown(true);
    // Access is already closed. Motion must never gate revocation.
    if (!isPaused()) {
      root.classList.add("collapse");
      setTimeout(() => root.classList.remove("collapse"), 700);
    }
    choose.focus();
    showNotice(reason);
  }

  function teardown(wipeFiles: boolean): void {
    window.clearTimeout(openingTimer);
    wake.reset();
    closeMenu();
    access = "download";
    clock.textContent = "";
    openButton.replaceChildren("Start sharing", icon("arrow"));
    signal?.send({ t: "close" });
    signal?.close();
    signal = null;
    live = false;
    tokens = null;
    if (destructTimer) window.clearTimeout(destructTimer);
    if (countdownTimer) window.clearInterval(countdownTimer);
    destructAt = 0;
    if (sample) finishSampleTab(false);
    if (wipeFiles || sample) {
      sample = sampleFallback = false;
      collection++;
      collecting = 0;
      shareName = "Shared files";
      destructSelect.value = "0";
      staged.clear();
      revisions.clear();
    }
    renderStaged();
    livePanel.hidden = true;
    linksBox.replaceChildren();
    window.clearTimeout(meterTimer);
    peerNumber = 0;
    openButton.disabled = collecting > 0 || staged.size === 0;
    filesButton.setAttribute("aria-expanded", "false");
    liveName.textContent = "";
    updateStage();
  }
}

// ---------------------------------------------------------------------------
// Drag-and-drop traversal (files and whole folders)
// ---------------------------------------------------------------------------

// Flatten a drop into staged entries, expanding any dropped folders to their
// files. We prefer the non-standard `webkitGetAsEntry` path because it's the
// only API that recovers folder structure (and nested files) from a drop;
// `getAsFile` is the flat fallback for browsers/items that don't expose entries.
async function collectDrop(dt: DataTransfer): Promise<Staged[]> {
  const out: Staged[] = [];
  const walks: Promise<void>[] = [];
  // webkitGetAsEntry must be called synchronously inside the drop handler:
  // the DataTransferItem list is cleared once the event handler returns, so the
  // entries are grabbed here and the async folder walks run afterward.
  for (const item of [...dt.items]) {
    const entry = typeof item.webkitGetAsEntry === "function" ? item.webkitGetAsEntry() : null;
    if (entry) {
      walks.push(walkEntry(entry, "", out));
    } else {
      const file = item.getAsFile();
      if (file) out.push({ path: file.name, file });
    }
  }
  await Promise.all(walks);
  return out;
}

// Depth-first walk of one dropped entry, accumulating files into `out` with
// their full relative path. `readEntries` returns directory children in capped
// batches (~100), so we loop until it yields an empty batch — a single call is
// not guaranteed to return every child.
async function walkEntry(entry: FileSystemEntry, prefix: string, out: Staged[]): Promise<void> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject),
    );
    out.push({ path: prefix + entry.name, file });
    return;
  }
  if (entry.isDirectory) {
    const reader = (entry as FileSystemDirectoryEntry).createReader();
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve, reject) =>
        reader.readEntries(resolve, reject),
      );
      if (batch.length === 0) break;
      await Promise.all(batch.map((child) => walkEntry(child, `${prefix}${entry.name}/`, out)));
    }
  }
}
