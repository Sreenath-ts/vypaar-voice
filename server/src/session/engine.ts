import { prisma } from "../db.js";
import { retrieveMemory, saveSessionLog } from "../memory/memory.js";
import { LANGUAGE_LIST, type Lang } from "../voice/phrases.js";
import { ABORT_WORDS, COMPLETE_WORDS, HELP_WORDS, YES_WORDS, commandCards, containsWord, detectStartCommand, matchStartFuzzy, remainderAfterStart, type StartCommand } from "./commands.js";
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
  /** Tap-to-send choices, offered when Helper did not understand. */
  guesses?: { label: string; text: string }[];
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

/**
 * The session's memory line, written from the saved data (what was added, billed, updated, reminded).
 * It is never a model's guess, so a memory cannot say "no products" when products were saved.
 */
function summarise(session: ActiveSession, outcome: "COMPLETED" | "ABORTED"): string {
  const line = FLOWS[session.command].memoryLine(session.state, outcome);
  return (line ?? `${session.command} ${outcome === "COMPLETED" ? "completed" : "cancelled"}`).slice(0, 500);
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
  // Keep the final transcript and state: the last shopkeeper words and Helper's reply are written here.
  await prisma.voiceSession.update({
    where: { id: session.id },
    data: {
      status: outcome,
      activeKey: null,
      endedAt: new Date(),
      state: session.state as object,
      turns: session.turns as unknown as object[],
    },
  });
  const write = (async () => {
    const summary = summarise(session, outcome);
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
  let result: "saved" | "nothing";
  try {
    result = await flow.commit({ userId: session.userId, state: session.state });
  } catch (err) {
    console.error("Commit failed:", err);
    const reply = msg("notSaved", lang);
    record(session, "helper", reply);
    await saveProgress(session);
    return { reply, sessionOpen: true, sessionId: session.id };
  }
  // Nothing was entered, so nothing was saved: say so, and never say "Saved" for it.
  if (result === "nothing" && !flow.readOnly) {
    const reply = msg("nothingToSave", lang);
    record(session, "helper", reply);
    await endSession(session, "ABORTED");
    return { reply, sessionOpen: false, sessionId: session.id };
  }
  // A read-only check saved nothing, so it closes with a neutral word, never "Saved".
  const note = flow.afterSave?.(session.state, lang) ?? null;
  const reply = [msg(flow.readOnly ? "closed" : "completed", lang), note].filter(Boolean).join(" ");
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
  if (!trimmed) return { reply: msg("unknown", lang), sessionOpen: false, guesses: commandCards(lang) };
  // "help" explains the commands; it never opens or closes a session.
  if (containsWord(trimmed, HELP_WORDS)) {
    const open = await loadActive(userId);
    return { reply: msg("help", lang), sessionOpen: open !== null, command: open?.command, sessionId: open?.id };
  }

  const session = await loadActive(userId);

  if (!session) {
    const match = await detectStartCommand(trimmed);
    if (!match) {
      // "cancel" with nothing open is not a command: stay quiet and drop any cards.
      if (containsWord(trimmed, ABORT_WORDS)) return { reply: "", sessionOpen: false, guesses: [] };
      // Otherwise say so and show every command as a tap card.
      return { reply: msg("unknown", lang), sessionOpen: false, guesses: commandCards(lang) };
    }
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
        // The stock check needs the whole sentence ("what is running low", "price of oil"), not only what follows.
        text: match.command === "INVENTORY" ? trimmed : remainderAfterStart(trimmed),
        state: fresh.state,
        memory,
        history: [],
      });
      fresh.state = out.state;
      if (out.askingConfirm) fresh.state.awaitingConfirm = true;
      fresh.state.lastReply = out.reply;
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
  // A read-only check (stock, sales) has nothing to confirm, so "ok" after its answer simply closes it.
  const closesCheck = isYes && (FLOWS[session.command].readOnly === true || FLOWS[session.command].yesFinishes === true);
  if (isComplete || closesCheck || ((isYes || flowConfirm) && awaitingAnswer)) {
    session.state.awaitingDone = false;
    return completeSession(session, sessionLang);
  }

  // A second start command mid-session: finish the open one first. Fuzzy match only, so an item
  // name like "sugar 1 kg" can never be mistaken for a new command.
  const startedNow = matchStartFuzzy(trimmed);
  // A read-only check (stock, sales) holds no data: another command replaces it. A question of the same
  // kind ("price of oil" inside a stock check) is the check's own next question.
  if (startedNow && FLOWS[session.command].readOnly && startedNow.command !== session.command) {
    await endSession(session, "COMPLETED");
    return handleTurn(userId, text, requested);
  }
  if (startedNow && !FLOWS[session.command].readOnly) {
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
    // Every earlier turn of this command, not counting the words just said.
    history: session.turns.slice(0, -1),
  });
  session.state = out.state;
  if (out.askingConfirm) session.state.awaitingConfirm = true;
  // A read-only check remembers its last answer, so "which one is it?" can be answered again.
  session.state.lastReply = out.reply;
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
