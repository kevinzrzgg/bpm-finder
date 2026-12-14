// The site's own visitor id for abandoned-checkout recovery: a random hex
// label in this browser's localStorage. It identifies only this device for
// showing the visitor the plan they left at checkout; it is not a cookie the
// backend sets and carries no personal data. Absent (private mode, cleared
// storage) every recovery feature quietly turns off.
const KEY = "ss_vid";
const VID_RE = /^[0-9a-f]{32}$/;

export function getVisitorId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const saved = window.localStorage.getItem(KEY);
    if (saved && VID_RE.test(saved)) return saved;
    const c = window.crypto;
    const fresh = c?.randomUUID
      ? c.randomUUID().replace(/-/g, "")
      : Array.from(c.getRandomValues(new Uint8Array(16)))
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
    if (!VID_RE.test(fresh)) return null;
    window.localStorage.setItem(KEY, fresh);
    return fresh;
  } catch {
    return null;
  }
}
