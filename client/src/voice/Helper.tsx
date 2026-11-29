import { useEffect, useRef, useState } from "react";
import { api, reminders, type Card, type Lang, type TurnReply } from "../api";
import { RECORDING, WAKE } from "../config";
import { startMic, type MicHandle } from "./audio";
import { chime, playBase64, Utterance } from "./speech";
import { WakeWordDetector } from "./wakeWord";
import Orb, { type OrbMode } from "../ui/Orb";

// Voice loop: wake word -> "Yes?" -> one utterance -> session turn -> spoken reply.
// While a session is open the wake word is ignored and Helper listens for
// RECORDING.listenWindowMs after each reply. Silence asks "Are we done?".

type VState = "off" | "loading" | "listening" | "awake" | "recording" | "thinking" | "speaking";

const NOT_SAVED = "Sorry, not saved.";
const COULD_NOT_HEAR = "Sorry, could not hear that. Please say it again.";

// The wake phrase as transcribed in Latin, Malayalam and Hindi script (a text filter, not the detector).
const WAKE_PHRASE_WORDS = /\b(hey|hello)?\s*jarvis\b|(ഹേ\s*)?ജാർവിസ്|(हे\s*)?जार्विस/giu;

export default function Helper({ language }: { language: Lang | null }) {
  const lang: Lang = language ?? "en";
  const [state, setState] = useState<VState>("off");
  const [message, setMessage] = useState("Tap to start listening.");
  const [transcript, setTranscript] = useState<string | null>(null);
  const [history, setHistory] = useState<string[]>([]);
  const [sessionOpen, setSessionOpen] = useState(false);
  const [card, setCard] = useState<Card | null>(null);
  const [guesses, setGuesses] = useState<{ label: string; text: string }[]>([]);
  const failuresRef = useRef(0);

  const stateRef = useRef<VState>("off");
  const sessionRef = useRef(false);
  const detectorRef = useRef<WakeWordDetector | null>(null);
  const micRef = useRef<MicHandle | null>(null);
  const utteranceRef = useRef<Utterance | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const langRef = useRef<Lang>(lang);
  langRef.current = lang;

  /** Tells the activity cards to reload when a session has closed. */
  function notifyActivity() {
    window.dispatchEvent(new Event("vv:activity"));
  }

  function setBoth(next: VState) {
    stateRef.current = next;
    setState(next);
  }

  function addHistory(line: string) {
    setHistory((h) => [line, ...h].slice(0, 6));
  }

  async function speak(text: string) {
    setBoth("speaking");
    try {
      const { audioBase64, mimeType } = await api.speak(text, langRef.current);
      await playBase64(audioBase64, mimeType);
    } catch {
      // Voice output is best effort; the text is still shown.
    }
  }

  /** After a reply: speak it, then either keep the session's listen window or go back to the wake word. */
  async function afterReply(reply: TurnReply) {
    if (reply.reply) addHistory(`Helper: ${reply.reply}`); // a silence with no open session replies with nothing
    setMessage(reply.reply);
    setCard(reply.card ?? null);
    setSessionOpen(reply.sessionOpen);
    if (!reply.sessionOpen) notifyActivity();
    sessionRef.current = reply.sessionOpen;
    if (reply.reply) await speak(reply.reply);
    if (reply.sessionOpen) {
      await listenInSession();
    } else {
      await resetDetector();
      setBoth("listening");
      setMessage(`Say "${WAKE.phraseHint}" to start.`);
    }
  }

  /** Handles one captured utterance: transcribe, then send to the session engine. */
  /** Sends typed or tapped text as a turn (used by the guess cards). */
  async function sendText(text: string) {
    setGuesses([]);
    failuresRef.current = 0;
    setTranscript(text);
    addHistory(`You: ${text}`);
    setBoth("thinking");
    setMessage("Thinking...");
    try {
      await afterReply(await api.turn(text, langRef.current));
    } catch {
      await afterReply({ reply: NOT_SAVED, sessionOpen: sessionRef.current });
    }
  }

  /**
   * Misheard speech. The first time, ask again. After a second miss in a row, offer the most likely
   * commands as tap cards, so the shopkeeper can tap instead of repeating themselves.
   */
  async function noisy(transcript: string) {
    setTranscript(null);
    failuresRef.current += 1;
    let reply = "Too noisy, please say it again.";
    if (failuresRef.current >= 2) {
      try {
        const { guesses: list } = await api.guesses(transcript);
        setGuesses(list);
        reply = "Did you mean one of these? Tap one.";
      } catch {
        // Guesses are a nicety; the retry prompt still stands.
      }
    }
    await afterReply({ reply, sessionOpen: sessionRef.current });
  }

  async function runTurn(wav: ArrayBuffer) {
    setBoth("thinking");
    setMessage("Thinking...");
    let heard;
    try {
      heard = await api.transcribe(wav, langRef.current);
    } catch {
      await afterReply({ reply: COULD_NOT_HEAR, sessionOpen: sessionRef.current });
      return;
    }
    if (heard.tooNoisy || !heard.transcript) {
      await noisy(heard.transcript);
      return;
    }
    // The wake phrase is ignored inside a session: drop its words before the engine sees them.
    const cleaned = heard.transcript.replace(WAKE_PHRASE_WORDS, " ").replace(/\s+/g, " ").trim();
    // Nothing audible after the wake phrase is removed: re-listen without a reply.
    if (!/[\p{L}\p{N}]/u.test(cleaned)) {
      failuresRef.current = 0;
      if (sessionRef.current) {
        await listenInSession();
      } else {
        setBoth("listening");
      }
      return;
    }
    failuresRef.current = 0;
    setGuesses([]);
    setTranscript(cleaned);
    addHistory(`You: ${cleaned}`);
    try {
      const reply = await api.turn(cleaned, langRef.current);
      await afterReply(reply);
    } catch {
      // The engine did not confirm a save, so Helper must not claim one.
      await afterReply({ reply: NOT_SAVED, sessionOpen: sessionRef.current });
    }
  }

  /** The 8-second window between session turns: no wake word needed. */
  async function listenInSession() {
    setBoth("recording");
    setMessage("Listening...");
    utteranceRef.current = new Utterance(RECORDING.listenWindowMs);
    const wav = await utteranceRef.current.finished;
    utteranceRef.current = null;
    if (wav) {
      await runTurn(wav);
      return;
    }
    // Nothing said within the window: ask "Are we done?" (or end, on a second silence).
    setBoth("thinking");
    setMessage("Thinking...");
    try {
      const reply = await api.silence(langRef.current);
      await afterReply(reply);
    } catch {
      setBoth("listening");
    }
  }

  /**
   * Clears the detector's audio history, chained after pending detection so the two never overlap.
   * Without this, the tail of the wake phrase can fire the wake word a second time.
   */
  function resetDetector() {
    queueRef.current = queueRef.current.then(async () => {
      await detectorRef.current?.reset();
    });
    return queueRef.current;
  }

  /** Wake from the wake word or the tap: chime, "Yes?", then one utterance. */
  async function wake() {
    if (stateRef.current !== "listening") return;
    setBoth("awake");
    void resetDetector();
    setMessage("Yes?");
    chime();
    await speak("Yes?");
    setBoth("recording");
    setMessage("Listening...");
    utteranceRef.current = new Utterance();
    const wav = await utteranceRef.current.finished;
    utteranceRef.current = null;
    if (!wav) {
      setBoth("listening");
      setMessage("I did not hear anything.");
      return;
    }
    await runTurn(wav);
  }

  function onChunk(chunk: Float32Array) {
    const current = stateRef.current;
    if (current === "recording" && utteranceRef.current) {
      utteranceRef.current.push(chunk);
      return;
    }
    // The wake word is ignored while a session is open.
    if (current !== "listening" || sessionRef.current || !detectorRef.current) return;
    queueRef.current = queueRef.current.then(async () => {
      const detector = detectorRef.current;
      if (!detector || stateRef.current !== "listening" || sessionRef.current) return;
      const score = await detector.push(chunk);
      if (score >= WAKE.threshold) void wake();
    });
  }

  async function start() {
    setBoth("loading");
    setMessage("Loading the wake word...");
    // Made synchronously inside the tap, before any await, so the browser allows audio to run.
    const audioCtx = new AudioContext({ sampleRate: 16000 });
    try {
      detectorRef.current = await WakeWordDetector.load(WAKE.modelUrls);
      micRef.current = await startMic(onChunk, audioCtx);
      setBoth("listening");
      setMessage(`Say "${WAKE.phraseHint}" or tap the circle.`);
    } catch (err) {
      void audioCtx.close();
      setBoth("off");
      setMessage(
        err instanceof DOMException && err.name === "NotAllowedError"
          ? "Microphone access was blocked. Allow it and try again."
          : "Could not start listening. Check the microphone and reload.",
      );
    }
  }

  useEffect(() => {
    return () => {
      micRef.current?.stop();
      micRef.current = null;
    };
  }, []);

  // Reminders that are due are spoken and shown on app open and every 30 s. They wait while
  // Helper is busy, so a reminder never talks over the shopkeeper.
  useEffect(() => {
    let cancelled = false;
    async function deliverDue() {
      const idle = stateRef.current === "listening" || stateRef.current === "off";
      if (!idle || sessionRef.current) return;
      try {
        const { reminders: due } = await reminders.due();
        for (const r of due) {
          if (cancelled) return;
          addHistory(`Reminder: ${r.text}`);
          setMessage(`Reminder: ${r.text}`);
          const before = stateRef.current;
          await speak(`Reminder: ${r.text}`);
          if (before === "listening") setBoth("listening");
          else if (before === "off") setBoth("off");
        }
      } catch {
        // Offline or signed out: try again on the next tick.
      }
    }
    void deliverDue();
    const timer = setInterval(() => void deliverDue(), 30_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
    // Runs once per mount; speak/addHistory read refs, so they are stable for this purpose.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const busy = state === "loading" || state === "awake" || state === "thinking" || state === "speaking";
  const mode: OrbMode =
    state === "awake" || state === "recording"
      ? "recording"
      : state === "thinking"
        ? "thinking"
        : state === "speaking"
          ? "speaking"
          : state === "listening"
            ? "listening"
            : "idle";
  const orbLabel = state === "off" ? "Start listening" : "Wake Helper";
  const hint =
    state === "off"
      ? "Tap the orb to start"
      : sessionOpen
        ? "Session open. Keep talking, or say done."
        : `Say "${WAKE.phraseHint}"`;

  return (
    <section className="w-full space-y-5 text-center">
      <Orb mode={mode} label={orbLabel} disabled={busy} onTap={() => (state === "off" ? void start() : void wake())} />
      <p className="text-xs uppercase tracking-[0.25em] text-[var(--neon-cyan)]">{hint}</p>
      <p className="min-h-[3rem] text-base text-gray-200" role="status">
        {message}
      </p>
      {transcript && <p className="text-sm text-[var(--neon-cyan)]">Heard: &ldquo;{transcript}&rdquo;</p>}
      {guesses.length > 0 && (
        <div className="space-y-2">
          {guesses.map((g) => (
            <button
              key={g.text}
              type="button"
              disabled={busy}
              onClick={() => void sendText(g.text)}
              className="neon-button w-full text-sm"
            >
              {g.label}
            </button>
          ))}
        </div>
      )}
      {card && (
        <div className="neon-card p-4 text-left text-sm">
          <p className="mb-2 font-semibold text-[var(--neon-magenta)]">{card.title}</p>
          <ul className="space-y-1">
            {card.lines.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </div>
      )}
      {history.length > 0 && (
        <ul className="space-y-1 text-left text-xs text-[var(--muted)]">
          {history.map((h, i) => (
            <li key={i}>{h}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
