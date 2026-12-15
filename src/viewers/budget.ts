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
