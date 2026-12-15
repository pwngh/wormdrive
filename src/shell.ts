import { el } from "./dom";
import { icon, type IconName } from "./icons";
import { isMotionAvailable, isPaused, setOriginalColors, toggleMotion } from "./fx/blackhole";

const sheet = el("dialog", { "aria-labelledby": "sheet-title" });
const session = el("div", { class: "options session-options" });
let originalColors = false;

export function sessionActions(...actions: HTMLElement[]): void {
  session.replaceChildren(...actions);
}

export function closeMenu(): void {
  sheet.close();
  sheet.replaceChildren();
}

export function iconButton(name: IconName, label: string, onclick: () => void, cls = ""): HTMLButtonElement {
  return el("button", { class: "mini " + cls, title: label, "aria-label": label, onclick }, [icon(name)]);
}

// Keep one modal stack and native focus restoration, including nested menu actions.
export function showSheet(title: string, content: HTMLElement, cls = ""): void {
  const heading = el("h3", { id: "sheet-title", tabindex: "-1" }, [title]);
  sheet.className = cls;
  sheet.replaceChildren(
    el("div", { class: "dialog-head" }, [heading, iconButton("x", "Close", closeMenu)]),
    content,
  );
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
  heading.focus({ preventScroll: true });
}

function appearance(): void {
  const choices = ["Copper and slate", "Original colors"].map((label, index) => {
    const selected = originalColors === (index === 1);
    return el("button", {
      "aria-pressed": String(selected),
      onclick: () => {
        originalColors = index === 1;
        setOriginalColors(originalColors);
        closeMenu();
      },
    }, [label, selected ? icon("check") : null]);
  });
  showSheet("Appearance", el("div", { class: "options" }, choices));
}

export function mountTools(): void {
  const ui = document.querySelector<HTMLElement>("#ui")!;
  const motion = iconButton("play", "Play", toggleMotion, "motion");
  const expand = iconButton("frames", "Background only", () => isolate(true), "isolate");
  const menu = iconButton("menu", "Menu", () => {
    showSheet("Wormdrive", el("div", {}, [
      session,
      el("div", { class: "options" }, [
        el("button", { onclick: appearance }, ["Appearance", icon("chev-r")]),
      ]),
    ]), "menu");
  }, "menu-toggle");
  document.querySelector(".tools")!.append(motion, expand, menu);
  document.body.append(sheet);
  sheet.addEventListener("close", () => {
    if (!sheet.open) sheet.replaceChildren();
  });
  sheet.addEventListener("click", (event) => {
    if (event.target !== sheet) return;
    const rect = sheet.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
        event.clientY < rect.top || event.clientY > rect.bottom) closeMenu();
  });
  const sync = () => {
    motion.hidden = !isMotionAvailable();
    motion.title = isPaused() ? "Play" : "Pause";
    motion.setAttribute("aria-label", motion.title);
    motion.replaceChildren(icon(isPaused() ? "play" : "pause"));
  };
  window.addEventListener("motionchange", sync);
  sync();

  function isolate(on: boolean): void {
    ui.inert = on;
    document.body.classList.toggle("clean", on);
    if (!on) expand.focus({ preventScroll: true });
  }
  document.addEventListener("click", (event) => {
    if (ui.inert && !expand.contains(event.target as Node)) isolate(false);
  });
  window.addEventListener("keydown", (event) => {
    if (event.repeat || event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey ||
        document.querySelector("dialog[open]") ||
        (event.target instanceof Element && event.target.closest("input,textarea,select,[contenteditable]"))) return;
    if (event.key === "Escape" && ui.inert) isolate(false);
    if (event.key.toLowerCase() === "h") isolate(!ui.inert);
    if (ui.inert && event.key === " ") {
      event.preventDefault();
      toggleMotion();
    }
  });
}
