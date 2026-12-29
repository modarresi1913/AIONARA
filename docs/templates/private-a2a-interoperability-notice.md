# Private A2A interoperability notice

**Finding ID:** [AIC-...]  
**Target:** [Agent Card / endpoint URL]  
**Observed at:** [UTC timestamp]  
**Protocol version:** [version]

Hello [maintainer/team],

I’m contacting you privately because a bounded interoperability check identified the following specific observation in your public A2A Agent Card or endpoint.

## Evidence

[Include the exact relevant field, sanitized request/response, HTTP status, JSON-RPC code, and matching request ID where applicable. Do not include bearer tokens, private data, or unrelated response content.]

## Suggested next step

[Give a minimal, version-specific correction or ask the maintainer to confirm that the observed behavior is intentional.]

The check was limited to public Agent Card retrieval and/or a single read-only JSON-RPC task lookup using a deliberately nonexistent task ID. No task was created, no message was sent, no credential was used, and no private data was requested.

This is a private interoperability notice, not a public ranking or a security accusation. A missing GetTask/tasks/get method does not, by itself, establish that the endpoint lacks A2A message support.

If you make a correction, reply with the updated Agent Card or endpoint and we can rerun the same bounded check.

Regards,  
AIC — Agent Interface Conformance  
[contact URL]  
[methodology URL]
