import { prisma } from "../db.js";
import { retrieveMemory, saveSessionLog } from "../memory/memory.js";
import { chatCompletion } from "../voice/chat.js";
import { LANGUAGE_LIST, type Lang } from "../voice/phrases.js";
import { ABORT_WORDS, COMPLETE_WORDS, YES_WORDS, containsWord, detectStartCommand, matchStartFuzzy, remainderAfterStart, type StartCommand } from "./commands.js";
import { FLOWS, type Card, type FlowState } from "./flows.js";
import { msg } from "./messages.js";

export class AlreadyActiveError extends Error {
  constructor() {
    super("A session is already open");
    this.name = "AlreadyActiveError";
  }
}

export type TurnResult = {
  reply: string;
  sessionOpen: boolean;
  command?: StartCommand;
  sessionId?: string;
  card?: Card;
};

type Turn = { role: "user" | "helper"; text: string; at: string };

type ActiveSession = {
  id: string;
  userId: string;
  command: StartCommand;
  state: FlowState;
  turns: Turn[];
  startedAt: Date;
  lang: Lang;
};

function asLang(value: unknown, fallback: Lang): Lang {
  return typeof value === "string" && (LANGUAGE_LIST as readonly string[]).includes(value) ? (value as Lang) : fallback;
}

async function userLanguage(userId: string, requested?: Lang): Promise<Lang> {
  if (requested) return requested;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { language: true } });
  return asLang(user?.language, "en");
}

async function loadActive(userId: string): Promise<ActiveSession | null> {
  const row = await prisma.voiceSession.findFirst({ where: { userId, status: "ACTIVE" } });
  if (!row) return null;
  return {
    id: row.id,
    userId,
    command: row.command as StartCommand,
    state: (row.state ?? {}) as FlowState,
    turns: (row.turns ?? []) as unknown as Turn[],
    startedAt: row.startedAt,
    lang: "en", // set by the caller from the user's language
  };
}

async function saveProgress(session: ActiveSession) {
  await prisma.voiceSession.update({
    where: { id: session.id },
    data: {
      state: session.state as object,
      turns: session.turns as unknown as object[],
    },
  });
}

/** Adds the shopkeeper's words and Helper's reply to the transcript. */
function record(session: ActiveSession, role: Turn["role"], text: string) {
  session.turns.push({ role, text, at: new Date().toISOString() });
}

/** A short summary of the session for memory. Falls back to the shopkeeper's words if the model fails. */
async function summarise(session: ActiveSession, outcome: "COMPLETED" | "ABORTED"): Promise<string> {
  const transcript = session.turns.map((t) => `${t.role}: ${t.text}`).join("\n").slice(0, 3000);
  const fallback = `${session.command} (${outcome}): ${session.turns.filter((t) => t.role === "user").map((t) => t.text).join("; ")}`.slice(0, 400);
  try {
    const text = await chatCompletion(
      [
        {
          role: "system",
          content:
            "Summarise this shop conversation in one or two English sentences. Name the products, quantities and amounts. Plain text only.",
        },
        { role: "user", content: `Command: ${session.command}. Outcome: ${outcome}.\n${transcript}` },
      ],
      40_000, // sarvam-105b reasons first; 15 s was too short and silently fell back
    );
    return text.trim() || fallback;
  } catch (err) {
    console.error("Session summary failed, using fallback:", err);
    return fallback;
  }
}

// Memory writes run in the background so the shopkeeper's reply is not held up by the summary model
// (about 10-20 s with sarvam-105b). Tests and callers that need memory right away use flushMemory().
const pendingMemory = new Set<Promise<void>>();

/** Waits for every background memory write to finish. */
export async function flushMemory(): Promise<void> {
  await Promise.allSettled([...pendingMemory]);
}

/** Closes the session at once; the summary and embedding are written to memory in the background. */
async function endSession(session: ActiveSession, outcome: "COMPLETED" | "ABORTED") {
  await prisma.voiceSession.update({
    where: { id: session.id },
    data: { status: outcome, activeKey: null, endedAt: new Date() },
  });
  const write = (async () => {
    const summary = await summarise(session, outcome);
    await saveSessionLog({
      userId: session.userId,
      summary,
      outcome,
      startedAt: session.startedAt,
      endedAt: new Date(),
    });
  })().catch((err) => console.error("Session memory write failed:", err));
  pendingMemory.add(write);
  void write.finally(() => pendingMemory.delete(write));
}

async function memoryFor(userId: string, text: string) {
  try {
    return await retrieveMemory(userId, text);
  } catch {
    return null;
  }
}

/** Save path: read-back first, then the flow's commit, then close. Never reports success before commit returns. */
async function completeSession(session: ActiveSession, lang: Lang): Promise<TurnResult> {
  const flow = FLOWS[session.command];
  const readBack = flow.readBack(session.state, lang);
  if (readBack && !session.state.awaitingConfirm) {
    session.state.awaitingConfirm = true;
    record(session, "helper", readBack);
    await saveProgress(session);
    return { reply: readBack, sessionOpen: true, sessionId: session.id };
  }
  try {
    await flow.commit({ userId: session.userId, state: session.state });
  } catch (err) {
    console.error("Commit failed:", err);
    const reply = msg("notSaved", lang);
    record(session, "helper", reply);
    await saveProgress(session);
    return { reply, sessionOpen: true, sessionId: session.id };
  }
  const reply = msg("completed", lang);
  record(session, "helper", reply);
  await endSession(session, "COMPLETED");
  return { reply, sessionOpen: false, sessionId: session.id };
}

