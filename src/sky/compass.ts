/**
 * Device compass for the background view (user request 2026-12-01): on a phone/tablet where the
 * visitor granted precise location, the background camera faces the direction the device points.
 *
 * iOS: `DeviceOrientationEvent.requestPermission()` must be called inside the user gesture (the
 * "precise location" button), so `requestCompass()` is invoked synchronously from that click;
 * heading = `webkitCompassHeading` (clockwise from north). Android/Chromium: the
 * `deviceorientationabsolute` event, heading = 360° − alpha. Both are corrected for the screen
 * orientation. Nothing is stored or sent anywhere.
 */
type OrientationEventCtor = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<"granted" | "denied">;
};
type CompassEvent = DeviceOrientationEvent & { webkitCompassHeading?: number };

export function compassSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    "DeviceOrientationEvent" in window &&
    matchMedia("(pointer: coarse)").matches
  );
}

/** Current heading callback; the orientation listener is added once and calls the latest. */
let headingCb: ((deg: number) => void) | null = null;
let listening = false;

/**
 * Ask for the compass (call from a user gesture: the permission request runs synchronously,
 * before the first await). Resolves `true` once permission is granted (or not needed); then
 * `onHeading(deg)` is called on every reading. Repeated calls replace the callback; the
 * orientation listener is only ever added once.
 */
export async function requestCompass(onHeading: (deg: number) => void): Promise<boolean> {
  if (!compassSupported()) return false;
  const ctor = DeviceOrientationEvent as OrientationEventCtor;
  try {
    const state = ctor.requestPermission ? await ctor.requestPermission() : "granted";
    if (state !== "granted") return false;
  } catch {
    return false;
  }
  headingCb = onHeading;
  if (listening) return true;
  listening = true;
  const screenAngle = () => (screen.orientation?.angle ?? 0) % 360;
  const absolute = "ondeviceorientationabsolute" in window;
  const handler = (ev: Event) => {
    const e = ev as CompassEvent;
    let h: number | null = null;
    if (typeof e.webkitCompassHeading === "number") h = e.webkitCompassHeading;
    else if (e.alpha !== null && (absolute || e.absolute)) h = 360 - e.alpha;
    if (h === null || !Number.isFinite(h)) return;
    headingCb?.((((h + screenAngle()) % 360) + 360) % 360);
  };
  addEventListener(absolute ? "deviceorientationabsolute" : "deviceorientation", handler);
  return true;
}
