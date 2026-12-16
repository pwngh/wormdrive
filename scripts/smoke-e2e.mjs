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

// End-to-end smoke: real headless-Chrome tabs over a real WebRTC data channel —
// the core path no other gate reaches. Proves connection + manifest delivery,
// byte transfer, view-vs-download permission gating, an off-main-thread
// spreadsheet render, a manage-link destruct, and the receiver disconnecting an
// adversarial sender that lies about a file's size.
//
// Opt-in: needs a built dist/ and an installed Chrome/Chromium; NOT part of
// `npm run check`. Run:  npm run build && npm run test:e2e
// Chrome is auto-detected; override with CHROME_PATH=/path/to/chrome.
import puppeteer from "puppeteer-core";
import { spawn } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
if (!existsSync(join(root, "dist", "index.html"))) {
  console.error("smoke-e2e: dist/index.html missing — run `npm run build` first");
  process.exit(1);
}

if (process.env.CHROME_PATH && !existsSync(process.env.CHROME_PATH)) {
  console.error(`smoke-e2e: CHROME_PATH set but not found: ${process.env.CHROME_PATH}`);
  process.exit(1);
}
const CHROME = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium-browser",
  "/usr/bin/chromium",
  process.env.PROGRAMFILES && join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe"),
  process.env["PROGRAMFILES(X86)"] && join(process.env["PROGRAMFILES(X86)"], "Google/Chrome/Application/chrome.exe"),
  process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, "Google/Chrome/Application/chrome.exe"),
].filter(Boolean).find((p) => existsSync(p));
if (!CHROME) {
  console.error("smoke-e2e: Chrome or Chromium is required. Set CHROME_PATH to its executable.");
  process.exit(1);
}

const PORT = process.env.E2E_PORT || "8802";
// 127.0.0.1, not localhost, so loopback is deterministic on Windows/macOS where
// "localhost" can resolve to IPv6 ::1 first.
const ORIGIN = `http://127.0.0.1:${PORT}`;

// The production server serves dist/ and the websocket from one port, so both
// tabs share an origin and the signaling client connects to same-origin /ws.
const server = spawn(process.execPath, [join(root, "server", "signaling.mjs")], {
  env: { ...process.env, PORT },
  stdio: ["ignore", "pipe", "inherit"],
});
await new Promise((resolve, reject) => {
  const t = setTimeout(() => reject(new Error("server did not start in 5s")), 5000);
  server.stdout.on("data", (d) => { if (d.toString().includes("signaling")) { clearTimeout(t); resolve(); } });
  server.on("exit", (c) => reject(new Error(`server exited early (${c})`)));
});

const fixtures = mkdtempSync(join(tmpdir(), "wd-e2e-"));
const TEXT = `HELLO WORMDRIVE E2E ${"x".repeat(40)}`;

let passed = 0;
const ok = (label) => { console.log(`ok: ${label}`); passed += 1; };
const cleanup = () => {
  server.kill();
  rmSync(fixtures, { recursive: true, force: true });
};

// Fixture writes and the browser launch can throw (e.g. Chrome found but fails
// to launch); run them after cleanup() exists so a failure here still kills the
// server child and removes the temp dir instead of leaking both.
let browser;
try {
  writeFileSync(join(fixtures, "hello.txt"), TEXT);
  writeFileSync(join(fixtures, "secret.bin"), Buffer.from([0, 1, 2, 3, 4, 5, 6, 7]));
  writeFileSync(join(fixtures, "data.csv"), "name,score\nalice,10\nbob,20\n");
  // CI hardening for headless-Chrome WebRTC. --disable-dev-shm-usage moves Chrome's
  // scratch off the tiny /dev/shm on CI runners, which otherwise fills as pages
  // accumulate and hangs the later connections. The mDNS flag (CI-only, since it
  // regresses local macOS) exposes real loopback IPs so host ICE candidates pair
  // instead of hiding behind unresolved .local names.
  const args = ["--no-sandbox", "--disable-dev-shm-usage"];
  if (process.env.CI) args.push("--disable-features=WebRtcHideLocalIpsWithMdns");
  browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args });
} catch (err) {
  cleanup();
  console.error(`FAIL: ${err.message}`);
  process.exit(1);
}

const hasRow = (name) =>
  [...document.querySelectorAll(".filerow .path")].some((n) => n.textContent.includes(name));
const clickRow = (name) =>
  [...document.querySelectorAll(".filerow")].find((r) => r.textContent.includes(name))?.click();
