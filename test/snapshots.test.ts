import test from "node:test";
import assert from "node:assert/strict";
import { PAGE_LIMIT, SnapshotBuffer, snapshotFrames, sanitizeManifest } from "../src/protocol.ts";

test("5,000 Unicode paths fit in ordered pages and round-trip as one validated grant", () => {
  const manifest = Array.from({ length: 5000 }, (_, i) => ({
    path: `写真/document-${i}.txt`, size: 1024, kind: "text" as const, rev: i + 1,
  }));
  const msg = { t: "grant" as const, name: "Test", level: "view" as const, manifest };
  assert.equal(snapshotFrames(msg, false, 262144), null);
  const frames = snapshotFrames(msg, true, 262144)!;
  assert.ok(frames.length > 1);
  const collector = new SnapshotBuffer();
  for (const encoded of frames) {
    assert.ok(Buffer.byteLength(encoded) <= PAGE_LIMIT);
    const part = JSON.parse(encoded);
    if (part.t === "manifest-part") assert.ok(collector.append(part.offset, part.entries));
    else assert.deepEqual(collector.finish(part.manifest, part.offset), manifest);
  }
});

test("reject missing and duplicate pages, duplicate paths and bad revisions", () => {
  const row = { path: "file.txt", size: 3, kind: "text" };
  const collector = new SnapshotBuffer();
  assert.equal(collector.append(1, [row]), false);
  assert.equal(collector.append(0, [row]), true);
  assert.equal(collector.append(0, [row]), false);
  assert.equal(collector.finish([row], 1), null);
  assert.equal(sanitizeManifest([{ ...row, rev: 0 }]), null);
});

test("small negotiated frames respect Unicode bytes, offsets and legacy peers", () => {
  const rows = Array.from({ length: 60 }, (_, i) => ({
    path: "資料".repeat(80) + i, size: 1, rev: i + 1, kind: "text" as const,
  }));
  const msg = { t: "manifest" as const, manifest: rows };
  const parts = snapshotFrames(msg, true, 2048)!;
  assert.ok(parts.length > 1 && parts.every((frame) => Buffer.byteLength(frame) <= 2048));
  assert.equal(snapshotFrames(msg, true, 128), null);
  const legacy = snapshotFrames(msg, false, 65536)!;
  assert.equal(legacy.length, 1);
  assert.equal(JSON.parse(legacy[0]!).manifest[0].rev, undefined);
  const pending = new SnapshotBuffer();
  assert.ok(pending.append(0, rows.slice(0, 2)));
  assert.equal(pending.finish(rows.slice(2), 3), null);
});

test("refuse oversize metadata and retain only the validated fields", () => {
  const manifest = Array.from({ length: 2000 }, (_, i) => ({
    path: "字".repeat(900) + i, size: 1, kind: "text" as const,
  }));
  assert.equal(snapshotFrames({ t: "manifest", manifest }, true, 65536), null);
  assert.equal(new SnapshotBuffer().finish(manifest), null);
  const row = manifest[0]!;
  const extra: unknown[] = [];
  extra.push(extra);
  assert.deepEqual(new SnapshotBuffer().finish([{ ...row, extra }]), [row]);
});
