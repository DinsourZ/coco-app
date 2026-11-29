# Follow a workflow across App tabs

Choose **Follow across tabs** in the workflow detail. A compact strip above
navigation shows the selected task's running/final/review state and completed
step count while using Chat, Devices or Settings. Tap it to reopen that task;
**Unfollow** hides the strip without cancelling anything on the server.

This reuses the existing `GET /api/workflows/{id}` contract and Console-owned
WebSocket hints. The strip polls an active task every 2.5 seconds outside the
Workflows tab; the existing detail reader owns observation inside that tab.
Socket hints coalesce while a read is pending. Terminal observations stop
automatic polling. Read errors retain the last observation and expose Refresh;
they never become a success result. A succeeded workflow means its software
execution returned, not that a robot's physical effect was independently verified.

One task is followed in volatile UI memory. No task data, tokens or notification
receipts are stored on the phone. Background pauses reads; account/backend changes
clear following. Late callbacks cannot change the next identity's view. Returning
from background can fetch current state when volatile auth still exists; default
background auto-lock clears the identity and following instead.

Reads have a ten-second deadline. If a transport ignores abort, admission stays
occupied until that actual read settles, so repeated hints cannot pile up requests.
There is no launch/continue/replay operation in the observer. Independent STOP
remains above all task UI. A native push gateway and background notifications
remain separate unfinished capabilities.
