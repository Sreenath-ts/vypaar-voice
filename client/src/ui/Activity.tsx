import { useEffect, useState } from "react";

// The last three activities as neon cards. Refreshes on open, every 20 s, and when a session closes
// (the summary is saved in the background, so the newest card can take a few seconds to appear).

type Item = { id: string; summary: string; outcome: "COMPLETED" | "ABORTED"; endedAt: string };

export const ACTIVITY_EVENT = "vv:activity";

async function load(): Promise<Item[]> {
  const res = await fetch("/api/session/recent", { credentials: "include" });
  if (!res.ok) return [];
  const body = (await res.json()) as { activities: Item[] };
  return body.activities;
}

function when(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
}

export default function Activity() {
  const [items, setItems] = useState<Item[]>([]);

  useEffect(() => {
    let alive = true;
    const refresh = () => load().then((rows) => alive && setItems(rows)).catch(() => undefined);
    refresh();
    const timer = setInterval(refresh, 20_000);
    window.addEventListener(ACTIVITY_EVENT, refresh);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener(ACTIVITY_EVENT, refresh);
    };
  }, []);

  return (
    <section aria-label="Recent activity" className="space-y-3">
      <h2 className="text-xs uppercase tracking-[0.25em] text-[var(--neon-cyan)]">Recent</h2>
      {items.length === 0 && <p className="text-sm text-[var(--muted)]">Nothing yet. Say a command to begin.</p>}
      {items.map((a) => (
        <article key={a.id} className="neon-card p-3 text-sm">
          <p className="line-clamp-2 break-words">{a.summary}</p>
          <p className="mt-2 text-xs text-[var(--muted)]">
            {a.outcome === "COMPLETED" ? "Saved" : "Cancelled"} · {when(a.endedAt)}
          </p>
        </article>
      ))}
    </section>
  );
}
