import * as XLSX from "xlsx";
import { createZip } from "../zip";
import { checkArchive } from "./budget";

self.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
  try {
    const entries = await checkArchive(data);
    const book = XLSX.read(entries ? createZip(entries) : new Uint8Array(data), {
      type: "array", cellHTML: false, cellFormula: false, sheetRows: 501,
    });
    if (!book.SheetNames.length || book.SheetNames.length > 16) throw new Error();
    const sheets = [];
    let cells = 0;
    let characters = 0;
    for (const name of book.SheetNames) {
      if (name.length > 255) throw new Error();
      const sheet = book.Sheets[name];
      if (!sheet) continue;
      const range = XLSX.utils.decode_range(sheet["!ref"] ?? "A1");
      if (range.e.r >= 500 || range.e.c >= 64 || sheet["!fullref"]) throw new Error();
      cells += (range.e.r + 1) * (range.e.c + 1);
      if (cells > 10_000) throw new Error();
      const html = XLSX.utils.sheet_to_html(sheet, { header: "", footer: "" });
      characters += html.length;
      if (characters > 1_000_000) throw new Error();
      sheets.push({ name, html });
    }
    self.postMessage(sheets.length ? sheets : null);
  } catch {
    self.postMessage(null);
  }
};
