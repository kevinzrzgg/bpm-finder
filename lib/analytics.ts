// The one helper the whole site reports events through (owner-accounts.md, Events):
// window.__shipsiteEvents on every build, the owner's tags when they are set, and
// the site's own /api/_site/events. It never sends what the visitor typed or a file name.
import config from "./site-config.json";

export type EventProps = Record<string, string | number | boolean | null | undefined>;

type AnalyticsTags = {
  gtagId?: string | null;
  plausibleDomain?: string | null;
  clarityProjectId?: string | null;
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

function loadScript(id: string, src: string, inline?: string): void {
  if (typeof document === "undefined" || document.getElementById(id)) return;
  const s = document.createElement("script");
  s.id = id;
  s.async = true;
  if (inline) s.textContent = inline;
  else s.src = src;
  document.head.appendChild(s);
}

function fireTags(name: string, props: EventProps): void {
  if (typeof window === "undefined") return;
  const w = window as unknown as Record<string, unknown>;
  if (tags.gtagId) {
    if (!w.dataLayer) {
      w.dataLayer = [];
      loadScript("shipsite-gtag-src", `https://www.googletagmanager.com/gtag/js?id=${tags.gtagId}`);
      loadScript(
        "shipsite-gtag-cfg",
        "",
        `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}gtag('js',new Date());gtag('config','${tags.gtagId}',{send_page_view:false});`
      );
    }
    w.dataLayer = (w.dataLayer as unknown[]).concat([[name, props]]);
    const g = w.gtag as undefined | ((...a: unknown[]) => void);
    if (typeof g === "function") g("event", name, props);
  }
  if (tags.clarityProjectId && typeof (w.clarity as undefined | ((...a: unknown[]) => void)) === "function") {
    (w.clarity as (...a: unknown[]) => void)("set", name, String(props.value ?? ""));
  }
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

/** Load the owner's page tags once (only when an id is set in lib/site-config.json). */
export function loadPageTags(): void {
  if (typeof document === "undefined") return;
  if (tags.plausibleDomain) {
    loadScript("shipsite-plausible", `https://plausible.io/js/script.js`);
    const el = document.getElementById("shipsite-plausible");
    if (el) el.setAttribute("data-domain", tags.plausibleDomain);
  }
  if (tags.clarityProjectId) {
    loadScript(
      "shipsite-clarity",
      "",
      `(function(c,l,a,r,i,t,y){c[a]=c[a]||function(){(c[a].q=c[a].q||[]).push(arguments)};t=l.createElement(r);t.async=1;t.src="https://www.clarity.ms/tag/"+i;y=l.getElementsByTagName(r)[0];y.parentNode.insertBefore(t,y);})(window,document,"clarity","script","${tags.clarityProjectId}");`
    );
  }
}
