import { useEffect, useRef, useState } from "react";
import { api, reminders, type Card, type Lang, type TurnReply } from "../api";
import { RECORDING, WAKE } from "../config";
import { startMic, type MicHandle } from "./audio";
import { chime, playBase64, Utterance } from "./speech";
import { linesFor } from "./lines";
import { WakeWordDetector } from "./wakeWord";
import Orb, { type OrbMode } from "../ui/Orb";

// Words a sentence can end on while it is not finished (the price word of "സോപ്പ് വില", the rest comes next).
const UNFINISHED_ENDINGS = ["വില", "വിലയെന്ത്", "എത്ര", "price", "vila", "daam", "kitna", "much", "rate", "कीमत", "दाम"];

function endsUnfinished(text: string): boolean {
  const last = text.toLowerCase().replace(/[.,!?।]+$/, "").split(/\s+/).pop() ?? "";
  return UNFINISHED_ENDINGS.includes(last);
}

// Two quick taps put Helper to sleep (it stops listening until one tap wakes it).
const DOUBLE_TAP_MS = 450;
// A shopkeeper's speech with less confidence than this, when no command is open, is treated as noise.
const MIN_CONFIDENCE = 0.5;

// Voice loop: wake word -> "Yes?" -> one utterance -> session turn -> spoken reply.
// After each command Helper listens for RECORDING.listenWindowMs (30 s) without the wake word.
// While a session is open the wake word is ignored and silence in that window asks "Are we done?".

type VState = "off" | "loading" | "listening" | "awake" | "recording" | "thinking" | "speaking" | "sleeping";

