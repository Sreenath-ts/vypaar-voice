import { useEffect, useRef, useState } from "react";
import { api } from "../api";

type Props = { onDone: () => void };

/** Plays base64 WAV audio and resolves when it has finished (or failed to start). */
function playBase64(audioBase64: string, mimeType: string): Promise<void> {
  return new Promise((resolve) => {
    const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
    audio.onended = () => resolve();
    audio.onerror = () => resolve();
    audio.play().catch(() => resolve());
  });
}

/**
 * First-login setup: Helper speaks the five commands in the chosen language.
 * If speech is unavailable, the phrases are still shown as text.
 */
export default function Setup({ onDone }: Props) {
  const [phrases, setPhrases] = useState<string[]>([]);
  const [language, setLanguage] = useState<"hi" | "ml" | "en" | null>(null);
  const [current, setCurrent] = useState(-1);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);
  const cancelled = useRef(false);

  useEffect(() => {
    cancelled.current = false;
    (async () => {
      const { language: lang, phrases: list } = await api.setupPhrases();
      if (cancelled.current) return;
      setLanguage(lang);
      setPhrases(list);
      for (let i = 0; i < list.length; i++) {
        if (cancelled.current) return;
        setCurrent(i);
        try {
          const { audioBase64, mimeType } = await api.speak(list[i]!, lang);
          await playBase64(audioBase64, mimeType);
        } catch {
          setVoiceError("Voice is not available right now. Read the phrases below.");
          break;
        }
      }
      if (!cancelled.current) {
        setCurrent(-1);
        setFinished(true);
      }
    })().catch(() => setVoiceError("Could not load the setup phrases."));
    return () => {
      cancelled.current = true;
    };
  }, []);

  return (
    <div className="w-full space-y-4">
      <h2 className="text-center text-lg text-[var(--neon-cyan)]">
        Helper is teaching you the commands
      </h2>
      {language === null && !voiceError && <p className="text-center text-gray-400">Loading...</p>}
      <ol className="space-y-2">
        {phrases.map((p, i) => (
          <li
            key={p}
            className={`rounded-lg border px-3 py-2 ${
              i === current
                ? "border-[var(--neon-cyan)] shadow-[0_0_14px_var(--neon-cyan)]"
                : "border-[var(--neon-magenta)]/40"
            }`}
          >
            {p}
          </li>
        ))}
      </ol>
      {voiceError && <p role="status" className="text-center text-sm text-[var(--neon-magenta)]">{voiceError}</p>}
      <button
        type="button"
        onClick={onDone}
        disabled={!finished && !voiceError}
        className="w-full rounded-lg bg-[var(--neon-cyan)] py-3 font-semibold text-black disabled:opacity-40"
      >
        Continue
      </button>
    </div>
  );
}
