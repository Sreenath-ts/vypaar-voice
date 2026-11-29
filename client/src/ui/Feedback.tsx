import { useState } from "react";

// A small, optional form on the home screen. The shopkeeper (or their helper) types what went wrong
// or what would help; it goes to the team, not into the logs.

export default function Feedback() {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function send() {
    setStatus("sending");
    try {
      const res = await fetch("/api/feedback", {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: text }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setText("");
      setStatus("sent");
    } catch {
      setStatus("error");
    }
  }

  if (!open) {
    return (
      <div className="text-center">
        <button type="button" onClick={() => setOpen(true)} className="text-xs text-[var(--muted)] underline">
          Send feedback
        </button>
      </div>
    );
  }

  return (
    <section aria-label="Send feedback" className="neon-card space-y-3 p-4 text-sm">
      <label className="block">
        <span className="text-[var(--neon-cyan)]">What went wrong, or what would help?</span>
        <textarea
          className="mt-2 w-full rounded-lg border border-[var(--neon-cyan)]/40 bg-black/40 p-2 outline-none focus:border-[var(--neon-cyan)]"
          rows={3}
          maxLength={500}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {status === "sent" && <p role="status" className="text-[var(--ok)]">Thank you. We have it.</p>}
      {status === "error" && <p role="alert" className="text-[var(--bad)]">Could not send. Try again.</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={send}
          disabled={status === "sending" || text.trim().length < 3}
          className="neon-button flex-1 text-sm disabled:opacity-40"
        >
          {status === "sending" ? "Sending..." : "Send"}
        </button>
        <button type="button" onClick={() => setOpen(false)} className="text-xs text-[var(--muted)] underline">
          Close
        </button>
      </div>
    </section>
  );
}
