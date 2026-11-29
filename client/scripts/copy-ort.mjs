// Copies onnxruntime-web's WASM runtime into public/ort so the browser can load it from /ort/.
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "..", "..", "node_modules", "onnxruntime-web", "dist");
const dest = join(here, "..", "public", "ort");

mkdirSync(dest, { recursive: true });
let copied = 0;
for (const file of readdirSync(src)) {
  if (/^ort-wasm.*\.(wasm|mjs)$/.test(file)) {
    copyFileSync(join(src, file), join(dest, file));
    copied++;
  }
}
console.log(`Copied ${copied} onnxruntime-web files to public/ort`);
