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

import { el } from "../dom";

import { documentFrame, parseOffice } from "./office";

const TABLE_CSS = `
  :root { color-scheme: dark; }
  body { margin: 0; background: #101721; color: #e4e7ec;
         font: 14px/1.5 system-ui, sans-serif; font-variant-numeric: tabular-nums; }
  table { border-collapse: collapse; width: max-content; min-width: 100%; }
  td, th { border: 1px solid #26303c; padding: 7px 12px; white-space: nowrap; }
  tr:first-child td { background: #1c2734; font-weight: 600; position: sticky; top: 0; }
`;

interface Sheet { name: string; html: string }

export async function renderSheet(container: HTMLElement, blob: Blob, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const data = await blob.arrayBuffer();
  signal.throwIfAborted();
  const worker = new Worker(new URL("./sheet.worker.ts", import.meta.url), { type: "module" });
  const sheets = await parseOffice<Sheet[]>(worker, data, signal);
  signal.throwIfAborted();
  const tabs = el("div", { class: "row gap wrap" });
  const content = el("div");
  function show(sheet: Sheet): void {
    try {
      content.replaceChildren(documentFrame("sheet", TABLE_CSS, sheet.html));
    } catch {
      content.textContent = "This sheet is too complex to display.";
    }
    [...tabs.children].forEach((button, i) => button.classList.toggle("primary", sheets[i] === sheet));
  }
  if (sheets.length > 1) {
    for (const sheet of sheets) {
      const button = el("button", { class: "btn small" }, [sheet.name]);
      button.addEventListener("click", () => show(sheet));
      tabs.append(button);
    }
    container.append(tabs);
  }
  container.append(content);
  show(sheets[0]!);
}
