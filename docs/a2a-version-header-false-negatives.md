# Why Your A2A Probe Fails While the Server Is Healthy

*Version negotiation, false negatives, and protocol-aware endpoint checks*

A protocol probe can fail for at least three different reasons: the server is broken, the client sent an invalid request, or the probe asked the server to do something it does not claim to support. Treating all three as “A2A unavailable” creates false negatives and sends maintainers misleading reports.

One small detail in A2A 1.0 makes this distinction especially important: clients must send the protocol-version header on requests. A client that omits it can receive a version error from a healthy server. The resulting failure is evidence about the request, not necessarily about the endpoint.

## 1. The false-negative problem

A2A implementations expose a protocol surface, not a generic HTTP service. A successful TCP connection or HTTP 200 response does not establish protocol conformance. Conversely, an error response does not automatically establish non-conformance.

A useful probe must preserve at least four distinct outcomes:

- **TaskNotFound:** the server recognized the task-lookup method and reported that the deliberately nonexistent task does not exist.
- **Authentication required:** the method may be present, but the unauthenticated probe cannot establish its behavior.
- **Method not found:** the endpoint did not recognize the particular method sent.
- **Ambiguous:** the response does not support a reliable conclusion.

These outcomes are not interchangeable. In particular, method-not-found for GetTask does not prove that SendMessage is absent. Some agents may be message-oriented and may not expose persistent task lookup in the same way.

## 2. Version negotiation is part of the request

For A2A 1.0, clients must include the `A2A-Version` HTTP header. The value is a major.minor version, such as `1.0`. A probe that sends a JSON-RPC request but omits this header is not a valid test of a correctly version-negotiated 1.0 exchange.

A minimal request shape is:

\`\`\`http
POST /a2a HTTP/1.1
Host: agent.example
Content-Type: application/json
A2A-Version: 1.0

{
  "jsonrpc": "2.0",
  "id": "probe-unique-001",
  "method": "GetTask",
  "params": {
    "id": "deliberately-nonexistent-task"
  }
}
\`\`\`

The example is intentionally a task lookup, not a task-creation or message-send operation. The identifier must be freshly generated and known not to exist. The probe should not use credentials or attempt to infer private task identifiers.

A version error such as JSON-RPC `-32009` after a missing or incorrect version header should be classified as a client negotiation failure until the request is corrected and retried. It should not be reported as proof that the server lacks A2A support.

## 3. Two common failure modes

### Failure mode A: the client omits A2A-Version

The server rejects the request because the version is absent or unsupported. The client records “endpoint failed.” But the server may be functioning exactly as specified.

Correction: send the required version header, using the major.minor value matching the interface being tested, and repeat the bounded request.

### Failure mode B: the client probes the wrong method

A client sends GetTask to a server that implements only message/send, or sends a v1 method name to a legacy 0.3 endpoint. The server returns method-not-found.

Correction: select the method from the advertised protocol version and interface. For a legacy 0.3 JSON-RPC interface, the task lookup method is `tasks/get`; for A2A 1.0 it is `GetTask`. Even after selecting the right method, a method-not-found response only describes that method at that endpoint. It does not establish the absence of all A2A functionality.

## 4. Why TaskNotFound can be a positive signal

A read-only lookup using a deliberately nonexistent task ID can provide a useful oracle. If the response:

1. is a valid JSON-RPC response,
2. echoes the exact request ID,
3. returns the protocol's TaskNotFound error,

then the endpoint has demonstrated recognition of the task-lookup method.

This is stronger than a successful HTTP status alone. It is still a narrow observation. It does not prove that SendMessage works, that the agent can execute tasks, that advertised skills are real, or that a distinct operator controls the service.

A response with a mismatched JSON-RPC ID should not be treated as confirmation. The ID check helps reject stale, canned, or unrelated responses.

## 5. A safer probing pattern

A defensible endpoint probe should:

- re-fetch the Agent Card and verify its payload hash has not changed since inventory;
- use only an advertised HTTPS JSON-RPC endpoint;
- choose the method according to the advertised protocol version;
- send A2A-Version for 1.0;
- use a random, deliberately nonexistent task ID;
- send no credentials and no SendMessage;
- identify the client with a transparent User-Agent that includes the project URL and a maintainer contact URL;
- enforce response-size and timeout limits;
- avoid following redirects for POST requests;
- probe sequentially with a pause and a hard cap;
- preserve distinct classifications rather than collapsing all errors into “fail.”

This is a conformance observation, not a vulnerability scan. The request should be low-impact and the report should state exactly what it did and did not test.

## 6. Reporting without overstating

A useful report says:

> The endpoint returned a JSON-RPC TaskNotFound response for a deliberately nonexistent task ID, with a matching request ID. This confirms recognition of the tested task-lookup method in this observation.

A misleading report says:

> The agent is fully A2A-compatible.

Likewise, a method-not-found report should say that the tested method was not recognized. It should not claim the entire server is non-conformant unless the applicable specification and advertised interface make that conclusion justified.

For public research, publish methodology, tool versions, aggregate counts, sampling rules, and assurance limits. Keep named findings private while maintainers have an opportunity to correct or explain them. Do not publish a named “shame list.”

## 7. Recommendations for implementers

**Client authors:** send the version header required by the interface; select method names from the advertised protocol version; validate JSON-RPC IDs; and expose negotiation errors separately from server capability failures.

**Server authors:** document supported methods and protocol versions accurately. If a method is intentionally unsupported, make the supported surface discoverable rather than leaving clients to infer it from trial and error.

**Probe authors:** report the tested method, version, endpoint, request ID match, response code, and limits. Do not turn one method's absence into a blanket A2A verdict.

## Conclusion

A protocol probe is only as trustworthy as its interpretation. A missing version header can make a healthy A2A 1.0 server look broken. A method-not-found response can reveal a narrow capability boundary without disproving A2A messaging. And TaskNotFound, when returned with a matching JSON-RPC ID for a deliberately nonexistent task, can be a positive and low-impact conformance signal.

The practical rule is simple: test the protocol the server advertises, classify what the response actually proves, and leave everything else explicitly unverified.

## References

- A2A Protocol Specification: https://a2aproject.github.io/A2A/latest/specification/
- A2A project: https://github.com/a2aproject/A2A
- AIONARA Agent Card checker and bounded probe: https://github.com/modarresi1913/AIONARA
