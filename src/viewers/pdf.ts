import * as pdfjs from "pdfjs-dist";
import workerUrl from "pdfjs-dist/build/pdf.worker.min.mjs?url";
import { el } from "../dom";
import { pageScale } from "./budget";

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export async function renderPdf(container: HTMLElement, blob: Blob, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const data = await blob.arrayBuffer();
  signal.throwIfAborted();
  const task = pdfjs.getDocument({ data, maxImageSize: 8_000_000, isEvalSupported: false });
  let disposed = false;
  let timer = window.setTimeout(stop, 10_000);
  function stop(): void {
    if (disposed) return;
    disposed = true;
    window.clearTimeout(timer);
    void task.destroy().catch(() => {});
    if (!signal.aborted) container.textContent = "This page took too long to display.";
  }
  signal.addEventListener("abort", stop, { once: true });
  const doc = await task.promise.catch(error => { stop(); throw error; });
  window.clearTimeout(timer);
  if (disposed) return;

  const previous = el("button", { class: "btn small" }, ["Previous page"]);
  const next = el("button", { class: "btn small" }, ["Next page"]);
  const label = el("span", { class: "mono", role: "status" });
  const canvas = el("canvas", { class: "pdfpage" });
  if (doc.numPages > 1) container.append(el("div", { class: "row center wrap gap" }, [previous, label, next]));
  container.append(canvas);

  let current = 1;
  async function show(n: number): Promise<void> {
    if (disposed) return;
    previous.disabled = next.disabled = true;
    timer = window.setTimeout(stop, 10_000);
    try {
      const page = await doc.getPage(n);
      if (disposed) return;
      const base = page.getViewport({ scale: 1 });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.min(container.clientWidth || 800, 1100);
      const viewport = page.getViewport({ scale: pageScale(base.width, base.height, width * dpr) });
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      canvas.style.width = Math.floor(viewport.width / dpr) + "px";
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error();
      await page.render({ canvasContext: ctx, viewport }).promise;
      page.cleanup();
      current = n;
      label.textContent = n + " / " + doc.numPages;
      previous.disabled = n === 1;
      next.disabled = n === doc.numPages;
    } catch {
      stop();
      if (!signal.aborted) container.textContent = "This PDF page could not be displayed.";
    } finally {
      window.clearTimeout(timer);
    }
  }
  previous.onclick = () => void show(current - 1);
  next.onclick = () => void show(current + 1);
  await show(1);
}
