import type { VoiceDraftTranscription } from './types';

export const MAX_MOBILE_RECORDING_BYTES = 131072;
export const MOBILE_RECORDING_MS = 7000;

export interface MobileVoiceAvailability {
  schema_version: 1;
  state: 'CONFIGURED' | 'UNAVAILABLE';
  reason: 'ASR_DECODER_UNAVAILABLE' | 'ASR_UNAVAILABLE' | 'ASR_BUSY' | null;
  basis: 'CONFIGURATION';
  microphone_verified: false;
  language: 'zh-CN' | 'en-US';
  generation: number;
  content_type: 'audio/mp4'; codec: 'aac';
  max_encoded_bytes: 131072; max_decoded_bytes: 262144; max_recording_ms: 7000;
}

export function readMobileVoiceAvailability(value: unknown): MobileVoiceAvailability {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid voice availability');
  const v = value as Record<string, unknown>;
  const exact = (value: unknown, expected: number) => value === expected || value === BigInt(expected);
  const generation = typeof v.generation === 'bigint' ? Number(v.generation) : v.generation;
  if (!exact(v.schema_version, 1) || !['CONFIGURED', 'UNAVAILABLE'].includes(v.state as string)
    || (v.state === 'CONFIGURED' ? v.reason !== null : !['ASR_DECODER_UNAVAILABLE', 'ASR_UNAVAILABLE', 'ASR_BUSY'].includes(v.reason as string))
    || v.basis !== 'CONFIGURATION' || v.microphone_verified !== false || !['zh-CN', 'en-US'].includes(v.language as string)
    || typeof generation !== 'number' || !Number.isSafeInteger(generation) || generation < 0
    || v.content_type !== 'audio/mp4' || v.codec !== 'aac' || !exact(v.max_encoded_bytes, MAX_MOBILE_RECORDING_BYTES)
    || !exact(v.max_decoded_bytes, 262144) || !exact(v.max_recording_ms, MOBILE_RECORDING_MS)) throw new Error('Invalid voice availability');
  return { schema_version: 1, state: v.state as MobileVoiceAvailability['state'], reason: v.reason as MobileVoiceAvailability['reason'],
    basis: 'CONFIGURATION', microphone_verified: false, language: v.language as MobileVoiceAvailability['language'], generation,
    content_type: 'audio/mp4', codec: 'aac', max_encoded_bytes: 131072, max_decoded_bytes: 262144, max_recording_ms: 7000 };
}

export function validateMobileRecording(audio: Uint8Array): void {
  if (!(audio instanceof Uint8Array) || audio.byteLength < 16 || audio.byteLength > MAX_MOBILE_RECORDING_BYTES
    || audio[4] !== 102 || audio[5] !== 116 || audio[6] !== 121 || audio[7] !== 112) {
    throw new Error('Invalid mobile recording');
  }
}

/** Bounded Base64 decoder for Hermes; native cache reads never use global Buffer. */
export function mobileRecordingBytes(encoded: string): Uint8Array {
  if (!encoded || encoded.length > Math.ceil(MAX_MOBILE_RECORDING_BYTES / 3) * 4 || encoded.length % 4
    || !/^[A-Za-z0-9+/]*={0,2}$/.test(encoded)) throw new Error('Invalid mobile recording');
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const size = encoded.length / 4 * 3 - padding;
  if (size > MAX_MOBILE_RECORDING_BYTES) throw new Error('Recording too large');
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const bytes = new Uint8Array(size);
  for (let i = 0, j = 0; i < encoded.length; i += 4) {
    const a = alphabet.indexOf(encoded[i]), b = alphabet.indexOf(encoded[i + 1]);
    const c = alphabet.indexOf(encoded[i + 2]), d = alphabet.indexOf(encoded[i + 3]);
    bytes[j++] = (a << 2) | (b >> 4);
    if (j < size) bytes[j++] = ((b & 15) << 4) | (Math.max(c, 0) >> 2);
    if (j < size) bytes[j++] = ((Math.max(c, 0) & 3) << 6) | Math.max(d, 0);
  }
  validateMobileRecording(bytes);
  return bytes;
}

export function readMobileDraft(value: unknown): VoiceDraftTranscription {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid voice draft');
  const v = value as Record<string, unknown>;
  const integer = (value: unknown, min: number, max: number): number => {
    if (typeof value === 'bigint' && value >= BigInt(min) && value <= BigInt(max)) return Number(value);
    if (typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max) return value;
    throw new Error('Invalid voice draft');
  };
  const generation = integer(v.generation, 0, Number.MAX_SAFE_INTEGER);
  const received_bytes = integer(v.received_bytes, 3200, 262144), duration_ms = integer(v.duration_ms, 100, 8192);
  if ((v.schema_version !== 1 && v.schema_version !== 1n) || v.mode !== 'utterance' || typeof v.text !== 'string'
    || !v.text.trim() || Array.from(v.text).length > 2000 || !['zh-CN', 'en-US'].includes(v.language as string)
    || received_bytes % 2 || duration_ms !== Math.floor(received_bytes / 32)) throw new Error('Invalid voice draft');
  return { schema_version: 1, mode: 'utterance', text: v.text, language: v.language as VoiceDraftTranscription['language'],
    generation, received_bytes, duration_ms };
}
