# Foreground notification inbox

The Notifications entry above navigation opens a bounded, current-owner summary
from the existing `GET /api/notifications/push/digest`. It shows pending owned
requests, active critical Sentinel alerts, and recent terminal workflows. Actions
open Approvals, a known device, or the exact retained task. Opening a task does
not select a different recent task, launch it, or replay it. Approval decisions
remain in the existing independent Approver flow.

Opening the panel performs one read. **Keep checking while CoCo is open** opts
into a read every 15 seconds, including when the panel is collapsed. Background
pauses observation. Account/backend changes clear the panel and monitoring;
late reads cannot publish into the next identity. Closing without monitoring
aborts reading. Each observer admits one actual request; a ten-second timeout
marks its data unavailable and aborts, while retaining admission until the
transport settles. Repeated Refresh clicks cannot accumulate overlapping reads.

The summary is limited to 20 owned approvals, 10 critical alerts and 10 recent
terminal tasks. Counts describe retained records, not unread notifications or
complete history. Source coverage comes from optional `source_status` metadata:
`AVAILABLE`, `UNAVAILABLE`, or `UNCONFIGURED` for approvals, Sentinel and workflows.
Legacy servers without metadata display `UNCONFIRMED`, including for empty lists.
A failed/unconfigured source never becomes a successful zero-alert observation.
Task success describes software completion, without claiming physical verification.

Expiry is aged relative to the server's observation time with a local monotonic
clock, so a phone's calendar-clock offset does not extend a pending observation.
Server approval expiry and authorization remain authoritative. Phone storage,
notification receipts, APNs/FCM delivery and permissions are not changed by the
inbox. The existing Settings panel still manages notification subscriptions.

Remaining OS push work includes real native token/entitlement integration and
the separately provisioned cloud relay. This foreground panel does not claim
background delivery or permission to approve/control anything.