// The wake phrase as transcribed in Latin, Malayalam and Hindi script (a text filter, not the detector).
// Spellings of the wake phrase the recogniser writes: "Jarvis", "Jervis", "Jarves", "ജാർവിസ്", "ജാർവീസ്", "जार्विस".
const WAKE_PHRASE_WORDS = /\b(hey|hello|hi)?\s*j[a-z]*r[a-z]*s\b|(ഹേ\s*)?ജ[ാർ]*വ[ീി]?സ്|(ഹേ\s*)?ജർവി?സ്|(हे\s*)?जा?र्?विस/giu;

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
  const lastTapRef = useRef(0);
  const tapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stateRef = useRef<VState>("off");
  const sessionRef = useRef(false);
  const detectorRef = useRef<WakeWordDetector | null>(null);
  const micRef = useRef<MicHandle | null>(null);
  const utteranceRef = useRef<Utterance | null>(null);
  const queueRef = useRef<Promise<void>>(Promise.resolve());

  /**
   * Runs one task after the previous ones. A task that fails is logged and the chain carries on.
   * Before this, one failed step broke the chain for good: the wake word then never fired again
   * until the orb was tapped (the "no response after Hey Jarvis" bug).
   */
  function enqueue(task: () => Promise<void>): Promise<void> {
    queueRef.current = queueRef.current
      .then(task)
      .catch((err) => console.error("Voice task failed (listening continues):", err));
    return queueRef.current;
  }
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
    setGuesses(reply.guesses ?? []); // tap choices only when Helper did not understand
    setSessionOpen(reply.sessionOpen);
    if (!reply.sessionOpen) notifyActivity();
    sessionRef.current = reply.sessionOpen;
    if (reply.reply) await speak(reply.reply);
    if (reply.sessionOpen) {
      await listenInSession();
    } else {
      await listenForNext();
    }
  }

  /**
   * After a command finishes: listen for RECORDING.listenWindowMs for the next one, no wake word.
   * Only when that window passes in silence does Helper go back to waiting for "Hey Jarvis".
   */
  async function listenForNext() {
    setBoth("recording");
    setMessage("Listening for your next command...");
    utteranceRef.current = new Utterance(RECORDING.listenWindowMs);
    const wav = await utteranceRef.current.finished;
    utteranceRef.current = null;
    if (wav) {
      await runTurn(wav);
      return;
    }
    if (stateRef.current === "sleeping") return;
    await resetDetector();
    setBoth("listening");
    setMessage(`Say "${WAKE.phraseHint}" to start.`);
  }

  /** Sends typed or tapped text as a turn (used by the command cards). */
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
      await afterReply({ reply: linesFor(langRef.current).notSaved, sessionOpen: sessionRef.current });
    }
  }

  /**
   * Speech that was not clear. Inside a command, Helper asks again (and after a second miss says how to
   * finish). With no command open, background noise is ignored silently: no reply, no cards.
   */
  async function noisy() {
    setTranscript(null);
    if (!sessionRef.current) {
      await listenForNext();
      return;
    }
    failuresRef.current += 1;
    const t = linesFor(langRef.current);
    await afterReply({ reply: failuresRef.current >= 2 ? t.stillUnclear : t.sayAgain, sessionOpen: true });
  }

  /** Waits briefly for the rest of an unfinished sentence. If nothing comes, the words heard so far are sent. */
  async function listenForRest(pending: string) {
    setBoth("recording");
    setMessage("Listening...");
    utteranceRef.current = new Utterance(RECORDING.joinWindowMs);
    const wav = await utteranceRef.current.finished;
    utteranceRef.current = null;
    if (stateRef.current === "sleeping") return;
    if (wav) {
      await runTurn(wav, pending);
      return;
    }
    await sendText(pending);
  }

  async function runTurn(wav: ArrayBuffer, prefix = "") {
    setBoth("thinking");
    setMessage("Thinking...");
    let heard;
    try {
      heard = await api.transcribe(wav, langRef.current);
    } catch {
      await afterReply({ reply: linesFor(langRef.current).couldNotHear, sessionOpen: sessionRef.current });
      return;
    }
    const weak = !sessionRef.current && heard.confidence < MIN_CONFIDENCE;
    if (heard.tooNoisy || !heard.transcript || weak) {
      // The rest of an unfinished sentence was not heard: send what came before it.
      if (prefix) {
        await sendText(prefix);
        return;
      }
      await noisy();
      return;
    }
    // The wake phrase is ignored inside a session: drop its words before the engine sees them.
    const hadWake = heard.transcript.replace(WAKE_PHRASE_WORDS, " ") !== heard.transcript;
    const cleanedNow = heard.transcript.replace(WAKE_PHRASE_WORDS, " ").replace(/\s+/g, " ").trim();
    // A sentence that ends on an unfinished word waits a moment, so a pause does not split it.
    if (!prefix && endsUnfinished(cleanedNow)) {
      await listenForRest(cleanedNow);
      return;
    }
    const cleaned = [prefix, cleanedNow].filter(Boolean).join(" ");
    // Only the wake phrase was said after a command: answer it ("Yes?") and take the next words.
    if (!/[\p{L}\p{N}]/u.test(cleaned)) {
      failuresRef.current = 0;
      if (sessionRef.current) await listenInSession();
      else if (hadWake) await answerWake();
      else await listenForNext();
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
      await afterReply({ reply: linesFor(langRef.current).notSaved, sessionOpen: sessionRef.current });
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
    if (stateRef.current === "sleeping") return; // a double tap put Helper to sleep meanwhile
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
    return enqueue(async () => {
      await detectorRef.current?.reset();
    });
  }

  /** Wake from the wake word or the tap: chime, "Yes?", then one utterance. */
  async function wake() {
    if (stateRef.current !== "listening") return;
    await answerWake();
  }

  /** "Yes?" and then one utterance. Used by the wake word, by the wake phrase heard in the listen window, and by a tap. */
  async function answerWake() {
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
      if (stateRef.current === "sleeping") return;
      setBoth("listening");
      setMessage("I did not hear anything.");
      return;
    }
    await runTurn(wav);
  }

  /** Two quick taps: stop listening until one tap wakes Helper. */
  function sleep() {
    if (tapTimerRef.current) clearTimeout(tapTimerRef.current);
    tapTimerRef.current = null;
    if (!["listening", "recording", "awake"].includes(stateRef.current)) return;
    setBoth("sleeping");
    utteranceRef.current?.cancel();
    setMessage(linesFor(langRef.current).sleeping);
    setSessionOpen(false);
  }

  /** The orb: one tap wakes Helper (after a short pause, so a double tap can be told apart); two taps sleep it. */
  function onOrbTap() {
    if (stateRef.current === "off") {
      void start();
      return;
    }
    const now = Date.now();
    if (now - lastTapRef.current < DOUBLE_TAP_MS) {
      lastTapRef.current = 0;
      sleep();
      return;
    }
    lastTapRef.current = now;
    tapTimerRef.current = setTimeout(() => {
      tapTimerRef.current = null;
      if (stateRef.current === "sleeping") {
        setBoth("listening");
        void wake();
      } else {
        void wake();
      }
    }, DOUBLE_TAP_MS);
  }

  function onChunk(chunk: Float32Array) {
    const current = stateRef.current;
    if (current === "recording" && utteranceRef.current) {
      utteranceRef.current.push(chunk);
      return;
    }
    // The wake word is ignored while a session is open.
    if (current !== "listening" || sessionRef.current || !detectorRef.current) return;
    void enqueue(async () => {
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
      : state === "sleeping"
        ? "Asleep. Tap once to wake"
        : sessionOpen
        ? "Session open. Keep talking, or say done."
        : `Say "${WAKE.phraseHint}"`;

  return (
    <section className="w-full space-y-5 text-center">
      <Orb mode={mode} label={orbLabel} disabled={busy} onTap={onOrbTap} />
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
