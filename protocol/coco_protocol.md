# CoCo App Client Protocol (v0.1)

Adapted from CoCo OS `protocol/coco_protocol.md` (`integration/coco-full-recovery-20261114` @ `8b981d7befd6c733f4b7b5942cabd4a64d8f92c8`) for the public CoCo App mobile client. Authoritative JSON Schemas reside in [`protocol/schemas/`](./schemas/).

## Security Boundaries

- **Server-Side Authority**: All tool authorization, approval decisions, actuation bounds, and hardware safety checks live exclusively in the private CoCo OS backend and ESP32-S3 firmware.
- **No AI Provider Secrets in Client**: AI provider API keys never enter CoCo App.
- **Role-Scoped In-Memory Tokens**: CoCo App separates `console`, `approver`, and `audit` bearer tokens in volatile RAM. Tokens are never placed in URL query strings, cookies, logs, or plaintext disk files.
- **Software STOP vs. Physical Safety**: `POST /api/devices/{device_id}/motion/stop` is an independent, precondition-free software control command. It does **not** replace physical actuator power cutoff.
- **Plain-Text Pairing Codes**: One-time 192-bit pairing tickets are created via REST (`POST /api/device-pairing/tickets/{device_id}`). QR codes displayed in the app encode **only** the plain-text `pairing_code` and never auto-claim or embed bearer tokens.

## Verified REST Endpoints (Client-Facing)

| Endpoint | Role | Purpose |
|---|---|---|
| `GET /health` | Public | Backend health, version, AI/voice status summary |
| `POST /api/chat` | `console` | Send chat turn (`text`, optional `device_id`, `request_id`, `conversation_id`, `remember`) |
| `POST /api/chat/requests/{request_id}/cancel` | `console` | Register cancellation for an in-flight chat request (`202 Accepted`) |
| `GET /api/chat/conversations` | `console` | List saved conversations (returns `enabled: false` when disabled) |
| `GET /api/chat/conversations/{id}` | `console` | Fetch saved transcript (never auto-replays tools) |
| `DELETE /api/chat/conversations/{id}` | `console` | Delete saved conversation |
| `GET /api/devices` | `console` | Read online/offline state, capabilities, lease, fault, display & voice status |
| `POST /api/devices/{id}/motion/stop` | `console` | Independent emergency STOP (omits `X-CoCo-Control-*` preconditions) |
| `POST /api/devices/{id}/motion/{action}` | `console` | Bounded motion (`forward`, `backward`, `left`, `right`) with `X-CoCo-Control-Session` + `X-CoCo-Control-Generation` |
| `POST /api/devices/{id}/face/{expression}` | `console` | Set display expression (`normal`, `happy`, `sleep`, `error`) with control context |
| `POST /api/devices/{id}/beep` | `console` | Trigger bounded device beep with control context |
| `GET /api/device-pairing/tickets` | `console` | List active pairing tickets (non-secret metadata) |
| `POST /api/device-pairing/tickets/{device_id}` | `console` | Create one-time pairing ticket (returns one-time `pairing_code`) |
| `DELETE /api/device-pairing/tickets/{ticket_id}` | `console` | Cancel an active pairing ticket |
| `GET /api/devices/credentials` | `console` | List per-device credential metadata (`status`, `version`, `fingerprint`) |
| `POST /api/devices/{id}/credential/rotate` | `console` | Rotate device credential (returns one-time `token`, disconnects old session) |
| `DELETE /api/devices/{id}/credential` | `console` | Revoke device credential |
| `GET /api/approvals/mine` | `console` | Read requester-owned approval summaries |
| `POST /api/approvals/{id}/withdraw` | `console` | Withdraw requester's own pending approval |
| `GET /api/approvals` | `approver` | List approval queue |
| `POST /api/approvals/{id}/approve` | `approver` | Approve pending tool call |
| `POST /api/approvals/{id}/reject` | `approver` | Reject pending tool call |
| `GET /api/settings/language` | Public | Read global language settings |
| `PUT /api/settings/language` | `console` | Update global language (`zh-CN` / `en-US`) |
| `GET /api/voice/runtime` | Public | Read-only backend voice runtime metadata |

## App WebSocket (`/ws/app`)

1. Connect over `wss://<configured-host>/ws/app` (cleartext `ws://` permitted only for explicit loopback dev).
2. Send first application frame immediately after open:
   ```json
   { "type": "app.auth", "token": "<in-memory-console-token>" }
   ```
   Invalid or missing auth closes the socket with WebSocket policy violation (`1008`).
3. Send keepalive `{"type": "ping"}` every 30 seconds (well within backend `app_ws_idle_timeout_s`, default 300s). Server responds with `{"type": "pong"}`.
4. Server pushes live updates such as `app.device_update`, `settings.language.changed`, and `app.approval_update`. See [`schemas/app_message.schema.json`](./schemas/app_message.schema.json).

## Native workflow progress and recovery

