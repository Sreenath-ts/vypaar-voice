// The earlier conversation of the open command, given to every model call and flow, so that words
// like "that", "the other", "same" and "last one" resolve against what was said before in this command.

export type ConvoTurn = { role: "user" | "helper"; text: string };

const MAX_TURNS = 6;
const MAX_CHARS = 200;

/** The last few turns of this command, oldest first, one per line. Empty when there are none. */
export function contextFor(history: ConvoTurn[] | undefined): string {
  if (!history || history.length === 0) return "";
  return history
    .slice(-MAX_TURNS)
    .map((t) => `${t.role === "user" ? "Shopkeeper" : "Helper"}: ${t.text.slice(0, MAX_CHARS)}`)
    .join("\n");
}

/** The words to read now, with the earlier conversation in front of them when there is any. */
export function withContext(text: string, context: string): string {
  if (!context) return text;
  return (
    `Earlier in this same conversation (oldest first):\n${context}\n\n` +
    `The shopkeeper now says: ${text}\n` +
    'Use the earlier conversation to resolve words like "that", "it", "the other", "last one", "same", and to know what was asked.'
  );
}
