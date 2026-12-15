/**
 * @pwngh/wormdrive
 *
 * Copyright (c) Preston Neal
 * Licensed under the MIT license in LICENSE.
 */

import "./backdrop.css";
import type { createOrbit } from "./orbit";

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
let paused = reduced.matches;
let available = true;
let original = false;
let motion: { refresh(): void; surge(): void; collapse(): void } | undefined;

export function isMotionAvailable(): boolean {
  return available;
}

export function isPaused(): boolean {
  return paused || !available;
}

function setPaused(value: boolean): void {
  paused = value;
  motion?.refresh();
  window.dispatchEvent(new Event("motionchange"));
}

export function toggleMotion(): boolean {
  if (available) setPaused(!paused);
  return isPaused();
}

export function setOriginalColors(value: boolean): void {
  original = value;
  motion?.refresh();
}

export function warpBurst(): void {
  if (!isPaused()) motion?.surge();
}

export function collapseBurst(): void {
  if (!isPaused()) motion?.collapse();
}

const clamp = (n: number) => Math.max(0, Math.min(1, n));
const bell = (x: number, width: number) => Math.exp(-(x * x) / (width * width));
function smooth(start: number, end: number, time: number): number {
  const t = clamp((time - start) / (end - start));
  return t * t * (3 - 2 * t);
}

// Acceleration on capture is integrated into phase, so a second drop or a
// long idle period never makes the dust jump backwards.
const advance = (elapsed: number) => 1.5 * smooth(0, 0.97, elapsed) + 0.21 * Math.min(8, elapsed);

// The aperture in the unmodified 1586 x 992 plate is at (1094, 500), r=230.
// All three layers (fallback, shader, and interactive DOM) share one anchor.
function measure(film: HTMLElement, page: string, clean: boolean) {
  const { width, height, top } = film.getBoundingClientRect();
  const mobile = width < 790 && !(width >= 500 && width > height);
  if (!mobile) {
    return {
      width, height, x: width * (clean ? 0.69 : 0.724), y: height * 0.497,
      radius: Math.max(Math.min(height * 0.234, width * 0.161), width * 0.149),
    };
  }
  if (clean) {
    return { width, height, x: width / 2, y: height / 2, radius: Math.min(width * 0.31, height * 0.24) };
  }
  const visible = (selector: string) => Array.from(document.querySelectorAll(selector))
    .find((element) => element.getClientRects().length)?.getBoundingClientRect();
  if (page === "stage" || page === "drive") {
    const title = visible("main h2");
    const y = title ? title.top - top + title.height * 0.28 : height * 0.17;
    return { width, height, x: width * 0.908, y, radius: Math.min(width * 0.184, 72) };
  }
  const upper = visible(page === "live" ? "main .manage" : "main p.intro");
  const lower = visible(page === "live" ? "main .permission" : page === "home" ? "main .choices .primary" : "main .primary");
  const start = upper ? upper.bottom - top : height * 0.32;
  const end = lower ? lower.top - top : height * 0.83;
  const gap = end - start;
  return {
    width, height, x: width / 2, y: (start + end) / 2,
    radius: Math.max(50, Math.min(width * 0.266, gap * 0.34, Math.max(width * 0.241, gap * 0.26))),
  };
}

/** Mount once per tab. The static plate also covers slow GL startup and context loss. */
export function initBlackhole(): void {
  const film = document.querySelector<HTMLElement>(".film");
  const canvas = film?.querySelector("canvas");
  const root = document.getElementById("app");
  if (!film || !canvas || !root || motion) return;
  mount(film, canvas, root);
}

