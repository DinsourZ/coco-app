# Native reply audio

Chat's **Read reply** button synthesizes and plays the reply on the phone through
the existing private `POST /api/voice/speech` API. It never runs tools or dispatches
robot audio. Mock Mode exposes **Play sample audio**, a short synthetic tone,
without presenting it as TTS. No reply autoplays.

The audio adapter pins Expo SDK 52's `expo-audio` 0.3.5 and `expo-file-system`
18.0.12. Install the updated dependencies and use a native build containing these
modules. An older binary without the module reports audio unavailable while the
rest of the App remains usable. The adapter is loaded only on explicit playback.
The versioned [Expo playback API](https://github.com/expo/expo/blob/sdk-52/packages/expo-audio/src/ExpoAudio.ts)
and [player lifecycle](https://github.com/expo/expo/blob/sdk-52/packages/expo-audio/src/AudioModule.types.ts)
are the integration contract.

Only canonical PCM16 WAV is admitted: mono/stereo, 8–48 kHz, at most 1000044
bytes and 30 seconds per segment. Headers, frame alignment, byte rate and declared
data sizes are checked before native decoding. Unknown/compressed/oversized audio
fails; it never becomes a successful playback marker. Authorization generation
and cancellation are checked again after receipt.

Replies are limited to the first 2000 Unicode code points, split at nearby
sentence/word boundaries into at most 32 segments. CJK windows use at most 80
code points; other windows use 320. The next segment is synthesized only after
the preceding player reports completion and releases its resources. The UI
distinguishes preparation, observed native playback, completion and interruption.
A failed segment stops the sequence without retrying earlier audio. This is
segmented synthesis, without a claim of provider streaming or gapless playback.

One owner covers synthesis, setup and playback. A new read request, starting a
voice draft, switching account/backend, leaving Chat, backgrounding or pressing
Stop revokes it. Late synthesis cannot play; a late native resource is disposed.
Each awaited stage has a 40-second owner deadline. Native playback also has its
validated duration plus a ten-second loading/completion allowance. Cancellation
does not claim that a provider's already-running worker has physically exited.

Playback uses a randomized WAV file in the app's private cache directory,
`coco-reply-speech-v1`. The URI contains no text, account ID or token. Stop/end
releases the listener/player and deletes that owner's file. A crash can leave a
cache file; the first playback after restart cleans up to 64 matching orphan
files without deleting files still owned by another pending player. Deletion
failures are reported as a failed lifecycle rather than a successful completion.
There is no transcript/audio export, external-storage access or background player.
Playback does not request microphone permission. The separate explicit
[voice draft recorder](NATIVE_VOICE_INPUT.md) owns that prompt. Playback and
capture serialize native session setup and cleanup through a shared audio lease;
Android external-storage access remains blocked.

Targeted checks cover PCM/bounds/Unicode, sequential ownership, late cancellation,
native adapter events and file/player cleanup using synthetic fixtures. Native
configuration and TypeScript are checked separately. No phone speaker quality,
Bluetooth/headphone route, call interruption or physical-device acceptance is
claimed by these software checks. Continuous voice calls and APNs/FCM remain
unfinished capabilities; bounded microphone drafts now have software bindings.
