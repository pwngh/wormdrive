import { previewFits } from "../src/viewers/budget.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { fitsChunk, fitsInMemory, MEMORY_DOWNLOAD_LIMIT, CHUNK_SIZE } from "../src/protocol.ts";

test("guard preview input and entire in-memory archive before transfer", () => {
  const row = { path: "a.txt", size: MEMORY_DOWNLOAD_LIMIT, kind: "text" as const };
  assert.equal(fitsInMemory([row]), true);
  assert.equal(fitsInMemory([{ ...row, size: row.size + 1 }]), false);
  const half = { ...row, size: row.size / 2 };
  assert.equal(fitsInMemory([half, half]), false, "ZIP metadata counts too");
});

test("accept bytes only inside an open, bounded transfer", () => {
  assert.equal(fitsChunk(-1, 0, 1), false);
  assert.equal(fitsChunk(1, 0, 0), false);
  assert.equal(fitsChunk(5, 3, 2), true);
  assert.equal(fitsChunk(5, 3, 3), false);
  assert.equal(fitsChunk(2 * CHUNK_SIZE, 0, CHUNK_SIZE + 1), false);
});

test("oversized previews are refused before the download limit", () => {
  const size = 9 * 1024 * 1024;
  assert.equal(previewFits("sheet", size), false);
  assert.equal(previewFits("code", size), false);
  assert.equal(previewFits("pdf", size), true);
  assert.equal(fitsInMemory([{ path: "code.ts", kind: "code", size }]), true);
});
