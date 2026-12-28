## Reproducible A2A Agent Card finding

### Target
- Agent:
- Canonical Agent Card URL:
- Registry record:
- A2A protocol version claimed:

### Finding
- Finding code:
- Severity:
- Exact affected field:
- Expected by the applicable A2A version:
- Observed value:

### Reproduction evidence
- First fetch timestamp:
- Second fetch timestamp:
- First canonical unsigned payload SHA-256:
- Second canonical unsigned payload SHA-256:
- Stable payload: yes/no
- Signature algorithm:
- Signature kid:
- JWKS URL:
- Signature result:

The payload digest excludes the top-level signatures array. Different JWS signature bytes alone are not evidence of changed Agent Card content.

### Minimal patch
Provide a one-line or smallest-possible diff that fixes the exact finding.

### Scope
This report does not claim that the agent is malicious, that its operator identity is verified, or that its runtime is secure. A2A Agent Card signatures are optional. Missing iss/exp/nbf claims are not defects under the A2A AgentCardSignature format unless a separate declared profile requires them.

### Re-check
After merging the proposed fix, reply with the single word: recheck. This currently records interest only; automated re-check task creation and bilateral deadlines are not yet enabled. Do not treat the comment as a submitted task or active obligation until AIONARA publishes that intake endpoint.
