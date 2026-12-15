import { el } from "./dom";
import { closeMenu, showSheet } from "./shell";

export function confirmAction(label: string, warning: string, act: () => void): HTMLElement {
  const trigger = el("button", { class: "danger", "aria-haspopup": "dialog" }, [label]);
  trigger.addEventListener("click", () => {
    const cancel = el("button", { class: "quiet", onclick: closeMenu }, ["Cancel"]);
    const confirm = el("button", {
      class: "primary", "aria-label": "Confirm " + label.toLowerCase(),
      onclick: () => {
        closeMenu();
        act();
      },
    }, [label]);
    showSheet(label + "?", el("div", {}, [
      el("p", {}, [warning]),
      el("div", { class: "actions confirm-action" }, [cancel, confirm]),
    ]));
    // A held Enter key must never approve the destructive choice.
    cancel.focus();
  });
  return trigger;
}
