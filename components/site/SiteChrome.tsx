"use client";

// The site's chrome: header (skip link, brand mark from config.brandLogo when
// it is set, nav grouped close, the tool CTA on the right, a phone menu) and
// footer (config.footerGroups, footerNote, copyright). Words come from
// lib/ui-strings.ts; nav, footer groups and the brand mark's file name come
// from the config prop. aria-current comes from usePathname, not from the
// path each page passes (currentPath stays accepted as an optional prop).
// TaskEventObserver watches every [data-capability][data-operation=tool-spec]
// root and posts task_start / task_complete / task_error once per state change
// to the site's own event route.

import { useEffect, useId, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { pageEntrance, track } from "../../lib/analytics";
import type { SiteConfig } from "../../lib/site-config";
import type { UiStrings } from "../../lib/ui-strings";

function normalizePath(p: string | null | undefined): string {
  if (!p || p === "/") return "/";
  return p.endsWith("/") ? p : `${p}/`;
}

function BrandMark() {
  return (
    <svg width="28" height="28" viewBox="0 0 40 40" aria-hidden="true">
      <rect x="0" y="0" width="40" height="40" rx="9" fill="#18221d" />
      <rect x="9" y="21" width="4.5" height="10" rx="2" fill="#93c6b4" />
      <rect x="15.5" y="16" width="4.5" height="15" rx="2" fill="#93c6b4" />
      <rect x="22" y="9" width="4.5" height="22" rx="2" fill="#d9f24d" />
      <rect x="28.5" y="18" width="4.5" height="13" rx="2" fill="#93c6b4" />
    </svg>
  );
}

type Me = { signed_in: boolean; email: string | null; plan?: string; name?: string | null; picture?: string | null };

function displayName(me: Me): string {
  const name = (me.name ?? "").trim();
  // Never the email, or a piece of it, as the visible label.
  return name || "Account";
}

function AccountMenu({ me, strings, onNavigate }: { me: Me; strings: UiStrings; onNavigate?: () => void }) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const pathname = usePathname();
  const name = displayName(me);
  const letter = name.charAt(0).toUpperCase() || "A";
  const showUpgrade = (me.plan ?? "free") === "free";

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="account-menu" ref={root} data-shipsite-plan={me.plan ?? undefined}>
      <button
        type="button"
        className="account-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        aria-label={strings.accountMenu}
        title={me.email ?? undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {me.picture ? (
          <img className="account-avatar" src={me.picture} alt="" width={32} height={32} />
        ) : (
          <span className="account-avatar" aria-hidden="true">
            {letter}
          </span>
        )}
        <span className="account-id">
          <span className="account-name">{name}</span>
          {showUpgrade ? <span className="account-nudge">{strings.upgradeToPro}</span> : null}
        </span>
        <svg className="account-chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open ? (
        <div className="account-dropdown" id={menuId} role="menu">
          <a role="menuitem" href="/account/" onClick={() => { setOpen(false); onNavigate?.(); }}>
            {strings.accountLink}
          </a>
          {showUpgrade ? (
            <a
              role="menuitem"
              className="account-upgrade"
              href="/pricing/"
              onClick={() => { setOpen(false); onNavigate?.(); }}
            >
              {strings.upgradeToPro}
            </a>
          ) : null}
          <form action="/api/auth/signout" method="post">
            <button role="menuitem" type="submit">
              {strings.signOut}
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}

function NavDropdown({
  label,
  items,
  here,
}: {
  label: string;
  items: { label: string; href: string }[];
  here: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menuId = useId();
  const pathname = usePathname();

  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDoc);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div className="nav-group" ref={root}>
      <button
        type="button"
        className="nav-group-trigger"
        aria-haspopup="true"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
        <svg className="nav-group-chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 L6 8 L9.5 4.5" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open ? (
        <div className="nav-dropdown" id={menuId}>
          {items.map((item) => (
            <a key={item.href} href={item.href} aria-current={normalizePath(item.href) === here ? "page" : undefined}>
              {item.label}
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}

type HeaderProps = {
  config: SiteConfig;
  path?: string;
  strings: UiStrings;
  currentPath?: string;
};

export function SiteHeader({ config, path, strings, currentPath }: HeaderProps) {
  // page_view: one per path, with entrance=true on a tab's first page or a visit from another host (owner-accounts.md, Events).
  const pathname = usePathname();
  useEffect(() => {
    const entrance = pageEntrance();
    track("page_view", { path: pathname ?? "/", ...(entrance ? { entrance: true } : {}) });
  }, [pathname]);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  // Sign-in state from the site's own Worker: /api/auth/me. Before it answers
  // (static hosting with no Worker, or a slow answer) the control is the sign-in
  // link, which never depends on the answer.
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/auth/me", { credentials: "same-origin", signal: ctrl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => (d && typeof d.signed_in === "boolean" ? setMe(d) : null))
      .catch(() => {});
    return () => ctrl.abort();
  }, [pathname]);
  const signIn = (
    <a className="signin-link" href="/api/auth/google/start" data-shipsite-google-login>
      {strings.signInGoogle}
    </a>
  );
  const signedIn = me?.signed_in ? me : null;
  const here = normalizePath(currentPath ?? pathname ?? path ?? "/");
  const ctaHref = here === "/" ? "#analyzer" : "/#analyzer";
  return (
    <header className="site-header">
      <a className="skip-link" href="#main">
        {strings.skipToContent}
      </a>
      <div className="container-site header-row">
        <a className="brand" href="/" aria-label={strings.brandName}>
          {config.brandLogo ? (
            <img className="brand-logo" src={config.brandLogo} alt="" width={28} height={28} />
          ) : (
            <BrandMark />
          )}
          <span>{strings.brandName}</span>
        </a>
        <nav className="nav-links" aria-label={strings.mainNavLabel}>
          {config.nav.map((item) => (
            <a key={item.href} href={item.href} aria-current={normalizePath(item.href) === here ? "page" : undefined}>
              {item.label}
            </a>
          ))}
          {(config.navGroups ?? []).map((group) => (
            <NavDropdown key={group.label} label={group.label} items={group.items} here={here} />
          ))}
        </nav>
        <div className="header-cta">
          {signedIn ? <AccountMenu me={signedIn} strings={strings} onNavigate={close} /> : signIn}
          <a className="btn btn-primary" href={ctaHref}>
            {strings.headerCta}
          </a>
          <button
            type="button"
            className="menu-btn"
            aria-expanded={open}
            aria-controls="site-menu"
            aria-label={open ? strings.menuClose : strings.menuOpen}
            onClick={() => setOpen((v) => !v)}
          >
            <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
              {open ? (
                <path d="M4 4l12 12M16 4L4 16" stroke="currentColor" strokeWidth="2" fill="none" />
              ) : (
                <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="2" fill="none" />
              )}
            </svg>
          </button>
        </div>
      </div>
      <nav className="mobile-menu" id="site-menu" aria-label={strings.menuOpen} hidden={!open}>
        {config.nav.map((item) => (
          <a key={item.href} href={item.href} aria-current={normalizePath(item.href) === here ? "page" : undefined} onClick={close}>
            {item.label}
          </a>
        ))}
        {(config.navGroups ?? []).map((group) => (
          <div key={group.label} className="mobile-nav-group">
            <span className="mobile-nav-group-label">{group.label}</span>
            {group.items.map((item) => (
              <a key={item.href} href={item.href} onClick={close}>
                {item.label}
              </a>
            ))}
          </div>
        ))}
        {signedIn ? <AccountMenu me={signedIn} strings={strings} onNavigate={close} /> : signIn}
        <a className="btn btn-primary" href={ctaHref} onClick={close}>
          {strings.headerCta}
        </a>
      </nav>
    </header>
  );
}

export function SiteFooter({ config, strings }: { config: SiteConfig; strings: UiStrings }) {
  return (
    <footer className="site-footer">
      <div className="container-site">
        <div className="foot-grid">
          {(config.footerGroups ?? []).map((group) => (
            <div key={group.title}>
              <h3>{group.title}</h3>
              {group.links.map((link) => (
                <a key={`${group.title}:${link.href}`} href={link.href}>
                  {link.label}
                </a>
              ))}
            </div>
          ))}
        </div>
        {config.footerNote ? <p className="foot-note">{config.footerNote}</p> : null}
        <div className="foot-base">
          <span><a className="foot-mail" href="mailto:hello@bpmfindertool.com">hello@bpmfindertool.com</a></span>
          <span>{strings.footerCopyright.replace("{year}", String(new Date().getFullYear()))}</span>
        </div>
      </div>
    </footer>
  );
}

type TelemetryState = {
  working: Set<Element>;
  worked: Set<Element>;
  completed: Set<Element>;
  errored: Set<Element>;
};

// A short code that tells one failure from another (too_large, no_audio,
// decode_failed), never the error's own text. The analyzer names it on
// data-task-reason; the kit names it on data-error. null when neither is a
// real code yet: a bare "error" cannot tell failures apart, so it is never stored.
function taskReason(el: Element): string | null {
  const raw = (el.getAttribute("data-task-reason") || el.getAttribute("data-error") || "").trim().toLowerCase();
  const clean = raw.replace(/[^a-z0-9_]/g, "_").replace(/_+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
  return /^[a-z][a-z0-9_]{1,39}$/.test(clean) ? clean : null;
}

export function TaskEventObserver() {
  const stateRef = useRef<TelemetryState | null>(null);
  useEffect(() => {
    const attemptId =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `at_${Math.random().toString(36).slice(2)}`;
    const st: TelemetryState = { working: new Set(), worked: new Set(), completed: new Set(), errored: new Set() };
    const pending = new Set<Element>();
    stateRef.current = st;
    const sendError = (el: Element, reason: string) => {
      if (st.errored.has(el)) return;
      st.errored.add(el);
      pending.delete(el);
      send({ event: "task_error", capability: el.getAttribute("data-capability"), props: { reason } });
    };
    const send = (payload: Record<string, unknown>) => {
      try {
        void fetch(
          "/api/_site/events",
          {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ type: "task", attemptId, ...payload }),
            keepalive: true,
          }
        ).catch(() => {});
      } catch {
        /* telemetry is best-effort */
      }
    };
    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        const el = m.target as Element | null;
        if (!el || el.nodeType !== 1) continue;
        const capability = el.getAttribute("data-capability");
        if (!capability || el.getAttribute("data-operation") !== "tool-spec") continue;
        const state = el.getAttribute("data-state");
        if (state === "working" && !st.working.has(el)) {
          st.working.add(el);
          st.completed.delete(el);
          const retry = st.worked.has(el);
          send({ event: "task_start", capability, props: retry ? { retry: true } : {} });
          st.worked.add(el);
        } else if ((state === "success" || state === "result") && !st.completed.has(el)) {
          st.completed.add(el);
          send({ event: "task_complete", capability, props: {} });
        } else if (state === "error" && !st.errored.has(el)) {
          // data-state and the reason attribute are set together, but a mutation
          // record names only the attribute that changed. Record the event only
          // once a short code is present (too_large, unsupported_format,
          // no_audio, decode_failed). A bare "error" is never stored.
          const reason = taskReason(el);
          if (reason) {
            sendError(el, reason);
          } else if (m.attributeName === "data-state") {
            pending.add(el);
            requestAnimationFrame(() => {
              if (!pending.has(el) || st.errored.has(el)) return;
              const later = taskReason(el);
              if (later) sendError(el, later);
            });
          }
        }
      }
    });
    obs.observe(document.body, { attributes: true, attributeFilter: ["data-state", "data-task-reason", "data-error"], subtree: true });
    return () => {
      obs.disconnect();
      stateRef.current = null;
    };
  }, []);
  return null;
}
