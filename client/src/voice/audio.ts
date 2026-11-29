// Microphone capture at 16 kHz mono, plus WAV encoding and simple silence detection.

export const TARGET_RATE = 16_000;

/** Linear resampling for browsers that ignore the requested AudioContext sample rate. */
export function resample(input: Float32Array, fromRate: number, toRate: number): Float32Array {
  if (fromRate === toRate) return input;
  const ratio = fromRate / toRate;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = pos - i0;
    out[i] = input[i0]! * (1 - frac) + input[i1]! * frac;
  }
  return out;
}

/** Float samples in [-1, 1] to int16-scale values, as openWakeWord expects. */
export function toInt16Scale(input: Float32Array): Float32Array {
  const out = new Float32Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const v = Math.max(-1, Math.min(1, input[i]!));
    out[i] = Math.round(v * 32767);
  }
  return out;
}

/** Encodes int16-scale samples as a 16-bit mono WAV file. */
export function encodeWav(samples: Float32Array, sampleRate = TARGET_RATE): ArrayBuffer {
  const dataBytes = samples.length * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i]!))), true);
  }
  return buffer;
}

export function rms(samples: Float32Array): number {
  if (samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) sum += samples[i]! * samples[i]!;
  return Math.sqrt(sum / samples.length);
}

export type MicHandle = { stop: () => void };

/**
 * Opens the microphone and calls onChunk with 1280-sample int16-scale chunks at 16 kHz.
 * Must be started from a user gesture (tap) because browsers block audio without one.
 */
export async function startMic(onChunk: (chunk: Float32Array) => void, existing?: AudioContext): Promise<MicHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true },
  });
  // The context must come from the user's tap. Loading the model can take seconds, and a context made
  // after that is suspended, which silently stops the microphone. Callers pass the one made in the tap.
  const ctx = existing ?? new AudioContext({ sampleRate: TARGET_RATE });
  if (ctx.state === "suspended") await ctx.resume();
  const source = ctx.createMediaStreamSource(stream);
  // ScriptProcessor is deprecated but works everywhere; an AudioWorklet can replace it later.
  const processor = ctx.createScriptProcessor(4096, 1, 1);

  const CHUNK = 1280;
  let pending = new Float32Array(0);
  processor.onaudioprocess = (event) => {
    const raw = event.inputBuffer.getChannelData(0);
    const at16k = resample(raw, ctx.sampleRate, TARGET_RATE);
    const merged = new Float32Array(pending.length + at16k.length);
    merged.set(pending, 0);
    merged.set(at16k, pending.length);
    let offset = 0;
    while (merged.length - offset >= CHUNK) {
      onChunk(toInt16Scale(merged.subarray(offset, offset + CHUNK)));
      offset += CHUNK;
    }
    pending = merged.slice(offset);
  };
  source.connect(processor);
  processor.connect(ctx.destination);

  return {
    stop: () => {
      processor.disconnect();
      source.disconnect();
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}