function mount(film: HTMLElement, canvas: HTMLCanvasElement, root: HTMLElement): void {
  const center = document.getElementById("center");

  const plate = new Image();
  plate.alt = "";
  plate.src = "/background-b.png";
  canvas.hidden = true;
  film.prepend(plate);

  let render: ReturnType<typeof createOrbit> = null;
  let viewport = measure(film, document.body.dataset.page ?? "home", false);
  let page = "";
  let clean = false;
  let onScreen = true;
  let collapsing = false;
  let held = false;
  let hovering = false;
  let pointerX = 0, pointerY = 0, driftX = 0, driftY = 0, pull = 0;
  let time = 0, course = 0, mixed = Number(original);
  let surgeAt = -100, collapseAt = -100;
  let frameId = 0, previous = 0;
  let pixelBudget = 2_900_000, frames = 0, slowFrames = 0;

  function position(x: number, y: number): void {
    if (!center) return;
    center.style.left = x + "px";
    center.style.top = y - viewport.radius * 0.17 + "px";
  }

  function draw(): void {
    const { width, height, radius } = viewport;
    if (!render || !width || !height) return;

    const elapsed = time - surgeAt;
    const ending = time - collapseAt;
    const flash = bell(elapsed - 0.34, 0.43);
    const collapse = smooth(0, 0.91, ending) * (1 - smooth(1.08, 2.27, ending));
    const stream = (page === "live" || page === "drive")
      ? smooth(0, 0.49, elapsed) * (1 - smooth(7.6, 8, elapsed)) : 0;
    const scale = radius * (1 + 0.042 * pull + 0.054 * flash + 0.017 * stream) * (1 - 0.996 * collapse);
    const distance = radius * (0.032 + 0.074 * pull);
    const x = viewport.x + distance * driftX;
    const y = viewport.y + distance * driftY;
    position(x, y);
    const ratio = canvas.width / width;
    render({
      x: x * ratio, y: y * canvas.height / height, scale: Math.max(1, scale * ratio),
      time, phase: time + course + (surgeAt >= 0 ? advance(elapsed) : 0),
      flare: flash + 0.28 * bell(elapsed - 0.97, 0.39) + 0.45 * bell(ending - 0.34, 0.39),
      blast: 1 + elapsed * 2.6, stream, pull, mixed, grav: bell(ending - 0.93, 0.113),
    });
  }

  function schedule(): void {
    if (render && !frameId && onScreen && !document.hidden && !isPaused()) {
      frameId = requestAnimationFrame(frame);
    }
  }

  function frame(now: number): void {
    frameId = 0;
    const gap = previous ? now - previous : 0;
    if (gap > 0 && gap < 13) {
      schedule();
      return;
    }
    previous = now;
    const dt = Math.min(0.06, gap / 1000);
    time += dt;
    const damp = 1 - Math.exp(-dt * 5.8);
    pull += ((held ? 1 : hovering ? 0.31 : 0) - pull) * damp;
    driftX += (pointerX - driftX) * damp;
    driftY += (pointerY - driftY) * damp;
    mixed += (Number(original) - mixed) * damp * 1.45;

    // Drop internal resolution on sustained slow frames. Neither DOM layout
    // nor the transfer UI relies on GPU performance.
    if (gap > 26) slowFrames++;
    if (++frames >= 140) {
      const pixels = canvas.width * canvas.height;
      if (slowFrames > 60 && pixels > 950_000) {
        pixelBudget = Math.max(950_000, pixels * 0.68);
        frames = slowFrames = 0;
        layout();
        return;
      }
      frames = slowFrames = 0;
    }
    draw();
    schedule();
  }

  function layout(): void {
    const nextPage = document.body.dataset.page ?? "home";
    const nextClean = document.body.classList.contains("clean");
    const previousView = viewport;
    const switched = page !== nextPage || clean !== nextClean;
    page = nextPage;
    clean = nextClean;
    if (page !== "home" || clean) hovering = false;
    held = root.classList.contains("dragging");
    const nextCollapse = root.classList.contains("collapse");
    if (nextCollapse && !collapsing) collapseBurst();
    collapsing = nextCollapse;
    viewport = measure(film, page, clean);
    const { width, height, radius, x, y } = viewport;
    if (!width || !height) return;
    if (switched || previousView.width !== width || previousView.height !== height) {
      pointerX = pointerY = 0;
      if (isPaused()) driftX = driftY = pull = 0;
    }
    center?.style.setProperty("--unit", String(Math.min(1.18, radius / 180)));
    position(x, y);
    const factor = radius / 230;
    plate.style.width = 1586 * factor + "px";
    plate.style.left = x - 1094 * factor + "px";
    plate.style.top = y - 500 * factor + "px";
    // Mirror the shader's right-edge fade on short and square screens.
    const overscan = (x + 492 * factor - width) / radius;
    const feather = 0.101 * (1 - smooth(-0.2, 0.18, overscan));
    plate.style.setProperty("--edge", (1 - feather) * 100 + "%");
    const ratio = Math.min(devicePixelRatio, 1.8, Math.sqrt(pixelBudget / (width * height)));
    if (canvas.width !== Math.round(width * ratio)) canvas.width = Math.round(width * ratio);
    if (canvas.height !== Math.round(height * ratio)) canvas.height = Math.round(height * ratio);
    refresh();
  }

  function refresh(): void {
    if (frameId) cancelAnimationFrame(frameId);
    previous = frameId = 0;
    if (isPaused()) {
      // Freeze in place unless pausing mid-collapse would leave a pinprick.
      collapseAt = -100;
      mixed = Number(original);
    }
    plate.style.filter = original ? "none" : "saturate(.62) brightness(.91)";
    if (document.hidden || !onScreen) return;
    draw();
    schedule();
  }

  motion = {
    refresh,
    surge() {
      if (surgeAt >= 0) course += advance(time - surgeAt);
      surgeAt = time;
      collapseAt = -100;
    },
    collapse() {
      if (surgeAt >= 0) course += advance(time - surgeAt);
      collapseAt = time;
      surgeAt = -100;
    },
  };

  function aim(event: MouseEvent): void {
    pointerX = Math.max(-1, Math.min(1, (event.clientX / innerWidth - 0.58) * 2.2));
    pointerY = (event.clientY / innerHeight - 0.5) * 2;
  }
  window.addEventListener("pointermove", aim, { passive: true });
  window.addEventListener("dragover", aim, { passive: true });
  document.addEventListener("pointerleave", () => { pointerX = pointerY = 0; });
  center?.addEventListener("pointerenter", () => { hovering = page === "home"; });
  center?.addEventListener("pointerleave", () => { hovering = false; });
  reduced.addEventListener("change", (e) => { if (e.matches) setPaused(true); });
  document.addEventListener("visibilitychange", refresh);
  const visibility = new IntersectionObserver(([entry]) => {
    if (entry && entry.isIntersecting !== onScreen) {
      onScreen = entry.isIntersecting;
      refresh();
    }
  });
  visibility.observe(film);
  const observer = new ResizeObserver(layout);
  observer.observe(film);
  observer.observe(root);
  for (const anchor of root.querySelectorAll(".intro, .choices, .manage, .permission, h2, .primary")) {
    observer.observe(anchor);
  }
  // Repeated dragover events can set the same class many times per frame.
  // Avoid restarting the clock until the actual layout or pull state changes.
  const phases = new MutationObserver(() => {
    if (page !== document.body.dataset.page || clean !== document.body.classList.contains("clean")
      || held !== root.classList.contains("dragging") || collapsing !== root.classList.contains("collapse")) {
      layout();
    }
  });
  phases.observe(document.body, { attributes: true, attributeFilter: ["data-page", "class"] });
  phases.observe(root, { attributes: true, attributeFilter: ["class"] });
  window.addEventListener("resize", layout);
  void document.fonts.ready.then(layout);

  function install(renderer: ReturnType<typeof createOrbit>): void {
    render = renderer;
    canvas.hidden = !render;
    plate.hidden = !!render;
    available = !!render;
    if (!render) {
      driftX = driftY = pull = 0;
      position(viewport.x, viewport.y);
    }
    refresh();
    window.dispatchEvent(new Event("motionchange"));
  }
  canvas.addEventListener("webglcontextlost", (event) => {
    event.preventDefault();
    install(null);
  });
  layout();

  // Keep shader code and WebGL compilation out of the initial UI render.
  void plate.decode().then(async () => {
    const { createOrbit } = await import("./orbit");
    const boot = () => {
      try {
        install(createOrbit(canvas, plate));
      } catch {
        install(null);
      }
    };
    canvas.addEventListener("webglcontextrestored", boot);
    if (typeof window.requestIdleCallback === "function") window.requestIdleCallback(boot, { timeout: 600 });
    else setTimeout(boot, 0);
  }).catch(() => install(null));
}
