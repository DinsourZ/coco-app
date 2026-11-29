# CoCo App

Native Android & iOS companion app for **CoCo OS**, built with **Expo React Native + TypeScript**.

> **Security Boundary**: CoCo App is a public thin client. All AI provider keys, tool authorization policies, approval enforcement, device WebSocket routing, private X.509 CA keys, OTA trust rings, and physical hardware safety controls remain exclusively in the private `DinsourZ/coco-os` backend and ESP32-S3 firmware.

## Core Capabilities (Phase 1 + Phase 2 + Security Governance)

- **Native Android & iOS Architecture**: Expo SDK 52 + React Native 0.76 + strict TypeScript (`packages/protocol`, `packages/api-client`, `src/`) with 6 top-level tabs (`Chat`, `Workflows`, `Approvals`, `Devices`, `Pairing`, `Settings`).
- **Zero-Hardware Mock Mode**: Defaults to synthetic **Mock Mode** so UI, workflows, approvals, and governance views can be developed and tested without a physical robot or private backend.
- **Configurable HTTPS / WSS Backend**: Enter your private CoCo OS `https://` URL at runtime (cleartext `http://` is blocked except for explicit local loopback development). Zero hardcoded server addresses or keys.
- **3-Role Volatile RAM Auth, Socket Retirement & Background Auto-Lock**: `console`, `approver`, and `audit` tokens live strictly in volatile RAM (`InMemoryAuthStore`), authenticated via `Authorization: Bearer` (`credentials: 'omit'`) and first-frame `app.auth` (`/ws/app`). Notification sockets retire immediately when Console credentials rotate or clear (including A→B→A). Includes default-on **Auto-Lock RAM Tokens on Background** to wipe volatile tokens immediately when the app leaves foreground into background, plus verified account & credential expiry inspection (`GET /api/identity`).
- **Chat, Multi-Model Routing, Memory & Voice Drafts (`ChatScreen`)**:
  - Real `/api/chat` contract with per-turn AI model profile selection (`/api/ai/profiles`), per-request model-call allowance ceiling (`1..5`), in-flight cancellation (`POST /api/chat/requests/{id}/cancel`), and v2 saved conversation history, including explicit unresolved-turn continuation warnings.
  - Live replies display the response profile and validated provider-reported input/output/total Token counts, per-profile coverage and unknown usage separately from the call allowance. Missing statistics never become a zero-usage claim or prevent a valid reply.
  - Structured opt-in **Companion Memory** CRUD (`/api/memory`, data-only prompt context; never re-authorizes actions).
  - **Native microphone drafts** record up to seven seconds, transcribe through the private mobile-audio ASR ingress, and require draft review plus normal Send. Capture and playback share native ownership with cancellation and private cache cleanup. See [native voice input](docs/NATIVE_VOICE_INPUT.md).
  - Mock-only **Progressive Voice Draft Drawer** exercising bounded single-shot & streaming PCM16 **Voice Draft ASR** (`/api/voice/transcribe`, `/api/voice/transcribe/sessions/*`) with live partial preview and composer insertion.
  - **Native Reply Speech** plays validated PCM16 WAV segments via `expo-audio`, with explicit read/stop, per-segment progress, one audio owner and foreground/account/conversation cancellation. Private temporary WAV files are deleted after playback/cancellation; Mock Mode plays a clearly labeled sample tone. See [native reply audio](docs/NATIVE_REPLY_AUDIO.md).
  - **Bounded Half-Duplex Continuous Voice Session (`VoiceCallPanel`)**: Multi-turn (max 4 turns) sequential `mic → ASR → chat → WAV playback` over shared `nativeAudioLease` so recording and speaker output never overlap. Supports `Confirm Each Turn` (default) and `Hands-Free Q&A` (which automatically pauses in `awaiting_confirmation` whenever actuation/STOP/privileged keywords appear, and pauses in `paused_tool_review` whenever a turn emits a tool call or pending approval).
- **Bounded Multi-Step Workflows (`WorkflowsScreen`)**: Launch, inspect, cancel, and explicitly continue reviewed workflows (`/api/workflows*`) without automatic replay, owner-scoped complete redacted final replies with read/copy and UTF-8 integrity checks, plus live runtime slot telemetry (`/api/workflows/runtime`) and signed-cursor workflow history search (`/api/workflows/query`).
  - Live task detail now follows socket hints with foreground polling, shows saved answers, tool status and provider-reported Token coverage, and supports optional per-step review. Ambiguous launches can be looked up by their original request ID without reposting; newer optional features require the corresponding backend capability.
  - **Inspect tool records** opens retained task-correlated tool steps and later approval outcomes using independent Audit access. Records are read-only; missing history never means no effect, and opening the view never approves, continues or replays work.
  - **Follow across tabs** keeps one selected task visible above navigation, follows foreground progress/socket hints outside Workflows, and opens the same retained task on tap. Following stops on identity/backend change or explicit Unfollow; it never cancels or resumes the server task.
