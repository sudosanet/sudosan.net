/**
 * First-screen motion (user decisions 2026-12-02, mock "F1-C2"):
 * - The HUD belongs to the first screen: it fades out as the visitor scrolls (`--fs-fade`,
 *   global.css), instead of sliding over the fixed sky like loose text.
 * - Scrolling during the CSS entrance (global.css `.fs-in`) finishes it at once (`.fs-done`).
 * - Panels below lock on as they come into view: corner brackets snap in, then frame and content
 *   fade in; section labels decode from random glyphs ("C2", same idiom as the satellite tags).
 * Everything here is progressive: without JS nothing is hidden, and reduced motion skips it all.
 */
const GLYPHS = "ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#%<>/*+=";

/** Text decodes left → right from random glyphs (text nodes only; markup untouched). */
function decode(el: HTMLElement, durationMs = 500): void {
  const nodes: [Text, string][] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent ?? "";
    if (text.trim()) nodes.push([n as Text, text]);
  }
  const t0 = performance.now();
  const tick = (t: number) => {
    const p = Math.min(1, (t - t0) / durationMs);
    for (const [node, text] of nodes) {
      node.textContent = [...text]
        .map((c, i) =>
          c === " " || i / text.length < p ? c : GLYPHS[(Math.random() * GLYPHS.length) | 0],
        )
        .join("");
    }
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function setupReveal(): void {
  const labels = [...document.querySelectorAll<HTMLElement>("#main .section > .label")];
  const panels = [
    ...document.querySelectorAll<HTMLElement>(
      "#main .about-grid, #main .card.panel, #main .panel.link",
    ),
  ];
  for (const p of panels) {
    p.classList.add("fs-lock");
    for (const corner of ["tl", "tr", "bl", "br"]) {
      const b = document.createElement("i");
      b.className = `fs-lock-brk ${corner}`;
      b.setAttribute("aria-hidden", "true");
      p.appendChild(b);
    }
  }
  // Group by parent: each group reveals in sequence when its container comes into view.
  const groups = new Map<Element, HTMLElement[]>();
  for (const el of [...labels, ...panels]) {
    const parent = el.parentElement;
    if (!parent) continue;
    if (!groups.has(parent)) groups.set(parent, []);
    groups.get(parent)?.push(el);
  }
  const show = (el: HTMLElement) => {
    if (el.classList.contains("label")) decode(el);
    else el.classList.add("on");
  };
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        // In view, or already scrolled past (fast scroll / restored position).
        if (!e.isIntersecting && e.boundingClientRect.top > 0) continue;
        io.unobserve(e.target);
        const past = !e.isIntersecting;
        groups.get(e.target)?.forEach((el, i) => {
          if (past) show(el);
          else setTimeout(() => show(el), i * 120);
        });
      }
    },
    { rootMargin: "0px 0px -12% 0px" },
  );
  for (const parent of groups.keys()) io.observe(parent);
}

export function initFirstScreen(): void {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const root = document.documentElement;
  const finishEntrance = () => root.classList.add("fs-done");
  const onScroll = () => {
    const y = scrollY;
    if (y > 0) finishEntrance();
    // Gone by ~22% of a screen height of scrolling.
    const fade = Math.max(0, 1 - y / (innerHeight * 0.22));
    root.style.setProperty("--fs-fade", fade.toFixed(3));
  };
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
  setupReveal();
}
