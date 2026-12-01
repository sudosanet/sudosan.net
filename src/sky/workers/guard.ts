/**
 * A comlink call never settles if the worker's module fails to load or the worker crashes:
 * race it against the worker's error event and a timeout so callers can fall back.
 */
export async function withWorker<T>(
  worker: Worker,
  timeoutMs: number,
  call: Promise<T>,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onError: ((e: Event) => void) | undefined;
  const failed = new Promise<never>((_, reject) => {
    onError = (e: Event) => {
      e.preventDefault();
      reject(new Error(`worker failed: ${(e as ErrorEvent).message ?? e.type}`));
    };
    worker.addEventListener("error", onError);
    timer = setTimeout(
      () => reject(new Error(`worker timed out after ${timeoutMs} ms`)),
      timeoutMs,
    );
  });
  try {
    return await Promise.race([call, failed]);
  } finally {
    clearTimeout(timer);
    if (onError) worker.removeEventListener("error", onError);
  }
}