- **Separation-of-Duties Approvals & Security Audit (`ApprovalsScreen`)**:
  - **Console Role**: Inspect requester-owned approvals (`/api/approvals/mine`), withdraw pending requests, and read non-secret deployment security posture (`/api/operations/security-posture`) plus private store disaster-recovery coverage (`/api/operations/backup-coverage`) and redacted readiness JSON export (`/api/operations/readiness-report`).
  - **Approver Role**: Independently approve or reject pending tool/motion requests (`/api/approvals`).
  - **Audit Role**: Read redacted tool/approval audit streams and verify the SHA-256 hash-chained governance security log (`/api/tools/security-log`).
- **Devices, Safe Interaction Presets, Dated AEC Telemetry, OTA/PKI & Synced Receipts (`DevicesScreen`)**: Online/offline state, display observation, safe non-locomotion expression + head interaction presets (`/api/devices/{id}/behavior/{preset}`, `actuates_tracks=false`, degrades to face-only when motion gates are latched), dated software AEC observations (`GET /api/devices/{id}/voice`, conservative local age progression to `STALE`, `hardware_acoustic_verified=false`) & segmented speech delivery classification (`COMPLETED_PLAYBACK` vs `PARTIAL_DELIVERY`), per-device credential rotate/revoke, OTA readiness & X.509 PKI certificate status, unified 5-source device timeline with owner-isolated acknowledgments, and server-synchronized Sentinel rule notice read receipts (`/api/sentinel/v1/notifications/receipts`).
- **Device Pairing (`PairingScreen`)**: Create/list/cancel one-time pairing tickets with expiry countdowns and native View-based plain-text QR code rendering (encodes only `pairing_code`, never auto-claims).
- **Independent Emergency STOP (`EmergencyStopBar`)**: Globally mounted above navigation, calling `POST /api/devices/{id}/motion/stop` without `X-CoCo-Control-*` precondition headers, reporting genuine server outcomes, and reminding operators that software STOP never replaces physical `V+` / `OE` power cutoff.
- **Foreground Device Alerts**: Opt-in cross-tab alert strip reads retained Sentinel warning/critical facts every 15 seconds while foregrounded. Expand to inspect active alerts or open a known device; unavailable storage/data stays explicit. Monitoring pauses in background and resets on account/backend changes, without phone-side persistence or control actions.
- **Alert Subscriptions & Foreground Catch-Up Digest (`SettingsScreen`)**: Owner-scoped opt-in push subscription management (`/api/notifications/push/*`) hashing submitted device tokens immediately with SHA-256 (zero raw token echo) and refreshing a redacted foreground catch-up digest (pending owned approvals, active critical Sentinel alerts, recent terminal workflows; `grants_approval_or_control_authority=false`).
- **Notification Inbox**: Open retained approvals, critical alerts and ended tasks from any tab, with direct navigation to the source. Optional foreground monitoring and explicit source availability reuse the existing digest API; no automatic approval, task replay or background-push claim. See [notification inbox](docs/NOTIFICATION_INBOX.md).
- **Honest Hardware & OS Relay Boundaries**: Native microphone drafts, reply playback, and bounded half-duplex voice turn-taking have software bindings (`hardwareAudioVerified=false`); real-phone acoustic/Bluetooth acceptance and native OS APNs/FCM cloud relay entitlements (`push_notifications`) remain open.

## Quick Start

```bash
npm ci
npm run verify
npm start
```

### Verification Commands

| Command | Purpose |
|---|---|
| `npm run typecheck` | Strict TypeScript type checking across `packages/`, `src/`, `tests/` |
| `npm run test` | Unit & backend-contract tests with 100% synthetic fixtures |
| `npm run secret-scan` | Scans for forbidden files, secrets, private IPs/URLs, and direct dependency licenses |
| `npm run export:native` | Compiles Expo React Native production bundles for Android & iOS |
| `npm run verify` | Runs all four checks sequentially |

## Documentation

- [Architecture (`docs/ARCHITECTURE.md`)](./docs/ARCHITECTURE.md)
- [Migration Map (`docs/MIGRATION_MAP.md`)](./docs/MIGRATION_MAP.md)
- [Multi-Agent Governance (`AGENTS.md`)](./AGENTS.md)
- [Multi-Agent Workflow (`docs/AGENT_WORKFLOW.md`)](./docs/AGENT_WORKFLOW.md)
- [Client Protocol (`protocol/coco_protocol.md`)](./protocol/coco_protocol.md)
- [Contributing (`CONTRIBUTING.md`)](./CONTRIBUTING.md)
- [Third-Party Notices (`NOTICE.md`)](./NOTICE.md)

## License

MIT — see [`LICENSE`](./LICENSE) and [`NOTICE.md`](./NOTICE.md).
