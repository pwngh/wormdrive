import { el } from "./dom";

export function wakeControl(warn: (message: string) => void) {
  const button = el("button", { class: "btn small", "aria-pressed": "false" }, ["Keep awake"]);
  button.hidden = !navigator.wakeLock;
  let lock: WakeLockSentinel | null = null;
  let epoch = 0;
  function reset(): void {
    epoch++;
    const previous = lock;
    lock = null;
    button.disabled = false;
    button.textContent = "Keep awake";
    button.setAttribute("aria-pressed", "false");
    if (previous && !previous.released) void previous.release().catch(() => {});
  }
  button.addEventListener("click", async () => {
    if (lock) return reset();
    const current = ++epoch;
    button.disabled = true;
    try {
      const next = await navigator.wakeLock.request("screen");
      if (current !== epoch) return void next.release().catch(() => {});
      lock = next;
      button.textContent = "Awake";
      button.setAttribute("aria-pressed", "true");
      next.addEventListener("release", () => {
        if (lock === next) reset();
      }, { once: true });
    } catch {
      if (current === epoch) warn("Couldn’t keep this screen awake. Sleep may pause transfers.");
    } finally {
      if (current === epoch) button.disabled = false;
    }
  });
  return { button, reset };
}
