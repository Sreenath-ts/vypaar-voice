// Types and constants shared by client and server.
// Phase 0: only the supported languages and the five command names.
// Command phrases and flows are added in Phases 2 to 5.

export const LANGUAGES = ["hi", "ml", "en"] as const;
export type Language = (typeof LANGUAGES)[number];

export const COMMANDS = ["add_product", "update_product", "billing", "sales_report", "reminder"] as const;
export type Command = (typeof COMMANDS)[number];

// Wake phrase. Dev stand-in model is hey_jarvis.onnx, so the spoken phrase is "Hey Jarvis"
// until the custom wake word replaces it.
export const WAKE_PHRASE = "Hey Jarvis";
