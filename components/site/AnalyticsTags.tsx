// The owner's analytics tags, loaded from lib/site-config.json (analyticsTags)
// on the production build only; a preview never loads them.
"use client";

import { useEffect } from "react";
import { installShipsiteFunnel, track } from "../../lib/analytics";
import config from "../../lib/site-config.json";

type Tags = {
  ga4?: string | null;
  clarity?: string | null;
  gtm?: string | null;
  cloudflare?: string | null;
  plausible?: { src?: string | null; domain?: string | null } | null;
};

const tags: Tags = (config as unknown as { analyticsTags?: Tags }).analyticsTags ?? {};
const PRODUCTION = process.env.NEXT_PUBLIC_BUILD_ENV === "production";

declare global {
  interface Window {
    dataLayer?: Record<string, unknown>[];
    gtag?: (...args: unknown[]) => void;
    clarity?: { (...args: unknown[]): void; q?: unknown[][] };
  }
}

function addScript(src: string, attrs: Record<string, string> = {}): void {
  if ([...document.head.querySelectorAll<HTMLScriptElement>("script[src]")].some((s) => s.src === src)) return;
  const s = document.createElement("script");
  s.src = src;
  s.async = true;
  for (const [name, value] of Object.entries(attrs)) s.setAttribute(name, value);
  document.head.appendChild(s);
}

function loadTags(): void {
  const w = window as unknown as {
    dataLayer?: Record<string, unknown>[];
    gtag?: (...args: unknown[]) => void;
    clarity?: { (...args: unknown[]): void; q?: unknown[][] };
  };
  if (tags.ga4) {
    w.dataLayer = w.dataLayer || [];
    w.gtag = function () {
      w.dataLayer!.push(arguments as unknown as Record<string, unknown>);
    };
    w.gtag("js", new Date());
    w.gtag("config", tags.ga4);
    addScript(`https://www.googletagmanager.com/gtag/js?id=${tags.ga4}`);
  }
  if (tags.clarity) {
    w.clarity =
      w.clarity ||
      function () {
        (w.clarity!.q = w.clarity!.q || []).push(arguments as unknown as unknown[]);
      };
    addScript(`https://www.clarity.ms/tag/${tags.clarity}`);
  }
  if (tags.gtm) {
    w.dataLayer = w.dataLayer || [];
    w.dataLayer.push({ "gtm.start": Date.now(), event: "gtm.js" });
    addScript(`https://www.googletagmanager.com/gtm.js?id=${tags.gtm}`);
  }
  if (tags.cloudflare) {
    addScript("https://static.cloudflareinsights.com/beacon.min.js", {
      "data-cf-beacon": JSON.stringify({ token: tags.cloudflare }),
    });
  }
  if (tags.plausible?.src) {
    const attrs: Record<string, string> = {};
    if (tags.plausible.domain) attrs["data-domain"] = tags.plausible.domain;
    addScript(tags.plausible.src, attrs);
  }
}

export default function AnalyticsTags() {
  useEffect(() => {
    if (PRODUCTION) loadTags();
    // The selling funnel: decorates the site's own checkout links and reports
    // the paywall and CTA moments (owner-accounts.md, Events).
    installShipsiteFunnel();
    if (window.location.pathname.replace(/\/$/, "") === "/pricing") track("price_view", { where: "pricing" });
  }, []);
  return null;
}
