import { useState } from "react";
import { api, type Lang, type PublicUser } from "../api";

const CHOICES: { code: Lang; label: string }[] = [
  { code: "hi", label: "हिन्दी (Hindi)" },
  { code: "ml", label: "മലയാളം (Malayalam)" },
  { code: "en", label: "English" },
];

type Props = { onChosen: (user: PublicUser) => void };

export default function LanguagePick({ onChosen }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function choose(language: Lang) {
    setBusy(true);
    setError(null);
    try {
      const { user } = await api.setLanguage(language);
      onChosen(user);
    } catch {
      setError("Sorry, could not save. Please try again.");
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-4">
      <h2 className="neon-title text-center text-base">Choose your language</h2>
      {CHOICES.map((c) => (
        <button
          key={c.code}
          type="button"
          disabled={busy}
          onClick={() => choose(c.code)}
          className="neon-card w-full py-4 text-lg hover:bg-[var(--neon-magenta)]/10 disabled:opacity-40"
        >
          {c.label}
        </button>
      ))}
      {error && <p role="alert" className="text-center text-sm text-[var(--bad)]">{error}</p>}
    </div>
  );
}
