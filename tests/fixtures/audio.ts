import type { VoiceSpeechWavResult } from '@coco/protocol';

/** Synthetic 200 ms PCM16 mono/16k fixture, not recorded user speech. */
export function fixtureReplyAudio(): VoiceSpeechWavResult {
  const audio = new Uint8Array(6444), header = new DataView(audio.buffer);
  for (const [offset, value] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) {
    for (let index = 0; index < value.length; index++) audio[offset + index] = value.charCodeAt(index);
  }
  header.setUint32(4, 6436, true); header.setUint32(16, 16, true); header.setUint16(20, 1, true);
  header.setUint16(22, 1, true); header.setUint32(24, 16000, true); header.setUint32(28, 32000, true);
  header.setUint16(32, 2, true); header.setUint16(34, 16, true); header.setUint32(40, 6400, true);
  return { audio, byteLength: 6444, durationMs: 200, sampleRate: 16000, channels: 1, validRiffHeader: true, language: 'en-US', generation: 1 };
}