const hasDownloadButton = () =>
  [...document.querySelectorAll("button")].some((b) => b.textContent.includes("Download"));

// Drive the real permission picker. Capture clipboard writes in the test page
// instead of granting clipboard access or leaving tokens in the visible UI.
async function copyLink(page, level) {
  await page.waitForSelector(".choose-access", { visible: true, timeout: 10000 });
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: async (url) => { window.copiedLink = url; } },
    });
    window.copiedLink = null;
  });
  await page.click(".choose-access");
  await page.click(`button[data-level="${level}"]`);
  await page.waitForSelector(".copy-link:enabled");
  await page.click(".copy-link");
  await page.waitForFunction(() => Boolean(window.copiedLink));
  return page.evaluate(() => window.copiedLink);
}

try {
  // ---- sender: stage files, open the share, read the three links ----
  const sender = await browser.newPage();
  await sender.goto(ORIGIN, { waitUntil: "domcontentloaded" });
  const input = await sender.waitForSelector("input[type=file][multiple]", { timeout: 10000 });
  await input.uploadFile(join(fixtures, "hello.txt"), join(fixtures, "secret.bin"), join(fixtures, "data.csv"));
  await sender.waitForFunction(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Start sharing");
    return b && !b.disabled;
  }, { timeout: 10000 });
  await sender.evaluate(() => {
    [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Start sharing").click();
  });
  const links = {
    view: await copyLink(sender, "view"),
    download: await copyLink(sender, "download"),
    manage: await copyLink(sender, "manage"),
  };
  if (!links.view || !links.download || !links.manage) throw new Error("did not mint all three links");
  ok("sender staged files and minted three permission links");

  // ---- receiver (download link): connect, receive manifest, transfer bytes ----
  const recv = await browser.newPage();
  await recv.goto(links.download, { waitUntil: "domcontentloaded" });
  await recv.waitForFunction(hasRow, { timeout: 20000 }, "hello.txt");
  ok("receiver connected over WebRTC and received the manifest (download link)");

  await recv.evaluate(() => document.querySelectorAll(".save-file")[1].focus());
  await recv.keyboard.press("ArrowDown");
  if (!await recv.evaluate(() => document.activeElement === document.querySelectorAll(".filerow")[2])) {
    throw new Error("ArrowDown ignored the focused file's download control");
  }
  ok("keyboard navigation follows the focused file");
  await recv.evaluate(clickRow, "hello.txt");
  await recv.waitForFunction((needle) => document.body.innerText.includes(needle), { timeout: 20000 }, TEXT);
  ok("receiver previewed hello.txt — file bytes transferred over the data channel");

  if (!(await recv.evaluate(hasDownloadButton))) throw new Error("download link should expose a Download control");
  ok("download link exposes a Download control");
  await recv.close();

  // ---- download: the toolbar streams the folder/file straight to disk ----
  const dl = await browser.newPage();
  await dl.evaluateOnNewDocument(() => {
    window.WebSocket = class extends WebSocket {
      constructor(...args) {
        super(...args);
        window.relaySocket = this;
      }
    };
  });
  await dl.goto(links.download, { waitUntil: "domcontentloaded" });
  await dl.waitForFunction(hasRow, { timeout: 20000 }, "hello.txt");
  await dl.evaluate(() => window.relaySocket.close());
  await dl.waitForFunction(() => window.relaySocket.readyState === WebSocket.CLOSED);
  // Mock the File System Access API so the stream lands in memory we can inspect.
  // This drives the REAL streaming path: transfer sink → ZipStream → writable,
  // i.e. bytes never buffer into a Blob (the multi-gigabyte-safe path).
  await dl.evaluate(() => {
    window.__saved = { chunks: [], closed: false };
    window.showSaveFilePicker = () =>
      Promise.resolve({
        createWritable: () =>
          Promise.resolve({
            write: (chunk) => {
              window.__saved.chunks.push([...new Uint8Array(chunk)]);
              return Promise.resolve();
            },
            close: () => {
              window.__saved.closed = true;
              return Promise.resolve();
            },
            abort: () => Promise.resolve(),
          }),
      });
  });
  // The toolbar's "Download all" button is distinct from a preview's "Download".
  await dl.waitForFunction(
    () => [...document.querySelectorAll(".toolbar button")].some((b) => b.textContent.includes("Download all")),
    { timeout: 20000 },
  );
  await dl.evaluate(() => {
    [...document.querySelectorAll(".toolbar button")].find((b) => b.textContent.includes("Download all")).click();
  });
  await dl.waitForFunction(() => window.__saved.closed && window.__saved.chunks.length > 0, { timeout: 20000 });
  const zip = Buffer.from((await dl.evaluate(() => window.__saved.chunks.flat())));
  if (zip.readUInt32LE(0) !== 0x04034b50) throw new Error("download-all: not a zip (bad local file header)");
  const eocd = zip.length - 22;
  if (zip.readUInt32LE(eocd) !== 0x06054b50) throw new Error("download-all: missing end-of-central-directory record");
  const entries = zip.readUInt16LE(eocd + 10);
  if (entries !== 3) throw new Error(`download-all: expected 3 zip entries, got ${entries}`);
  const zipText = zip.toString("latin1");
  for (const name of ["hello.txt", "secret.bin", "data.csv"]) {
    if (!zipText.includes(name)) throw new Error(`download-all: zip is missing ${name}`);
  }
  // The streamed bytes are intact: hello.txt's data follows its local-header name.
  const dataAt = zipText.indexOf("hello.txt") + "hello.txt".length;
  if (zip.toString("utf8", dataAt, dataAt + TEXT.length) !== TEXT)
    throw new Error("download-all: hello.txt content is corrupted inside the zip");
  ok("download-all streamed the whole folder to disk as a valid zip (3 files, content intact)");

  ok("the transfer completed after the receiver lost its signaling socket");

  // A single file streams straight to disk with no zip wrapper. Filter to one
  // file so the button collapses to a single direct download.
  await dl.evaluate(() => {
    window.__saved = { chunks: [], closed: false };
    document.querySelector(".summary:not([hidden]) button")?.click();
    const input = document.querySelector(".searchwrap input") || document.querySelector(".toolbar input");
    input.value = "data.csv";
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await dl.waitForFunction(
    () => [...document.querySelectorAll(".toolbar button")].some((b) => b.textContent.includes("Download data.csv")),
    { timeout: 20000 },
  );
  await dl.evaluate(() => {
    [...document.querySelectorAll(".toolbar button")].find((b) => b.textContent.includes("Download data.csv")).click();
  });
  await dl.waitForFunction(() => window.__saved.closed && window.__saved.chunks.length > 0, { timeout: 20000 });
  const csv = Buffer.from((await dl.evaluate(() => window.__saved.chunks.flat()))).toString("utf8");
  if (csv !== "name,score\nalice,10\nbob,20\n") throw new Error(`single-file stream corrupted: ${JSON.stringify(csv)}`);
  ok("download streamed a single file straight to disk (no zip wrapper, bytes intact)");

  // The in-memory fallback (browsers without the File System Access API): clear
  // the filter, hide showSaveFilePicker so runDownload takes the bundleInMemory +
  // saveBlob path, and capture the Blob the synthetic <a download> would save.
  await dl.evaluate(() => {
    document.querySelector(".summary:not([hidden]) button")?.click();
    const input = document.querySelector(".searchwrap input") || document.querySelector(".toolbar input");
    input.value = "";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    window.showSaveFilePicker = undefined;
    window.__mem = { bytes: null };
    URL.createObjectURL = (blob) => {
      void blob.arrayBuffer().then((ab) => {
        window.__mem.bytes = [...new Uint8Array(ab)];
      });
      return "blob:captured";
    };
    HTMLAnchorElement.prototype.click = function () {}; // don't actually navigate
  });
  await dl.waitForFunction(
    () => [...document.querySelectorAll(".toolbar button")].some((b) => b.textContent.includes("Download all")),
    { timeout: 20000 },
  );
  await dl.evaluate(() => {
    [...document.querySelectorAll(".toolbar button")].find((b) => b.textContent.includes("Download all")).click();
  });
  await dl.waitForFunction(() => window.__mem.bytes && window.__mem.bytes.length > 0, { timeout: 20000 });
  const memZip = Buffer.from((await dl.evaluate(() => window.__mem.bytes)));
  if (memZip.readUInt32LE(0) !== 0x04034b50) throw new Error("fallback: not a zip (bad local file header)");
  const memEntries = memZip.readUInt16LE(memZip.length - 22 + 10);
  if (memEntries !== 3) throw new Error(`fallback: expected 3 zip entries, got ${memEntries}`);
  ok("in-memory fallback (no File System Access API) bundled the folder into a zip");
  await dl.close();

  // ---- flow control: a file larger than the credit window streams to a slow disk ----
  // A separate one-file share (so the counts above stay put). The file is bigger
  // than FLOW_WINDOW (8 MiB), and the mock disk write deliberately lags the network,
  // so the sender's credit gate must actually engage — and the transfer must still
  // finish, with every byte delivered. This is the case the tiny fixtures can't
  // reach: a real ack crossing the wire, the window filling, and no deadlock.
  const BIG = 9 * 1024 * 1024;
  writeFileSync(join(fixtures, "big.bin"), Buffer.alloc(BIG));
  const bigSender = await browser.newPage();
  await bigSender.goto(ORIGIN, { waitUntil: "domcontentloaded" });
  const bigInput = await bigSender.waitForSelector("input[type=file][multiple]", { timeout: 10000 });
  await bigInput.uploadFile(join(fixtures, "big.bin"));
  await bigSender.waitForFunction(() => {
    const b = [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Start sharing");
    return b && !b.disabled;
  }, { timeout: 10000 });
  await bigSender.evaluate(() => {
    [...document.querySelectorAll("button")].find((x) => x.textContent.trim() === "Start sharing").click();
  });
  const bigLink = await copyLink(bigSender, "download");

  const bigRecv = await browser.newPage();
  await bigRecv.goto(bigLink, { waitUntil: "domcontentloaded" });
  await bigRecv.waitForFunction(hasRow, { timeout: 20000 }, "big.bin");
  await bigRecv.evaluate(() => {
    window.__big = { bytes: 0, closed: false, measured: false };
    const status = document.querySelector(".toolbar .transfer-status");
    new MutationObserver(() => {
      if (status.textContent.includes("/s") && status.textContent.includes("left")) window.__big.measured = true;
    }).observe(status, { childList: true, subtree: true, characterData: true });
    let sinceLag = 0;
    window.showSaveFilePicker = () =>
      Promise.resolve({
        createWritable: () =>
          Promise.resolve({
            // Lag once per ~MiB, not per 64 KiB chunk, so the receiver trails the
            // network and the credit window engages — but with few enough timers
            // (~9 for 9 MiB) that background-tab setTimeout throttling (which clamps
            // to ~1 s each) can't stretch the run to minutes. A per-chunk delay did.
            write: (chunk) => {
              window.__big.bytes += chunk.byteLength;
              sinceLag += chunk.byteLength;
              if (sinceLag < 1024 * 1024) return Promise.resolve();
              sinceLag = 0;
              // Make the first MiB take long enough to establish an ETA.
              return new Promise((r) => setTimeout(r, window.__big.bytes === 1024 * 1024 ? 1050 : 25));
            },
            close: () => {
              window.__big.closed = true;
              return Promise.resolve();
            },
            abort: () => Promise.resolve(),
          }),
      });
  });
  await bigRecv.waitForFunction(
    () => [...document.querySelectorAll(".toolbar button")].some((b) => b.textContent.includes("Download")),
    { timeout: 20000 },
  );
  await bigRecv.evaluate(() => {
    [...document.querySelectorAll(".toolbar button")].find((b) => b.textContent.includes("Download")).click();
  });
  await bigRecv.waitForFunction(() => window.__big.closed, { timeout: 60000 });
  const streamed = await bigRecv.evaluate(() => window.__big.bytes);
  if (streamed !== BIG) throw new Error(`flow control: streamed ${streamed} of ${BIG} bytes`);
  ok("a file larger than the flow-control window streamed to a slow sink without stalling");
  await bigRecv.waitForFunction(() => window.__big.measured && !document.querySelector(".toolbar .transfer-status").textContent);
  ok("the receiver measured throughput and time remaining, then cleared progress");
  await bigSender.bringToFront();
  await bigSender.click(".meter");
  await bigSender.waitForSelector("dialog.connection .peerrow");
  const traffic = await bigSender.evaluate(() => Object.fromEntries(
    [...document.querySelectorAll(".peerrow dt")].map((key) => [key.textContent, key.nextElementSibling.textContent]),
  ));
  if (traffic["File data"] !== "9.0 MB" || traffic.Prefetch !== "0 B" || !parseFloat(traffic["Control data"]))
    throw new Error("file and control byte counters disagreed with the transfer");
  ok("Connection separated payload and control bytes");
  await bigSender.click(".disconnect");
  await bigRecv.bringToFront();
  await bigRecv.waitForSelector('body[data-page="lost"]', { timeout: 20000 });
  if (!(await bigSender.$(".copy-link"))) throw new Error("disconnect ended the share");
  ok("disconnect closed the selected receiver and left the share open");
  await bigRecv.close();
  await bigSender.close();

  // ---- flow control: a failed disk write surfaces an error instead of wedging ----
  // A writable whose write() rejects (quota, device removed). The receiver must
  // surface the failure and recover, not freeze its acks and hang the transfer
  // engine forever — the case the slow-but-succeeding sink above can't reach.
  const failRecv = await browser.newPage();
  await failRecv.goto(links.download, { waitUntil: "domcontentloaded" });
  await failRecv.waitForFunction(hasRow, { timeout: 20000 }, "data.csv");
  await failRecv.evaluate(() => {
    window.showSaveFilePicker = () =>
      Promise.resolve({
        createWritable: () =>
          Promise.resolve({
            write: () => Promise.reject(new Error("mock disk full")),
            close: () => Promise.resolve(),
            abort: () => Promise.resolve(),
          }),
      });
    document.querySelector(".summary:not([hidden]) button")?.click();
    const input = document.querySelector(".searchwrap input") || document.querySelector(".toolbar input");
    input.value = "data.csv"; // collapse to a single direct stream
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await failRecv.waitForFunction(
    () => [...document.querySelectorAll(".toolbar button")].some((b) => b.textContent.includes("Download data.csv")),
    { timeout: 20000 },
  );
  await failRecv.evaluate(() => {
    [...document.querySelectorAll(".toolbar button")].find((b) => b.textContent.includes("Download data.csv")).click();
  });
  // Liveness: with the write rejection surfaced, "Download failed" shows within a
  // beat; without the fix the engine wedges and this times out.
  await failRecv.waitForFunction(() => document.body.textContent.includes("Download failed"), { timeout: 15000 });
  ok("a failed disk write surfaced an error instead of wedging the receiver");
  await failRecv.close();

  // ---- receiver (view link): preview-only gating ----
  const viewer = await browser.newPage();
  await viewer.goto(links.view, { waitUntil: "domcontentloaded" });
  await viewer.waitForFunction(hasRow, { timeout: 20000 }, "hello.txt");
  ok("receiver connected over WebRTC (view link)");

  const binLocked = await viewer.evaluate(() => {
    const row = [...document.querySelectorAll(".filerow")].find((r) => r.textContent.includes("secret.bin"));
    return !!row && (row.classList.contains("locked") || row.getAttribute("aria-disabled") === "true");
  });
  if (!binLocked) throw new Error("view link should lock the non-previewable secret.bin");
  ok("view link locks the non-previewable file (secret.bin)");

  await viewer.evaluate(clickRow, "hello.txt");
  await viewer.waitForFunction((needle) => document.body.innerText.includes(needle), { timeout: 20000 }, TEXT);
  if (await viewer.evaluate(hasDownloadButton)) throw new Error("view link must NOT expose a Download control");
  ok("view link previews but offers no Download control (preview-only enforced)");

  // Keep the current preview while its neighbors change. Replace a cached
  // entry with the same name and byte count, then open the new revision.
  const update = (files) => sender.evaluate((files) => {
    const input = document.querySelector("input[type=file][multiple]");
    const data = new DataTransfer();
    for (const [name, text] of files) data.items.add(new File([text], name));
    input.files = data.files;
    input.dispatchEvent(new Event("change"));
    return [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Start sharing")?.disabled;
  }, files);
  if (!await update([["notes.txt", "added"], ["secret.bin", "replaced"]])) throw new Error("live share reopened");
  await viewer.waitForFunction(hasRow, { timeout: 10000 }, "notes.txt");
  if (!await viewer.evaluate((text) => document.querySelector(".overlay-body")?.textContent.includes(text), TEXT)) {
    throw new Error("unrelated update interrupted the preview");
  }
  await viewer.waitForSelector('.filerow[title="notes.txt"] .new');
  const revised = TEXT.replace("HELLO", "FRESH");
  await update([["hello.txt", revised]]);
  await viewer.waitForSelector(".overlay[hidden]");
  await viewer.waitForSelector('.filerow[title="hello.txt"] .updated');
  ok("a live addition and same-size replacement each received the right badge");
  await viewer.evaluate(clickRow, "hello.txt");
  await viewer.waitForFunction((text) => document.body.innerText.includes(text), { timeout: 10000 }, revised);
  ok("unrelated changes preserved the preview and equal-size replacement invalidated the cache");
  await viewer.close();

  // ---- receiver: a spreadsheet renders via the off-main-thread parser worker ----
  const sheetRecv = await browser.newPage();
  await sheetRecv.goto(links.download, { waitUntil: "domcontentloaded" });
  await sheetRecv.waitForFunction(hasRow, { timeout: 20000 }, "data.csv");
  await sheetRecv.evaluate(clickRow, "data.csv");
  await sheetRecv.waitForSelector("iframe.sheetframe", { timeout: 20000 });
  ok("spreadsheet (data.csv) parsed in a Web Worker and rendered");
  await sheetRecv.close();

  // ---- destruct: a manage link destroys the share for every connected peer ----
  const witness = await browser.newPage();
  await witness.goto(links.download, { waitUntil: "domcontentloaded" });
  await witness.waitForFunction(hasRow, { timeout: 20000 }, "hello.txt");

  // Rotate only Manager while a Downloader and a Manager are both connected.
  // Avoid including a capability in a navigation failure or assertion message.
  const visitManager = async (link) => {
    const tab = await browser.newPage();
    try {
      await tab.goto(link, { waitUntil: "domcontentloaded" });
    } catch {
      throw new Error("manager navigation failed");
    }
    return tab;
  };
  const previous = await visitManager(links.manage);
  await previous.waitForFunction(hasRow, { timeout: 20000 }, "hello.txt");
  await sender.bringToFront();
  await sender.evaluate(() => {
    Object.defineProperty(navigator, "share", {
      configurable: true,
      value: async ({ url }) => { window.sharedLink = url; },
    });
    window.copiedLink = null;
  });
  // Manager is the last tier chosen by copyLink above.
  await sender.click(".show-qr");
  await sender.waitForFunction(() => document.querySelector("dialog.handoff[open] img")?.naturalWidth > 0);
  await sender.click("dialog.handoff .native-share");
  if (await sender.evaluate(() => window.sharedLink) !== links.manage) throw new Error("wrong Web Share URL");
  ok("Web Share received the selected Manager link");
  await sender.click("dialog.handoff .rotate-link");
  await sender.click(".confirm-action button:last-child");
  await sender.waitForSelector("dialog[open]", { hidden: true });
  await sender.click(".copy-link:enabled");
  await sender.waitForFunction(() => Boolean(window.copiedLink));
  const replacement = await sender.evaluate(() => window.copiedLink);
  if (replacement === links.manage || !replacement.startsWith(ORIGIN + "/#r=") ||
      await copyLink(sender, "view") !== links.view || await copyLink(sender, "download") !== links.download)
    throw new Error("rotation did not replace only the Manager link");
  await previous.bringToFront();
  await previous.waitForSelector('body[data-page="lost"]', { timeout: 20000 });
  await previous.close();
  const denied = await visitManager(links.manage);
  await denied.waitForFunction(() => document.body.innerText.includes("Bad or revoked link."), { timeout: 20000 });
  if (await denied.$(".filerow")) throw new Error("revoked link still exposed files");
  await denied.close();
  ok("rotation disconnected the existing Manager and rejected the old link in a fresh tab");

  await witness.bringToFront();
  await witness.focus('.save-file[aria-label="Download hello.txt"]');
  // Adding a folder must not rename an already published share for future visitors.
  await sender.evaluate(() => {
    const input = document.querySelector("input[webkitdirectory]");
    const data = new DataTransfer();
    const file = new File(["new"], "fresh.txt");
    Object.defineProperty(file, "webkitRelativePath", { value: "Extra/fresh.txt" });
    data.items.add(file);
    input.files = data.files;
    input.dispatchEvent(new Event("change"));
  });
  await witness.waitForFunction(hasRow, { timeout: 10000 }, "Extra");
  ok("the existing Downloader received a folder update after Manager rotation");
  if (!await witness.evaluate(() => document.activeElement?.getAttribute("aria-label") === "Download hello.txt")) {
    throw new Error("live update lost focus on the download control");
  }
  // Exercise a click that doesn't focus the button first.
  await witness.evaluate(() => document.querySelector(".show-new").click());
  await witness.waitForSelector('.filerow[title="fresh.txt"]:focus .new');
  await witness.keyboard.press("Space");
  await witness.waitForSelector(".overlay[open]");
  await witness.keyboard.press("Space");
  await witness.waitForSelector('.filerow[title="fresh.txt"]:focus');
  ok("Show new navigated to the live folder and Space opened and closed Quick Look");
  await sender.evaluate(() => document.querySelector('.rowdel[title="Remove Extra/fresh.txt"]').click());
  await witness.waitForFunction(() => document.querySelector(".change-summary")?.innerText.includes("1 removed"));
  await witness.waitForFunction(hasRow, { timeout: 10000 }, "hello.txt");
  ok("removing the last nested file returned Drive to the root and announced the removal");
  const manager = await visitManager(replacement);
  await manager.waitForFunction(hasRow, { timeout: 20000 }, "hello.txt");
  ok("the replacement Manager link opened the live share");
  for (const visitor of [witness, manager]) {
    if (await visitor.$eval(".share-title", (h) => h.textContent) !== "Shared files") {
      throw new Error("a live folder addition changed the published share name");
    }
  }
  ok("adding a folder preserves the share name for existing and new visitors");
  await manager.click(".menu-toggle");
  await manager.evaluate(() => {
    [...document.querySelectorAll("button")].find((b) => b.textContent.includes("Destroy share"))?.click();
  });
  await manager.waitForSelector(".confirm-action button:not([hidden]):last-child");
  await manager.click(".confirm-action button:last-child");
  await witness.bringToFront();
  await witness.waitForFunction(() => document.body.innerText.includes("destroyed"), { timeout: 20000, polling: 100 });
  ok("manage link destroyed the share — connected peers were notified");
  await sender.bringToFront();
  await sender.waitForFunction(() => document.body.innerText.includes("Destroyed remotely"), { timeout: 20000, polling: 100 });
  ok("sender honored the remote destroy and ended the share");
  await witness.close();
  await manager.close();

  // ---- adversarial: a sender that lies about a file's declared size is dropped ----
  const evilShare = "tamper-share-1";
  const evilToken = "t".repeat(22);
  const evil = await browser.newPage();
  // A same-origin page (the relay's /healthz) so the injected WebSocket can
  // reach the relay — an about:blank null origin can't open the socket.
  await evil.goto(`${ORIGIN}/healthz`);
  await evil.evaluate(
    (wsUrl, shareId) => {
      window.__tamper = { sentBadHead: false, channelClosed: false, gotAnswer: false, connState: "new", dcState: "new" };
      const ws = new WebSocket(wsUrl);
      const send = (m) => ws.send(JSON.stringify(m));
      let pc, dc, peerId;
      const pendingIce = [];
      ws.addEventListener("open", () => send({ t: "create", shareId }));
      ws.onmessage = async (ev) => {
        const m = JSON.parse(ev.data);
        if (m.t === "peer") {
          peerId = m.peerId;
          // Use the same ICE config as the real app sender. Host-only candidates don't
          // pair in headless CI, where Chrome hides loopback IPs behind unresolved mDNS
          // .local names, so this injected peer must take the STUN-reflexive path the app
          // connection (checks above) uses to connect.
          pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:stun.l.google.com:19302" }] });
          pc.onicecandidate = (e) =>
            send({ t: "signal", to: peerId, data: { candidate: e.candidate ? e.candidate.toJSON() : null } });
          // Observe the disconnect via BOTH the channel-close event AND the peer-connection
          // state — an abrupt transport teardown can swallow the dc 'close' in headless CI.
          pc.onconnectionstatechange = () => {
            window.__tamper.connState = pc.connectionState;
            if (["disconnected", "failed", "closed"].includes(pc.connectionState))
              window.__tamper.channelClosed = true;
          };
          dc = pc.createDataChannel("wormdrive", { ordered: true });
          dc.onclose = () => { window.__tamper.dcState = "closed"; window.__tamper.channelClosed = true; };
          dc.onmessage = (e) => {
            if (typeof e.data !== "string") return;
            const msg = JSON.parse(e.data);
            if (msg.t === "hello") {
              dc.send(JSON.stringify({ t: "grant", level: "download", name: "t", manifest: [{ path: "f.txt", size: 10, kind: "text" }] }));
            } else if (msg.t === "get") {
              // Declare 9 MB for a file the manifest said was 10 bytes.
              dc.send(JSON.stringify({ t: "file-head", id: msg.id, path: msg.path, size: 9_000_000, mime: "text/plain" }));
              window.__tamper.sentBadHead = true;
            }
          };
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          send({ t: "signal", to: peerId, data: { desc: pc.localDescription.toJSON() } });
        } else if (m.t === "signal") {
          if (m.data.desc) {
            await pc.setRemoteDescription(m.data.desc);
            window.__tamper.gotAnswer = true;
            // Drain candidates that arrived before the answer: addIceCandidate
            // rejects until a remote description is set, so they were buffered.
            for (const c of pendingIce.splice(0)) await pc.addIceCandidate(c).catch(() => {});
          } else if (m.data.candidate) {
            // Buffer until the remote description lands; otherwise queue would-be-early adds.
            if (pc && pc.remoteDescription) await pc.addIceCandidate(m.data.candidate).catch(() => {});
            else pendingIce.push(m.data.candidate);
          }
        }
      };
    },
    `ws://127.0.0.1:${PORT}/ws`,
    evilShare,
  );
  await new Promise((r) => setTimeout(r, 300)); // let the malicious host create its room

  const victim = await browser.newPage();
  await victim.goto(`${ORIGIN}/#r=${evilShare}&t=${evilToken}`, { waitUntil: "domcontentloaded" });
  try {
    // Idle prefetch can detect the mismatch and remove the row between
    // animation frames. The assertions below cover both event orders.
    await victim.waitForFunction(() =>
      document.body.textContent.includes("Disconnected: file-head disagrees") ||
      [...document.querySelectorAll(".filerow .path")].some((n) => n.textContent.includes("f.txt")),
    { timeout: 20000 });
  } catch (e) {
    const st = await evil.evaluate(() => window.__tamper).catch(() => null);
    throw new Error(`tamper: victim never got the manifest row — connection/grant failed. evil=${JSON.stringify(st)}`, { cause: e });
  }
  await victim.evaluate(clickRow, "f.txt");
  // The receiver detects the oversized file-head and disconnects immediately, surfacing a
  // "Disconnected: …" message. Assert from the receiver's side (it acts synchronously)
  // rather than waiting for the malicious sender to notice the drop: an abrupt WebRTC
  // teardown only reaches the sender via the slow ICE-disconnect timeout, which can exceed
  // 20s in headless CI even though the receiver already cut it off (channelClosed/connState
  // do flip there, just too late to wait on).
  try {
    await evil.waitForFunction(() => window.__tamper.sentBadHead, { timeout: 20000, polling: 100 });
    await victim.waitForFunction(
      () => document.body.textContent.includes("Disconnected: file-head disagrees"),
      { timeout: 20000 },
    );
  } catch (e) {
    const st = await evil.evaluate(() => window.__tamper).catch(() => null);
    throw new Error(`tamper: receiver did not disconnect after the lie. evil=${JSON.stringify(st)}`, { cause: e });
  }
  ok("receiver disconnected a sender that lied about a file's declared size");
  await victim.close();
  await evil.close();

  // Clipboard content must stay in review. Even a late file picker event
  // must never add real files to an automatically opened sample.
  const demo = await browser.newPage();
  await demo.goto(ORIGIN);
  await demo.evaluate(() => {
    window.open = () => null;
    for (const text of ["First", "Second"]) {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true }));
    }
  });
  await demo.waitForFunction(hasRow, {}, "Snippet (2).txt");
  if (!(await demo.$("#app[data-phase=staged] .open-share:enabled"))) throw new Error("paste bypassed staging");
  ok("pasting twice kept both snippets for review");
  await demo.click(".menu-toggle");
  await demo.click(".clear-files");
  await demo.click(".menu-toggle");
  await demo.click(".demo");
  const fallback = await demo.waitForSelector(".sample-link", { visible: true });
  const sampleDrive = await browser.newPage();
  await sampleDrive.goto(await fallback.evaluate((a) => a.href));
  await sampleDrive.waitForFunction(hasRow, {}, "Orbit.svg");
  await (await demo.$("input[type=file][multiple]")).uploadFile(join(fixtures, "secret.bin"));
  if (await demo.evaluate(hasRow, "secret.bin") || (await sampleDrive.$$(".filerow")).length !== 4)
    throw new Error("sample included non-sample files");
  ok("blocked popup offered a real sample containing only the four generated files");
  await demo.bringToFront();
  await demo.click(".meter");
  await demo.waitForSelector("dialog.connection .disconnect");
  await demo.focus(".disconnect");
  await sampleDrive.close();
  await demo.waitForSelector("dialog.connection[open] .dialog-head button:focus", { timeout: 20000 });
  ok("a departing peer returned focus to Close in Connection");
  await demo.close();

  await browser.close();
  cleanup();
  console.log(`all e2e smoke tests passed (${passed} checks)`);
  process.exit(0);
} catch (err) {
  console.error(`FAIL: ${err.stack ?? err.message}`);
  await browser.close().catch(() => {});
  cleanup();
  process.exit(1);
}
