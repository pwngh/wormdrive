import { el } from "../dom";
import type { FileKind } from "../protocol";
import { previewFits } from "./budget";

// Each preview owns its mount point and its resources. An import that finishes
// after navigation can neither append to the next view nor acquire a new worker.
export async function renderPreview(
  container: HTMLElement, kind: FileKind, name: string, blob: Blob, signal: AbortSignal,
): Promise<void> {
  try {
    if (!previewFits(kind, blob.size)) throw new Error();
    switch (kind) {
      case "text":
      case "code": {
        const { renderText } = await import("./text");
        signal.throwIfAborted();
        await renderText(container, name, blob, signal);
        break;
      }
      case "pdf":
        await (await import("./pdf")).renderPdf(container, blob, signal);
        break;
      case "sheet":
        await (await import("./sheet")).renderSheet(container, blob, signal);
        break;
      case "doc":
        await (await import("./docx")).renderDocx(container, blob, signal);
        break;
      case "image":
      case "media":
        (await import("./media")).renderMedia(container, name, kind, blob, signal);
        break;
    }
  } catch (error) {
    if (signal.aborted) return;
    const text = error instanceof Error && error.name === "PasswordException"
      ? "Password-protected PDFs cannot be previewed."
      : "Preview failed. This file may be incomplete, unsupported or too complex to display.";
    container.replaceChildren(el("p", { class: "dim centered" }, [text]));
  }
}
