import { createZip } from "../src/zip.ts";
import test from "node:test";
import assert from "node:assert/strict";
import { checkArchive, pageScale, previewFits } from "../src/viewers/budget.ts";

test("preview budgets reject oversized and non-integer inputs before parsing", () => {
  const max = 8 * 1024 * 1024;
  assert.ok(previewFits("doc", max));
  assert.ok(!previewFits("doc", max + 1));
  assert.ok(!previewFits("text", 0.5));
  assert.ok(!previewFits("other", 0));
});

test("a tall document respects both page height and area limits", () => {
  for (const height of [1100, 20_000]) {
    const scale = pageScale(800, height, 2200);
    assert.ok(height * scale <= 4096);
    assert.ok(800 * height * scale * scale <= 4_000_001);
  }
  assert.throws(() => pageScale(0, 10, 200));
});

test("archive preflight accepts plain CSV and rejects incomplete ZIP metadata", async () => {
  assert.equal(await checkArchive(new TextEncoder().encode("x,y").buffer), null);
  await assert.rejects(checkArchive(Uint8Array.of(80, 75, 3, 4).buffer));
  await assert.rejects(checkArchive(Uint8Array.of(80, 75, 5, 6).buffer));
  assert.equal(await checkArchive(new TextEncoder().encode("PK,value").buffer), null);
});

test("office archive reader round-trips stored data and rejects duplicate names", async () => {
  const entry = { name: "xl/workbook.xml", data: new TextEncoder().encode("<workbook/>") };
  assert.deepEqual(await checkArchive(createZip([entry]).buffer), [entry]);
  await assert.rejects(checkArchive(createZip([entry, entry]).buffer));
});
