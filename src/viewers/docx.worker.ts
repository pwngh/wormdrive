import mammoth from "mammoth";
import { createZip } from "../zip";
import { checkArchive } from "./budget";

self.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const entries = await checkArchive(data);
    if (!entries) throw new Error();
    const { value } = await mammoth.convertToHtml({ arrayBuffer: createZip(entries).buffer }, {
      includeEmbeddedStyleMap: false,
      externalFileAccess: false,
      // Image data is deliberately omitted from structural previews.
      convertImage: mammoth.images.imgElement(async () => ({ src: "" })),
    });
    self.postMessage(value.length <= 1_000_000 ? value : null);
  } catch {
    self.postMessage(null);
  }
};
