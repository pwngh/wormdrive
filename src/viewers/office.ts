import { el } from "../dom";

export function parseOffice<T>(worker: Worker, data: ArrayBuffer, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(cancel, 10_000);
    function dispose(): void {
      window.clearTimeout(timer);
      signal.removeEventListener("abort", cancel);
      worker.terminate();
    }
    function cancel(): void {
      dispose();
      reject(new Error("Document preview unavailable."));
    }
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel);
    worker.onerror = cancel;
    worker.onmessageerror = cancel;
    worker.onmessage = ({ data }) => {
      if (data === null) return cancel();
      dispose();
      resolve(data as T);
    };
    try {
      worker.postMessage(data, [data]);
    } catch {
      cancel();
    }
  });
}

// Copy only structural tags and bounded table spans. No media, links,
// styles or other attributes from the document enter the visible frame.
// Template contents are inert. Serialize a fresh text-and-structure tree.
const tags = new Set("p br b i strong em h1 h2 h3 h4 h5 h6 ul ol li table tr th td tbody thead sub sup".split(" "));
export function documentFrame(kind: "doc" | "sheet", css: string, html: string): HTMLIFrameElement {
  const template = el("template");
  template.innerHTML = html;
  const clean = el("div");
  let remaining = 30_000;
  function copy(from: Node, into: HTMLElement, depth: number): void {
    for (const child of from.childNodes) {
      if (--remaining < 0 || depth > 32) throw new Error("Document too complex.");
      if (child.nodeType === Node.TEXT_NODE) into.append(child.textContent ?? "");
      else if (child instanceof Element) {
        let parent = into;
        if (tags.has(child.localName)) {
          parent = document.createElement(child.localName);
          if (parent instanceof HTMLTableCellElement) {
            for (const [attr, limit] of [["rowspan", 500], ["colspan", 64]] as const) {
              const value = child.getAttribute(attr);
              if (value === null) continue;
              if (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > limit) {
                throw new Error("Unsupported table span.");
              }
              parent.setAttribute(attr, value);
            }
            remaining -= parent.rowSpan * parent.colSpan - 1;
            if (remaining < 0) throw new Error("Table too complex.");
          }
          into.append(parent);
        }
        copy(child, parent, depth + 1);
      }
    }
  }
  copy(template.content, clean, 0);
  const frame = el("iframe", {
    class: kind + "frame", sandbox: "", title: kind === "doc" ? "Document" : "Spreadsheet",
  });
  frame.srcdoc = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"><style>${css}</style>${clean.innerHTML}`;
  return frame;
}
