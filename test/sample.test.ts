import assert from "node:assert/strict";
import test from "node:test";
import { availableName, sampleFiles } from "../src/sample.ts";

test("sample uses four bounded in-memory files", () => {
  const files = sampleFiles();
  assert.equal(new Set(files.map(f => f.name)).size, 4);
  assert.ok(files.every(f => f.size > 0 && f.size < 2048));
});

test("repeated pastes keep each version, including extensionless files", () => {
  const names = new Set(["image.png", "note"]);
  assert.equal(availableName("image.png", names), "image (2).png");
  assert.equal(availableName("image.png", names), "image (3).png");
  assert.equal(availableName("note", names), "note (2)");
});
