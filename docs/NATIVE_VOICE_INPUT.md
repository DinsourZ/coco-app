# Native microphone voice drafts

The Chat Voice Draft drawer now records actual Android/iOS microphone audio
using the existing pinned `expo-audio` module. Tap Record, allow the OS prompt,
then Stop & transcribe (or wait seven seconds). Review/edit the returned draft,
choose Use draft and press the normal Send button. Recording does not send a
chat, invoke tools, or issue device actions. Live Mode and Console access are
required. Mock session controls are explicitly synthetic and do not open a mic.
Before opening the mic, the App reads `GET /api/voice/transcribe/mobile`.
Unavailable recognition, a missing decoder or an unsupported older server
leaves the microphone closed and reports the setup issue. `CONFIGURED` is a
configuration observation, never a claim of microphone/recognition quality.

The phone sends mono 22.05-kHz, 32-kbit/s AAC in an M4A container to the private
backend `POST /api/voice/transcribe/mobile` with `Content-Type: audio/mp4` and
the volatile Console Bearer header. Uploads contain raw audio bytes, not file
paths, base64 JSON, tokens in URLs or an external cloud transcription call.
The backend converts to the existing mono 16-kHz PCM ASR contract. Encoded data
is capped at 128 KiB, decoded utterances at 8.192 s. Server ASR and FFmpeg must
be provisioned separately; an older server or unavailable decoder fails clearly.
No recognition retry or uncertain request replay is automatic.

Capture closes on cancellation, drawer/tab/conversation changes, background,
account/backend changes or native interruption. Late permission grants and
transcripts cannot reopen recording or populate a new account's composer.
Background auto-lock also applies during an OS permission dialog: if it causes
a foreground/identity change, return to the app and tap Record again. This
does not relax the token lifecycle to accommodate permission prompts.

Playback and recording share a native audio lease. A replacement stops the
previous owner and waits for recorder/player/file cleanup before changing the
OS session. Recording uses a private SDK cache file, checks its size before
reading, deletes it after stop/cancel, and resets recording mode before releasing
ownership. Android also enforces a native 64-KiB file limit. The seven-second
timer depends on the JS event loop; captures over 7.5 s fail locally and the
backend rejects overflow rather than transcribing a truncated prefix. OS/process
death can leave a private OS cache file; cache cleanup remains an OS responsibility.

Run normal `npm ci` before building. Postinstall applies one explicit MIT source
fix to the pinned `expo-audio` 0.3.5 Android recorder: its `record` function used
an inverted `isPrepared` guard. The script is idempotent and fails on unknown
versions/source instead of silently accepting an unpatched recorder. If using
`--ignore-scripts`, run `node scripts/patch-expo-audio.cjs` before native builds.
The narrow native adapter uses this SDK's flattened native recorder options.
Changing Expo requires revisiting this boundary and removing the patch once
upstream includes the fix.

A native rebuild is required for microphone permissions and the native patch.
Expo config introspection checks permission configuration without producing a
phone binary. Tests use synthetic bytes and mocked native calls; backend codec
tests use generated tones. Physical microphone quality, Bluetooth, phone calls,
OS interruption behavior and recognition accuracy still require real phones.

Remaining voice work: continuous low-latency capture/partial ASR, full voice-call
UI, and calibrated mobile AEC/barge-in. These are not claimed by this bounded
draft feature. APNs/FCM push registration also remains unimplemented.
