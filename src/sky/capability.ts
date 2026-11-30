/** Tiny, dependency-free capability probe (shipped in the initial bundle). */
export function hasGpu(): boolean {
  if ("gpu" in navigator && (navigator as Navigator & { gpu?: unknown }).gpu) return true;
  try {
    const c = document.createElement("canvas");
    return !!c.getContext("webgl2");
  } catch {
    return false;
  }
}

export type RendererLabel = "WebGPU" | "WebGL2" | "STATIC";

export function setRendererLabel(label: RendererLabel): void {
  const el = document.querySelector("[data-renderer]");
  if (el) el.textContent = label;
  document.documentElement.classList.toggle("sky-live", label !== "STATIC");
  document.documentElement.classList.toggle("sky-static", label === "STATIC");
}

export function markStatic(): void {
  setRendererLabel("STATIC");
}
