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

import { documentFrame, parseOffice } from "./office";

const DOC_CSS = `
  :root { color-scheme: dark; }
  body { margin: 0 auto; padding: clamp(16px, 4vw, 32px); background: #101721; color: #e4e7ec;
         max-width: 74ch; font: 17px/1.65 Georgia, "Times New Roman", serif; overflow-wrap: anywhere; }
  h1, h2, h3, h4 { font-family: system-ui, sans-serif; line-height: 1.25; letter-spacing: -.02em; }
  img { max-width: 100%; height: auto; }
  table { border-collapse: collapse; }
  td, th { border: 1px solid #2C333D; padding: 4px 10px; }
  a { color: #afc6db; }
`;

export async function renderDocx(container: HTMLElement, blob: Blob, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const data = await blob.arrayBuffer();
  signal.throwIfAborted();
  const worker = new Worker(new URL("./docx.worker.ts", import.meta.url), { type: "module" });
  const html = await parseOffice<string>(worker, data, signal);
  signal.throwIfAborted();
  container.append(documentFrame("doc", DOC_CSS, html));
}
