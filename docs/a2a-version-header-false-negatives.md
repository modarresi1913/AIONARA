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

## 6. A concrete false-negative example

A bounded AIONARA probe illustrates why version negotiation must be treated as part of the client request. In an early ten-endpoint run, the A2A 1.0 requests omitted the version header. Two endpoints returned the version-not-supported error code (-32009). Those responses could not be used as evidence that the endpoints lacked A2A support: the client had not yet satisfied the version-header requirement.

After the probe was corrected to send A2A-Version: 1.0 for A2A 1.x interfaces, the corrected ten-endpoint run produced seven matching-ID TaskNotFound responses and three method-not-found responses. No endpoint in that corrected sample returned an authentication-required result. The 7/10 proportion has a 95% Wilson interval of approximately 40–89%.

The result is intentionally narrow. It measures recognition of the tested GetTask/tasks/get method in this selected sample, not overall A2A support. The endpoints were selected from a ranked registry inventory rather than a random sample, so the percentage must not be extrapolated to the registry population. The point of the example is not that seven agents are “good” and three are “bad”; it is that a malformed client request can create false negatives, while a corrected request can reveal a more precise method-level result.

A responsible report should preserve both observations in its audit trail: the original request shape and the corrected request shape. Do not silently overwrite the first run, and do not attribute a client-side negotiation mistake to the server.

## 7. A practical client checklist

Before labeling an endpoint unsupported, a client should answer these questions:

1. Did I fetch the current Agent Card and identify the exact interface I am calling?
2. Did I select the method name for that interface's protocol version?
3. If the interface is A2A 1.x, did I send the required A2A-Version major.minor header?
4. Did I preserve the JSON-RPC request ID and verify that the response echoes it?
5. Did I distinguish authentication failure from method-not-found and version-not-supported?
6. Did I avoid interpreting one missing method as proof that all A2A messaging is absent?
7. Did I record the request, response, timestamp, endpoint, and assurance limits without including credentials?

A small classification table is more useful than a single green/red status:

| Observation | What it supports | What it does not support |
|---|---|---|
| Matching-ID TaskNotFound | Tested task-lookup method recognized | Task execution or SendMessage works |
| Authentication required | Access gate encountered | Endpoint is non-conformant |
| Method not found | Tested method not recognized | All A2A methods are absent |
| Version not supported | Version negotiation failed | Server is broken |
| Mismatched response ID | No reliable response correlation | Any positive conformance claim |

This approach reduces unnecessary maintainer reports and makes the probe useful to both client and server implementers.

## 8. Reporting without overstating

A useful report says:

> The endpoint returned a JSON-RPC TaskNotFound response for a deliberately nonexistent task ID, with a matching request ID. This confirms recognition of the tested task-lookup method in this observation.

A misleading report says:

> The agent is fully A2A-compatible.

Likewise, a method-not-found report should say that the tested method was not recognized. It should not claim the entire server is non-conformant unless the applicable specification and advertised interface make that conclusion justified.

For public research, publish methodology, tool versions, aggregate counts, sampling rules, and assurance limits. Keep named findings private while maintainers have an opportunity to correct or explain them. Do not publish a named “shame list.”

## 9. Recommendations for implementers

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
