import test from "node:test";
import assert from "node:assert/strict";
import { changesBetween, estimate } from "../src/drive.ts";

test("live changes distinguish same-size replacements, additions and removals", () => {
  const file = { path: "x/y.txt", kind: "text" as const, size: 42, rev: 1 };
  const { badges, summary } = changesBetween(
    [file, { ...file, path: "old.txt" }],
    [{ ...file, rev: 2 }, { ...file, path: "new.txt" }],
  );
  assert.equal(summary, "1 added · 1 updated · 1 removed");
  assert.equal(badges.get(file.path), "Updated");
  assert.equal(badges.get("new.txt"), "New");
  assert.equal(changesBetween([file], [{ ...file, rev: undefined }]).summary, "");
});

test("progress waits for a useful interval and stops at completion", () => {
  assert.equal(estimate(400, 1000, 900), null);
  assert.deepEqual(estimate(400, 1000, 2000), { rate: 200, seconds: 3 });
  assert.equal(estimate(1000, 1000, 3000), null);
});
