/**
 * Section rail behaviour (SectionRail.astro): which section is current (aria-current, drawn as
 * the crosshair), reading progress down the rail, and a smooth return for "00 TOP".
 */
export function initSectionRail(): void {
  const rail = document.querySelector<HTMLElement>("[data-rail]");
  if (!rail) return;
  const links = [...rail.querySelectorAll<HTMLAnchorElement>("a[data-sec]")];
  const prog = rail.querySelector<HTMLElement>("[data-rail-prog]");
  const sp = document.querySelector<HTMLElement>("[data-rail-sp]");
  const setCur = (id: string) => {
    for (const a of links) {
      if (a.dataset.sec === id) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    }
  };
  setCur("top");

  // TOP: back to the first screen without leaving "#top" in the address bar.
  links
    .find((a) => a.dataset.sec === "top")
    ?.addEventListener("click", (e) => {
      e.preventDefault();
      scrollTo({ top: 0, behavior: "smooth" });
      history.replaceState(null, "", location.pathname + location.search);
    });

  // A section is current while it crosses the band just above the middle of the viewport; the
  // first screen is "top".
  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) if (e.isIntersecting) setCur(e.target.id);
    },
    { rootMargin: "-40% 0px -55% 0px" },
  );
  for (const a of links) {
    const id = a.dataset.sec;
    const el = id && id !== "top" ? document.getElementById(id) : null;
    if (el) io.observe(el);
  }
  const hero = document.querySelector(".hero");
  if (hero) {
    new IntersectionObserver(
      ([e]) => {
        if (e?.isIntersecting && e.intersectionRatio > 0.5) setCur("top");
      },
      { threshold: [0.5] },
    ).observe(hero);
  }

  let atEnd = false;
  const onScroll = () => {
    const max = document.documentElement.scrollHeight - innerHeight;
    const p = max > 0 ? Math.min(1, scrollY / max) : 0;
    if (prog) prog.style.height = `calc((100% - 28px) * ${p.toFixed(3)})`;
    if (sp) sp.style.height = `${(p * 100).toFixed(1)}%`;
    // The last section never reaches the middle band: at the bottom of the page it is current.
    const end = max > 0 && scrollY >= max - 4;
    if (end && !atEnd) setCur(links[links.length - 1]?.dataset.sec ?? "");
    atEnd = end;
  };
  addEventListener("scroll", onScroll, { passive: true });
  onScroll();
}
