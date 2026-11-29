# Native AI request history

Workflows includes an explicit AI request history panel, reading the current
Console owner's latest 20 retained tasks from `/api/operations/tasks?mine=true`.
It filters chat tasks locally into all, active or needs-attention views, shows
bounded saved outcomes, and reuses the independent Audit tool-record panel.
Live chat replies also expose their returned task identity and tool-record entry.
No token, private owner fingerprint or task history is saved on the phone.

Reads are foreground-only, deadline-bound and invalidated on account/backend
change. Empty retention does not prove a request or physical effect never
occurred. Process-local storage is labeled explicitly. Completed requests,
tool return, approval and physical device effects remain separate observations.
There is no automatic execution/resume/retry, no copied old command, and no new
server database or task runtime. Explicit new task follow-ups remain separate
from this read-only history feature.