async function abortSession(session: ActiveSession, lang: Lang): Promise<TurnResult> {
  const reply = msg("aborted", lang);
  record(session, "helper", reply);
  await endSession(session, "ABORTED");
  return { reply, sessionOpen: false, sessionId: session.id };
}

/**
 * One shopkeeper turn. Opens a session on a start command, otherwise routes the words to the open session.
 */
export async function handleTurn(userId: string, text: string, requested?: Lang): Promise<TurnResult> {
  const lang = await userLanguage(userId, requested);
  const trimmed = text.trim();
  if (!trimmed) return { reply: msg("unknown", lang), sessionOpen: false };

  const session = await loadActive(userId);

  if (!session) {
    const match = await detectStartCommand(trimmed);
    if (!match) return { reply: msg("unknown", lang), sessionOpen: false };
    const memory = await memoryFor(userId, trimmed);
    try {
      const row = await prisma.voiceSession.create({
        data: {
          userId,
          activeKey: userId,
          status: "ACTIVE",
          command: match.command,
          state: { awaitingDone: false, awaitingConfirm: false },
          turns: [],
        },
      });
      const fresh: ActiveSession = {
        id: row.id,
        userId,
        command: match.command,
        state: { awaitingDone: false, awaitingConfirm: false },
        turns: [],
        startedAt: row.startedAt,
        lang,
      };
      record(fresh, "user", trimmed);
      // Whatever follows the start phrase ("Remind me to add oil stock") goes straight to the flow.
      const out = await FLOWS[match.command].start({
        userId,
        lang,
        text: remainderAfterStart(trimmed),
        state: fresh.state,
        memory,
      });
      fresh.state = out.state;
      if (out.askingConfirm) fresh.state.awaitingConfirm = true;
      record(fresh, "helper", out.reply);
      await saveProgress(fresh);
      return { reply: out.reply, sessionOpen: true, command: match.command, sessionId: fresh.id, card: out.card };
    } catch (err) {
      if (typeof err === "object" && err && "code" in err && (err as { code: string }).code === "P2002") {
        throw new AlreadyActiveError();
      }
      throw err;
    }
  }

  const sessionLang = lang;
  record(session, "user", trimmed);

  // Abort words always win and never save.
  if (containsWord(trimmed, ABORT_WORDS)) return abortSession(session, sessionLang);

  // A yes is only an answer when Helper has asked something ("Are we done?", or a read-back).
  // A complete word always closes the session (after a read-back if one is pending).
  const isComplete = containsWord(trimmed, COMPLETE_WORDS) !== null;
  const isYes = containsWord(trimmed, YES_WORDS) !== null;
  const awaitingAnswer = session.state.awaitingDone === true || session.state.awaitingConfirm === true;
  // A flow's own confirm word ("add" for new products) counts only after its read-back.
  const flowConfirm =
    session.state.awaitingConfirm === true && containsWord(trimmed, FLOWS[session.command].confirmWords) !== null;
  if (isComplete || ((isYes || flowConfirm) && awaitingAnswer)) {
    session.state.awaitingDone = false;
    return completeSession(session, sessionLang);
  }

  // A second start command mid-session: finish the open one first. Fuzzy match only, so an item
  // name like "sugar 1 kg" can never be mistaken for a new command.
  if (matchStartFuzzy(trimmed)) {
    const reply = msg("finishFirst", sessionLang);
    record(session, "helper", reply);
    await saveProgress(session);
    return { reply, sessionOpen: true, command: session.command, sessionId: session.id };
  }

  // The shopkeeper carried on instead of answering "Are we done?".
  session.state.awaitingDone = false;
  session.state.awaitingConfirm = false;

  const memory = await memoryFor(session.userId, trimmed);
  const out = await FLOWS[session.command].handle({
    userId: session.userId,
    lang: sessionLang,
    text: trimmed,
    state: session.state,
    memory,
  });
  session.state = out.state;
  if (out.askingConfirm) session.state.awaitingConfirm = true;
  record(session, "helper", out.reply);
  await saveProgress(session);
  return { reply: out.reply, sessionOpen: true, command: session.command, sessionId: session.id, card: out.card };
}

/**
 * The 8-second listen window passed with no speech: Helper asks "Are we done?".
 * A second silence after that ends the session (the spec's "yes or silence ends it").
 */
export async function handleSilence(userId: string, requested?: Lang): Promise<TurnResult> {
  const lang = await userLanguage(userId, requested);
  const session = await loadActive(userId);
  if (!session) return { reply: "", sessionOpen: false };

  if (!session.state.awaitingDone) {
    session.state.awaitingDone = true;
    const reply = msg("askDone", lang);
    record(session, "helper", reply);
    await saveProgress(session);
    return { reply, sessionOpen: true, command: session.command, sessionId: session.id };
  }

  // Silence after the question: save if nothing is pending, otherwise cancel (never save unconfirmed data).
  const pending = FLOWS[session.command].readBack(session.state, lang);
  if (pending) return abortSession(session, lang);
  return completeSession(session, lang);
}

export async function activeSessionFor(userId: string) {
  const row = await prisma.voiceSession.findFirst({
    where: { userId, status: "ACTIVE" },
    select: { id: true, command: true, startedAt: true, turns: true },
  });
  return row;
}
