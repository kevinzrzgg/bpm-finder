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
  if (tags.clarity && typeof w.clarity === "function") w.clarity("set", name, String(props.value ?? ""));
}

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

// The selling funnel (owner-accounts.md, Events): decorates the site's own
// checkout links with the session's ref and reports paywall_shown and cta_click.
type FunnelWindow = Window & { __shipsiteFunnel?: unknown };
export function installShipsiteFunnel(): unknown {
  if (typeof window === "undefined" || typeof document === "undefined") return null;
  const w = window as FunnelWindow;
  if (w.__shipsiteFunnel) return w.__shipsiteFunnel;
  const MOMENTS = ["wait", "limit", "result", "export", "return", "page"];
  const TAG = /^[a-z0-9][a-z0-9_.-]{0,39}$/i;
  const VARIANT = /^(?:[a-z0-9][a-z0-9_.-]{0,39}|[a-z][a-z0-9_]{2,15}:[a-z][a-z0-9_]{0,7}(?:,[a-z][a-z0-9_]{2,15}:[a-z][a-z0-9_]{0,7})*)$/;
  const ref = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  const state = { version: "selling-funnel.v1", ref, events: [] as unknown[] };
  w.__shipsiteFunnel = state;
  const own = (el: Element): EventProps => {
    const out: EventProps = {};
    const moment = el.getAttribute("data-shipsite-moment");
    if (moment && MOMENTS.includes(moment)) out.moment = moment;
    const offer = el.getAttribute("data-shipsite-offer");
    if (offer && TAG.test(offer)) out.offer_id = offer;
    const variant = el.getAttribute("data-shipsite-variant");
    if (variant && variant.length <= 80 && VARIANT.test(variant)) out.variant = variant;
    return out;
  };
  const tagsOf = (el: Element): EventProps => {
    const out = own(el);
    const wall = el.closest("[data-shipsite-paywall]");
    if (wall && wall !== el) {
      const tags = own(wall);
      for (const key in tags) if (!(key in out)) out[key] = tags[key];
    }
    return out;
  };
  const report = (name: string, props: EventProps) => {
    const body: EventProps = { ...props, ref };
    state.events.push({ name, props: body, at: new Date().toISOString() });
    try { track(name, body); } catch { /* telemetry is best-effort */ }
  };
  const decorate = (a: Element) => {
    const href = a.getAttribute && a.getAttribute("href");
    if (!href) return;
    try {
      const url = new URL(href, window.location.href);
      if (url.origin !== window.location.origin) return;
      const t = tagsOf(a);
      url.searchParams.set("sfr", ref);
      if (t.offer_id) url.searchParams.set("offer", String(t.offer_id));
      if (t.variant) url.searchParams.set("variant", String(t.variant));
      if (t.moment) url.searchParams.set("moment", String(t.moment));
      const next = url.pathname + url.search + url.hash;
      if (href !== next) a.setAttribute("href", next);
    } catch { /* leave the link as it is */ }
  };
  const shown = (el: Element): boolean => {
    if (el.closest("[hidden]") || el.closest("[aria-hidden=true]")) return false;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) return false;
    const s = getComputedStyle(el);
    return s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity || 1) > 0;
  };
  const showing = new WeakSet<Element>();
  const scan = () => {
    document.querySelectorAll("[data-shipsite-paywall]").forEach((el) => {
      const now = shown(el);
      if (now && !showing.has(el)) { showing.add(el); report("paywall_shown", tagsOf(el)); }
      else if (!now && showing.has(el)) showing.delete(el);
    });
    document.querySelectorAll("a[data-shipsite-cta]").forEach(decorate);
  };
  document.addEventListener("click", (event) => {
    const target = event.target as Element | null;
    const el = target && target.closest ? target.closest("[data-shipsite-cta]") : null;
    if (!el) return;
    const a = el.closest("a[href]");
    if (a) decorate(a);
    report("cta_click", tagsOf(el));
  }, true);
  let pending = false;
  const later = () => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; scan(); });
  };
  new MutationObserver(later).observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden", "class", "style", "open", "data-state", "aria-hidden"] });
  document.addEventListener("transitionend", later, true);
  document.addEventListener("animationend", later, true);
  window.addEventListener("load", later);
  scan();
  return state;
}

export function trackOnPageHide(name: string, props: EventProps = {}): void {
  if (typeof window === "undefined") return;
  try {
    const w = window as unknown as { __shipsiteEvents?: unknown[] };
    if (!w.__shipsiteEvents) w.__shipsiteEvents = [];
    w.__shipsiteEvents.push({ name, path: window.location.pathname, props, at: new Date().toISOString() });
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

