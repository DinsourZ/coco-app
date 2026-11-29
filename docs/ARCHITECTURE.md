# CoCo App Architecture

## 1. Purpose & Boundary with Private CoCo OS

**CoCo App** is the public standalone native mobile companion client (Android & iOS) for the CoCo robot platform.

- **Public (`DinsourZ/coco-app`)**: Mobile UI (`Chat`, `Workflows`, `Approvals`, `Devices`, `Pairing`, `Settings`), platform-agnostic API client, WebSocket client, client-facing JSON Schemas, TypeScript protocol validators, synthetic Mock Mode, tests, and collaboration docs.
- **Private (`DinsourZ/coco-os`)**: FastAPI backend, AI provider integrations & keys, tool execution policy & approval store, device WebSocket gateway & private X.509 PKI, signed OTA release catalog, ESP32-S3 firmware (including `CocoEchoReference` + Q15 NLMS AEC), mechanical v3.1 CAD, Sentinel ops/telemetry storage, and deployment configs.

```mermaid
flowchart LR
  App["CoCo App (Android / iOS, Expo RN + TS)"] -->|"HTTPS Bearer (RAM-only console / approver / audit tokens)"| Backend["Private CoCo OS Backend (FastAPI)"]
  App -->|"WSS /ws/app (first-frame app.auth + workflow/device hints)"| Backend
  Backend -->|"Policy / Approvals / PKI / OTA / AI / Device WS"| Device["ESP32-S3 Robot"]
  App -.->|"Offline Dev (Zero Hardware)"| Mock["MockCoCoClient (Synthetic Data)"]
```

## 2. Mobile Stack Evaluation (Expo React Native vs. Flutter)

Before scaffolding `coco-app`, `DinsourZ/coco-os` (`integration/coco-full-recovery-20261114` @ `8b981d7befd6c733f4b7b5942cabd4a64d8f92c8`) was audited:

| Criterion | Expo React Native + TypeScript | Flutter (Dart) |
|---|---|---|
| Existing mobile code in `coco-os` | React 18.3 + TypeScript 5.5 console (`platform/web/src/api/*`) | None (0 Dart/Flutter files) |
| Reuse of verified protocol validators | High — direct port of `exactJson`, `controlContext`, `displayObservation`, `chatCancellation`, `ownedApprovals`, `approvalResponses`, `ApiError`, and REST/WS contracts | Low — full manual rewrite in Dart with drift risk against backend |
| Native Android & iOS output | Genuine native Android/iOS builds via React Native 0.76 + Expo SDK 52 (not a PWA) | Genuine native builds |
| CI & local verification cost | Runs natively on standard Node 20 CI (`tsc`, `vitest`, `expo export --platform android --platform ios`) | Requires full Flutter SDK toolchain |

**Decision**: **Expo React Native + TypeScript** is selected for verifiable contract parity, low migration cost, and genuine native Android/iOS compilation.

## 3. Repository Structure

| Directory | Responsibility |
|---|---|
| `protocol/` | Extracted client-facing JSON Schemas & protocol specification (`app_message`, `tool_call`, `audio_*`, `voice_utterance`). |
| `packages/protocol/` | Pure TypeScript types and strict runtime validators (`exactJson`, `controlContext`, `displayObservation`, `chatCancellation`, `ownedApprovals`, `approvalResponses`, `deviceObservation`, plus workflow, voice session, receipt, security posture, and governance hash-chain contracts). Zero DOM/browser globals. |
| `packages/api-client/` | Platform-agnostic `HttpCoCoClient`, `openAppSocket` (`/ws/app`), `InMemoryAuthStore` (with background auto-lock policy), `validateBackendUrl`, `ApiError`/`operatorErrorMessage`, and synthetic `MockCoCoClient`. |
| `src/` | Native Expo React Native UI (`App.tsx`, `CoCoContext`, `AppNavigator`, global `EmergencyStopBar`, `ChatScreen`, `WorkflowsScreen`, `ApprovalsScreen`, `DevicesScreen`, `PairingScreen`, `SettingsScreen`). |
| `tests/` | Vitest unit & backend-contract test suites using 100% synthetic fixtures (`apiClient`, `config`, `mockClient`, `productCapabilities`, `protocol`, `securityAndApprovals`, `socket`). |
| `scripts/secret_scan.mjs` | Deterministic scanner enforcing zero secrets, zero private IPs/URLs, zero forbidden files, and permissive direct dependency licenses. |
| `docs/` | Architecture, migration provenance (`MIGRATION_MAP.md`), and multi-agent workflow (`AGENT_WORKFLOW.md`). |

## 4. Security & Safety Invariants

1. **Configurable HTTPS/WSS Only**: Remote backends must use `https://` (`wss://` for `/ws/app`). Cleartext `http://`/`ws://` is blocked unless the user explicitly enables local loopback development (`localhost` / `127.0.0.1` / `[::1]`). Every request sets `credentials: 'omit'` and `cache: 'no-store'`.
2. **3-Role Volatile RAM Isolation & Auto-Lock**:
   - `console`: Chat, workflows, companion memory, bounded device actions, pairing, non-secret security posture (`/api/operations/security-posture`), requester-owned approval withdrawal (`/api/approvals/mine`), and owner-isolated timeline/Sentinel receipts.
   - `approver`: Separation-of-duties review queue (`/api/approvals`, approve/reject).
   - `audit`: Read-only redacted tool/approval audit streams and SHA-256 hash-chained governance security log (`/api/tools/security-log`).
   - All tokens live strictly in `InMemoryAuthStore`. When **Auto-Lock RAM Tokens on Background** is enabled (default `true`), entering OS `'background'` state immediately wipes all 3 role tokens and increments auth revisions.
3. **Foreground-Aware First-Frame WebSocket Auth**: `/ws/app` connects only while foregrounded (`AppState === 'active'`), sends `{"type":"app.auth","token":"..."}` as its first frame, pings every 30s, and triggers authoritative REST refreshes on `app.device_update` and `app.workflow_update`.
4. **Independent Emergency STOP**: `EmergencyStopBar` is mounted above tab navigation, invokes `POST /api/devices/{id}/motion/stop` without `X-CoCo-Control-*` precondition headers, displays genuine server confirmation or error, and reminds operators that software STOP never replaces physical `V+` / `OE` power cutoff.
5. **Safe Non-Locomotion Presets & Non-Authorizing Receipts**: Coordinated interaction presets never actuate tracks (`actuates_tracks: false`) and degrade to face-only when motion gates are latched. Timeline acknowledgments and synced Sentinel receipts record human triage only (`acknowledgment_grants_authority: false`) and never clear sticky device faults.
6. **Plain-Text Pairing QR & Native Audio Boundaries**: `PairingScreen` encodes **only** the plain-text `pairing_code` (never an auto-claim URL). Native microphone drafts and reply playback share a cancellable OS audio lease, bounded media validation and private temporary-file cleanup. Recordings go to the existing ASR service via bounded AAC ingress, with transcript review before Send. Real-phone microphone, routing and interruption acceptance remain open. Push notifications remain `not_implemented`. See [native voice input](NATIVE_VOICE_INPUT.md) and [native reply audio](NATIVE_REPLY_AUDIO.md).
