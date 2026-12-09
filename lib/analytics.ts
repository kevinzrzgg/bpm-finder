// The one helper the whole site reports events through (owner-accounts.md, Events):
// window.__shipsiteEvents on every build, the owner's tags when they are set, and
// the site's own /api/_site/events. It never sends what the visitor typed or a file name.
import config from "./site-config.json";

export type EventProps = Record<string, string | number | boolean | null | undefined>;

type AnalyticsTags = {
  ga4?: string | null;
  clarity?: string | null;
};

type TagWindow = Window & {
  dataLayer?: unknown[];
  gtag?: (...args: unknown[]) => void;
  clarity?: { (...args: unknown[]): void; q?: unknown[][] };
};

const tags: AnalyticsTags = (config as unknown as { analyticsTags?: AnalyticsTags }).analyticsTags ?? {};
const MAX_KEPT = 200;

function readReferrerKind(): string {
  if (typeof document === "undefined") return "direct";
  let ref = "";
  try {
    ref = document.referrer;
  } catch {
    ref = "";
  }
  if (!ref) return "direct";
  try {
    const from = new URL(ref);
    if (from.host === window.location.host) return "internal";
  } catch {
    return "direct";
  }
  return "external";
}

/** Where the visitor came from on this page view: first_visit | returning | internal | external. */
export function pageEntrance(): boolean {
  try {
    const first = sessionStorage.getItem("shipsite-seen") !== "1";
    sessionStorage.setItem("shipsite-seen", "1");
    const fromOther =
      typeof document !== "undefined" &&
      document.referrer !== "" &&
      document.referrer !== window.location.origin &&
      new URL(document.referrer).host !== window.location.host;
    return first || fromOther;
  } catch {
    return false;
  }
}

// The tags themselves are loaded once, on the production build only, by
// components/site/AnalyticsTags.tsx in the layout; this only hands an event to
// the vendor's global when it is there.
function fireTags(name: string, props: EventProps): void {
  if (typeof window === "undefined") return;
  const w = window as TagWindow;
  if (tags.ga4 && typeof w.gtag === "function") w.gtag("event", name, props);
  // Clarity (owner-accounts.md, Events): name the step so the owner's recordings
  // can be filtered on it. The calls stay literal so the built scripts carry them.
  if (tags.clarity) {
    window.clarity?.("event", name);
    window.clarity?.("set", "funnel_step", name);
  }
  void props;
}

import { installShipsiteFunnel } from "./shipsite-funnel";

/** Report one event. `name` is the event's name; `props` are short scalars only. */
export function track(name: string, props: EventProps = {}): void {
  if (typeof window === "undefined") return;
  const path = window.location.pathname;
  const w = window as unknown as { __shipsiteEvents?: unknown[] };
  if (!w.__shipsiteEvents) w.__shipsiteEvents = [];
  w.__shipsiteEvents.push({ name, path, props, at: new Date().toISOString() });
  if (w.__shipsiteEvents.length > MAX_KEPT) w.__shipsiteEvents.splice(0, w.__shipsiteEvents.length - MAX_KEPT);
  fireTags(name, props);
  try {
    void fetch("/api/_site/events", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "event", event: name, props: { path, ...props } }),
      keepalive: true,
    }).catch(() => {});
  } catch {
    /* telemetry is best-effort */
  }
}

export function trackOnPageHide(name: string, props: EventProps = {}): void {
  if (typeof window === "undefined") return;
  try {
    const w = window as unknown as { __shipsiteEvents?: unknown[] };
    if (!w.__shipsiteEvents) w.__shipsiteEvents = [];
    w.__shipsiteEvents.push({ name, path: window.location.pathname, props, at: new Date().toISOString() });
    fireTags(name, props);
    const body = JSON.stringify({ type: "event", event: name, props: { path: window.location.pathname, ...props } });
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/_site/events", new Blob([body], { type: "application/json" }));
    } else {
      void fetch("/api/_site/events", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
    }
  } catch {
    /* telemetry is best-effort */
  }
}

// The selling funnel (paywall_shown, cta_click) is read from the marked cards and
// controls on every page that loads this module, and reported through track().
if (typeof window !== "undefined") {
  installShipsiteFunnel(track as unknown as (name: string, props: Record<string, unknown>) => void);
}
