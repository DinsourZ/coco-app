import type { VoiceSpeechWavResult } from './types';

export const MAX_REPLY_WAV_BYTES = 1000044;

/** The private speech endpoint emits a bounded canonical PCM16 WAV. */
export function validateReplyWav(audio: Uint8Array): Pick<VoiceSpeechWavResult, 'audio' | 'byteLength' | 'durationMs' | 'sampleRate' | 'channels' | 'validRiffHeader'> {
  if (!(audio instanceof Uint8Array) || audio.byteLength < 46 || audio.byteLength > MAX_REPLY_WAV_BYTES) throw new Error('Invalid reply audio');
  const header = new DataView(audio.buffer, audio.byteOffset, audio.byteLength);
  const channels = header.getUint16(22, true), rate = header.getUint32(24, true);
  const align = header.getUint16(32, true), bytes = header.getUint32(40, true);
  if (header.getUint32(0) !== 0x52494646 || header.getUint32(8) !== 0x57415645
    || header.getUint32(4, true) !== audio.byteLength - 8 || header.getUint32(12) !== 0x666d7420
    || header.getUint32(16, true) !== 16 || header.getUint16(20, true) !== 1 || ![1, 2].includes(channels)
    || rate < 8000 || rate > 48000 || align !== channels * 2 || header.getUint32(28, true) !== rate * align
    || header.getUint16(34, true) !== 16 || header.getUint32(36) !== 0x64617461
    || bytes !== audio.byteLength - 44 || bytes < align || bytes % align !== 0
    || bytes / align / rate > 30) throw new Error('Invalid reply audio');
  return { audio, byteLength: audio.byteLength, durationMs: bytes / align / rate * 1000,
    sampleRate: rate, channels: channels as 1 | 2, validRiffHeader: true };
}

export async function readReplyWav(response: Response): Promise<VoiceSpeechWavResult> {
  if (response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'audio/wav') {
    void response.body?.cancel?.().catch(() => {}); throw new Error('Reply audio unavailable');
  }
  const length = response.headers.get('Content-Length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_REPLY_WAV_BYTES || Number(length) < 46)) {
    void response.body?.cancel?.().catch(() => {}); throw new Error('Reply audio too large');
  }
  let audio: Uint8Array;
  const reader = response.body?.getReader?.();
  if (reader) {
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) {
        const next = await reader.read(); if (next.done) break;
        size += next.value.byteLength;
        if (size > MAX_REPLY_WAV_BYTES) { await reader.cancel(); throw new Error('Reply audio too large'); }
        chunks.push(next.value);
      }
      audio = new Uint8Array(size); let offset = 0;
      for (const chunk of chunks) { audio.set(chunk, offset); offset += chunk.byteLength; }
    } finally { reader.releaseLock(); }
  } else {
    // Hermes fetch may not expose ReadableStream. Publication/decoding remains
    // bounded even in that case; the private server also caps response size.
    audio = new Uint8Array(await response.arrayBuffer());
  }
  const language = response.headers.get('X-CoCo-Language');
  const generation = response.headers.get('X-CoCo-Voice-Generation');
  const parsed = generation !== null && /^\d+$/.test(generation) ? Number(generation) : NaN;
  return { ...validateReplyWav(audio), language: language === 'zh-CN' || language === 'en-US' ? language : null,
    generation: Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null };
}

/** At most 2000 code points and 32 chunks, without splitting surrogate pairs. */
export function replySpeechSegments(text: string): string[] {
  const characters = Array.from(text.trim()).slice(0, 2000), parts: string[] = [];
  let offset = 0;
  while (offset < characters.length) {
    const cjk = /[\u3400-\u9fff\u3040-\u30ff\uac00-\ud7af]/u.test(characters.slice(offset, offset + 320).join(''));
    const limit = cjk ? 80 : 320, minimum = cjk ? 64 : 160;
    let count = Math.min(limit, characters.length - offset);
    if (count === limit && offset + count < characters.length) {
      let sentence = 0, word = 0;
      for (let index = minimum - 1; index < count; index++) {
        const value = characters[offset + index];
        if (/[。！？；.!?;\n]/u.test(value)) sentence = index + 1;
        if (/\s/u.test(value)) word = index + 1;
      }
      count = sentence || (!cjk && word) || count;
    }
    const part = characters.slice(offset, offset + count).join('').trim();
    if (part) parts.push(part);
    offset += count;
  }
  return parts;
}

/** Hermes-compatible bounded encoding, without Buffer or a new dependency. */
export function replyAudioBase64(bytes: Uint8Array): string {
  if (bytes.byteLength > MAX_REPLY_WAV_BYTES) throw new Error('Reply audio too large');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const chunks: string[] = []; let part = '';
  for (let index = 0; index < bytes.length; index += 3) {
    const a = bytes[index], b = bytes[index + 1] ?? 0, c = bytes[index + 2] ?? 0;
    part += alphabet[a >> 2] + alphabet[((a & 3) << 4) | (b >> 4)]
      + (index + 1 < bytes.length ? alphabet[((b & 15) << 2) | (c >> 6)] : '=')
      + (index + 2 < bytes.length ? alphabet[c & 63] : '=');
    if (part.length >= 8192) { chunks.push(part); part = ''; }
  }
  chunks.push(part); return chunks.join('');
}
