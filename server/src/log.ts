// Structured event log for operating the pilot: one JSON line per event on stdout.
// Privacy rule: fields carry outcomes, durations, languages and scores only. Never audio, transcripts,
// product names, amounts, phone numbers or PINs.

type Value = string | number | boolean | null;

export function logEvent(event: string, fields: Record<string, Value> = {}): void {
  const line = JSON.stringify({ t: new Date().toISOString(), event, ...fields });
  console.log(line);
}

/** Times an async operation and logs its outcome. */
export async function timed<T>(event: string, fields: Record<string, Value>, work: () => Promise<T>): Promise<T> {
  const started = Date.now();
  try {
    const result = await work();
    logEvent(event, { ...fields, outcome: "ok", ms: Date.now() - started });
    return result;
  } catch (err) {
    logEvent(event, { ...fields, outcome: "error", ms: Date.now() - started, error: errorKind(err) });
    throw err;
  }
}

/** The kind of error, without its message (messages can echo user text). */
export function errorKind(err: unknown): string {
  if (err instanceof Error) return err.name;
  return "unknown";
}
