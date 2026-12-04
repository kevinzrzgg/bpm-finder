"use client";

import { useEffect, useState } from "react";

type Me = { signed_in: boolean; email: string | null; plan: string | null };

export function AccountPage() {
  const [me, setMe] = useState<Me | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    fetch("/api/auth/me", { credentials: "same-origin" })
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        setMe({
          signed_in: Boolean(d?.signed_in),
          email: typeof d?.email === "string" ? d.email : null,
          plan: typeof d?.plan === "string" ? d.plan : null,
        });
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, []);

  let body: React.ReactNode;
  if (failed) {
    body = (
      <p className="account-status">
        The account service did not answer. Reload this page to try again.
      </p>
    );
  } else if (!me) {
    body = <p className="account-status">Checking your session…</p>;
  } else if (!me.signed_in) {
    body = (
      <>
        <p className="account-status">You are not signed in yet.</p>
        <p>
          <a className="btn btn-primary" data-shipsite-google-login href="/api/auth/google/start">
            Sign in with Google
          </a>
        </p>
      </>
    );
  } else {
    body = (
      <div data-shipsite-plan={me.plan ?? "free"} className="account-card">
        <p>
          Signed in as <strong className="account-email">{me.email}</strong>
        </p>
        <p className="account-status">Plan: {me.plan ?? "free"}</p>
        <form action="/api/auth/signout" method="post">
          <button className="btn" type="submit">
            Sign out
          </button>
        </form>
      </div>
    );
  }

  return (
    <section className="section account-section" aria-labelledby="account-heading">
      <div className="container">
        <h1 id="account-heading">Your account</h1>
        <p className="lede">See which Google account is signed in on this device, and sign out.</p>
        {body}
      </div>
    </section>
  );
}