The Workflows tab reads `GET /api/workflows/{task_id}` after owner-only socket
hints, with a foreground-only 2.5-second fallback for admitted/running tasks.
Reads coalesce and do not overlap; identity/backend changes discard the previous
view and late results. Backgrounding cancels local reads, not server-owned work.

The detail view shows the saved response, step progress, declared/requested model,
optional `tool_activity` and `model_usage`. LIVE and CHECKPOINT observations stay
distinct. Reported Token counts exclude unknown billing; a returned tool never
asserts a physical effect. Older servers without these optional fields remain
readable. An optional `review_each_step: true` request requires a backend that
supports per-step review; it is omitted when off. Rejection never triggers a
fallback launch with weaker settings. Continuations preserve enabled review and
require explicit review of a `doing` step at the displayed revision.

Launch/continuation results distinguish RUNNING, RETAINED and STOP_BYPASSED.
STOP has no fabricated task. On an ambiguous receipt, the tab blocks new work
and offers `GET /api/workflows/requests/{request_id}` without resubmission. This
lookup requires backend request-identity support; unavailable/evicted history
cannot prove no effect. The pending correlation remains in page memory only;
no bearer, draft or request intent is persisted on the phone.

## Foreground device alerts

The global, opt-in alert strip uses the existing Console-authenticated
`GET /api/sentinel/v1/notifications` feed. One read at a time, a 10-second local
deadline and a 15-second refresh delay bound foreground work. Backgrounding,
pausing monitoring, changing backend/account and unmounting abort the read and
discard late data. It introduces no new server store or device command.

The displayed count is active facts in the bounded retained feed, independent
of read/acknowledgment receipts. Critical facts sort before warnings; resolved
facts are excluded. Expand to inspect up to 20 facts and open a currently known
device. NO_STORAGE and failed reads never become a healthy zero count. This is
an in-app foreground view; APNs/FCM delivery remains a separate capability.

## Per-turn Chat usage

Live Chat renders optional `ai_usage` (`provider_reported`, `turn_responses`)
using the existing `AiTurnUsage` contract. It validates bounded profile IDs,
safe nonnegative counters, profile/aggregate sums and coverage. Missing or
inconsistent accounting is unavailable, without failing an otherwise valid
answer. A reported zero remains zero; unreported Token totals remain null.
Saturated counts are shown as partial lower bounds. These are provider reports,
not an invoice or a guarantee that failed/internal retries were accounted for.
Saved transcript text does not acquire invented historical Token counts.
Credential changes/local cancellation invalidate late replies and accounting;
an earlier request cannot clear a newer Chat request's local ownership.

## Retained workflow tool records

The workflow detail's tool-record drawer reuses Audit-authorized
`GET /api/tools/task-trace/{task_id}`. Console ownership grants no implicit Audit
access. The App adapts the existing CoCo OS `taskTrace` decoder instead of adding
a trace store or executable workflow representation. Up to 64 steps and a
128 KiB response are admitted; role changes and a ten-second local deadline
invalidate late reads. The drawer reads only while open and foregrounded, with
explicit refresh for later approval observations.

Request state, tool outcome, retained approval decisions and physical device
effects remain distinct. Retention gaps, unavailable storage and missing final
outcomes are explicit. The drawer has no approve/retry/execute operation;
authorized decisions remain in the existing Approvals tab.

## Native mobile voice drafts

`GET /api/voice/transcribe/mobile` reads current configuration and fixed v1
codec/size/recording limits. `state=CONFIGURED` has `reason=null`; `UNAVAILABLE`
has `ASR_DECODER_UNAVAILABLE`, `ASR_UNAVAILABLE` or `ASR_BUSY`. `basis` is
`CONFIGURATION` and `microphone_verified` is always false. The observation
does not reserve capacity; POST rechecks all availability and ownership.

`POST /api/voice/transcribe/mobile`: Console-authenticated raw `audio/mp4`
(AAC/M4A), at most 131,072 bytes. Uses the existing
`VoiceDraftTranscription` response; byte count/duration describe decoded mono
16-kHz PCM16 (at most 262,144 bytes, 8.192 seconds). No automatic AI/tool action.
`ASR_DECODER_UNAVAILABLE` identifies an unprovisioned decoder; ASR availability,
stale language/identity, upload, decode and recognition errors remain explicit.
Native capture limit is seven seconds to leave codec padding headroom. The
client validates facts, rejects stale credentials, and stages text for review.

## Foreground notification source coverage

The existing `/api/notifications/push/digest` response can include
`source_status: {approvals, sentinel, workflows}` with `AVAILABLE`, `UNAVAILABLE`
or `UNCONFIGURED` values. Each status describes its source read independently;
an error does not become an available zero count. The inbox treats absence as
`UNCONFIRMED` for older servers. Counts and bounded record IDs retain their v1
shape. Navigation re-reads current owner-scoped data; it grants no authority.
