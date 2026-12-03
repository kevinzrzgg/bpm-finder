"use client";

import { useState, type FormEvent } from "react";
import type { UiStrings } from "../../lib/ui-strings";

// The contact form: posts to the site's own Worker (/api/_site/contact), which
// stores the message in D1 and answers { ok: true }. Every word comes from the
// string table; the status line is the single place the visitor reads the
// outcome from.
export function ContactForm({ strings }: { strings: UiStrings }) {
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [note, setNote] = useState("");

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    const message = String(data.get("message") ?? "").trim();
    if (!name || !message || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setStatus("error");
      setNote(!name ? strings.contactNameRule : !message ? strings.contactMessageRule : strings.contactEmailRule);
      return;
    }
    setStatus("sending");
    setNote(strings.contactSending);
    try {
      const res = await fetch("/api/_site/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, email, message }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean } | null;
      if (res.ok && json && json.ok === true) {
        setStatus("sent");
        setNote(strings.contactSent);
        form.reset();
      } else {
        setStatus("error");
        setNote(res.status === 429 ? strings.contactLimited : strings.contactError);
      }
    } catch {
      setStatus("error");
      setNote(strings.contactError);
    }
  }

  return (
    <form className="contact-form" data-shipsite-contact noValidate onSubmit={onSubmit}>
      <div className="field">
        <label htmlFor="contact-name">{strings.contactName}</label>
        <input
          id="contact-name"
          name="name"
          type="text"
          autoComplete="name"
          required
          placeholder={strings.contactNamePh}
        />
      </div>
      <div className="field">
        <label htmlFor="contact-email">{strings.contactEmail}</label>
        <input
          id="contact-email"
          name="email"
          type="email"
          autoComplete="email"
          required
          placeholder={strings.contactEmailPh}
        />
        <p className="hint">{strings.contactEmailRule}</p>
      </div>
      <div className="field">
        <label htmlFor="contact-message">{strings.contactMessage}</label>
        <textarea
          id="contact-message"
          name="message"
          rows={7}
          required
          placeholder={strings.contactMessagePh}
        />
      </div>
      <button className="btn btn-primary" type="submit" disabled={status === "sending"}>
        {status === "sending" ? strings.contactSending : strings.contactSend}
      </button>
      <p
        className="status-line"
        data-shipsite-status
        role="status"
        aria-live="polite"
        data-state={status === "sent" ? "ok" : status === "error" ? "error" : undefined}
      >
        {note}
      </p>
    </form>
  );
}
