import { pipeline, env, type FeatureExtractionPipeline } from "@huggingface/transformers";
import { fileURLToPath } from "node:url";
import { config } from "../config.js";

// Models are cached inside the server folder (git-ignored). The first run downloads ~280 MB.
env.cacheDir = fileURLToPath(new URL("../../.model-cache", import.meta.url));

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

function extractor(): Promise<FeatureExtractionPipeline> {
  extractorPromise ??= pipeline("feature-extraction", config.embeddings.hfModel, {
    dtype: "q8",
  }) as Promise<FeatureExtractionPipeline>;
  return extractorPromise;
}

/**
 * Embeds text with multilingual-e5-base (768 dimensions, normalised).
 * e5 models expect a "query: " or "passage: " prefix; use "passage" for stored summaries.
 */
export async function embed(text: string, kind: "query" | "passage" = "query"): Promise<number[]> {
  const model = await extractor();
  const output = await model(`${kind}: ${text}`, { pooling: "mean", normalize: true });
  const vector = Array.from(output.data as Float32Array);
  if (vector.length !== config.embeddings.dimensions) {
    throw new Error(`Embedding has ${vector.length} dimensions, expected ${config.embeddings.dimensions}`);
  }
  return vector;
}

/** pgvector literal, e.g. "[0.1,0.2]". */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
