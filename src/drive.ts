import type { FileEntry } from "./protocol";

export function changesBetween(before: readonly FileEntry[], after: readonly FileEntry[]) {
  const old = new Map(before.map(entry => [entry.path, entry]));
  const badges = new Map<string, string>();
  let added = 0;
  let updated = 0;
  for (const entry of after) {
    const previous = old.get(entry.path);
    if (!previous) {
      added++;
      badges.set(entry.path, "New");
    } else if (previous.kind !== entry.kind || previous.size !== entry.size ||
      (previous.rev !== undefined && entry.rev !== undefined && previous.rev !== entry.rev)) {
      updated++;
      badges.set(entry.path, "Updated");
    }
    old.delete(entry.path);
  }
  // An older sender can replace a file without changing its name or size.
  // Do not claim to know which file was replaced when revisions are absent.
  const summary = [
    added && added + " added", updated && updated + " updated", old.size && old.size + " removed",
  ].filter(Boolean).join(" · ");
  return { badges, summary };
}

// Session-average throughput. Avoid misleading extrapolations on a single
// burst or when a transfer is already finishing.
export function estimate(bytes: number, total: number, elapsedMs: number) {
  if (elapsedMs < 1000 || bytes <= 0 || bytes >= total) return null;
  const rate = bytes * 1000 / elapsedMs;
  return { rate, seconds: Math.ceil((total - bytes) / rate) };
}
