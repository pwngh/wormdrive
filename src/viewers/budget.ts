import type { FileKind } from "../protocol";

// Limit the whole transfer before requesting a preview. Retained cache size and
// renderer budgets (decoded text, cells, canvas pixels) are separate limits.
const MiB = 1024 * 1024;
const caps: Record<FileKind, number> = {
  doc: 8, sheet: 8, image: 16, text: 8, code: 8, pdf: 32, media: 64, other: 0,
};

export function previewFits(kind: FileKind, size: number): boolean {
  return caps[kind] > 0 && Number.isSafeInteger(size) && size >= 0 && size <= caps[kind] * MiB;
}

export function pageScale(width: number, height: number, targetWidth: number): number {
  if (![width, height, targetWidth].every(n => Number.isFinite(n) && n > 0)) {
    throw new Error("Invalid page dimensions.");
  }
  const scale = Math.min(targetWidth / width, 4096 / height, Math.sqrt(4_000_000 / (width * height)));
  if (width * scale < 1 || height * scale < 1) throw new Error("Unsupported page dimensions.");
  return scale;
}

// Repack validated entries as stored bytes in the worker. That way parsers
// never inflate the untrusted input again using their own size interpretation.
export async function checkArchive(data: ArrayBuffer): Promise<{ name: string; data: Uint8Array }[] | null> {
  const view = new DataView(data);
  const word = (at: number) => view.getUint16(at, true);
  const long = (at: number) => view.getUint32(at, true);
  const reject = (): never => { throw new Error("Unsupported archive."); };
  // Do not pass an alternate ZIP signature to the plain sheet reader.
  if (data.byteLength < 4 || word(0) !== 0x4b50 ||
      view.getUint8(2) > 8 || view.getUint8(3) > 8) return null;
  if (long(0) !== 0x04034b50) reject();
  let end = data.byteLength - 22;
  const floor = Math.max(0, data.byteLength - 65557);
  while (end >= floor && long(end) !== 0x06054b50) end--;
  if (end < floor || long(end + 4) || end + 22 + word(end + 20) !== data.byteLength) reject();
  const count = word(end + 10);
  const directory = long(end + 16);
  if (!count || count > 1024 || count !== word(end + 8) || directory + long(end + 12) !== end) reject();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const names = new Set<string>();
  const entries = [];
  let cursor = directory;
  let expanded = 0;
  for (let i = 0; i < count; i++) {
    if (cursor + 46 > end || long(cursor) !== 0x02014b50 || (word(cursor + 8) & 1)) reject();
    const method = word(cursor + 10);
    const compressed = long(cursor + 20);
    const length = long(cursor + 24);
    const local = long(cursor + 42);
    const nameLength = word(cursor + 28);
    expanded += length;
    if (expanded > 24 * MiB || local + 30 > directory || long(local) !== 0x04034b50 ||
        word(local + 8) !== method || nameLength > 1024 || (word(local + 6) & 1)) reject();
    const name = decoder.decode(new Uint8Array(data, cursor + 46, nameLength));
    if (!name || names.has(name) || name.includes("\0") || name.includes("\\") ||
        name.startsWith("/") || name.split("/").includes("..")) reject();
    names.add(name);
    const start = local + 30 + word(local + 26) + word(local + 28);
    if (start + compressed > directory) reject();
    const bytes = new Uint8Array(data, start, compressed);
    if (method === 0 && compressed === length) {
      entries.push({ name, data: bytes });
    } else if (method === 8) {
      // Never allocate more than the remaining budget. Stop on the first
      // mismatch even if a ZIP entry understates its uncompressed length.
      const output = new Uint8Array(length);
      // A native inflater may produce a whole input chunk's output before
      // the first read. Bound each pull and let the transform apply backpressure.
      let offset = 0;
      const input = new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull(controller) {
          if (offset >= compressed) return controller.close();
          controller.enqueue(bytes.subarray(offset, offset + 1024));
          offset += 1024;
        },
      }, { highWaterMark: 0 });
      const reader = input.pipeThrough(new DecompressionStream("deflate-raw")).getReader();
      let written = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (written + value.length > length) {
          await reader.cancel();
          reject();
        }
        output.set(value, written);
        written += value.length;
      }
      if (written !== length) reject();
      entries.push({ name, data: output });
    } else reject();
    cursor += 46 + nameLength + word(cursor + 30) + word(cursor + 32);
  }
  if (cursor !== end) reject();
  return entries;
}
