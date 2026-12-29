# Private A2A findings — operator procedure

## Public workflow output

The scheduled/public discovery workflow publishes only `a2a-interoperability-aggregate.md`. It does not upload the named discovery inventory or per-endpoint probe JSON. The aggregate report contains denominators, Wilson intervals, sampling limitations, and assurance boundaries, but no provider names, URLs, registry IDs, or named findings.

## Local named-finding workflow

Run these commands from a trusted local checkout. The discovery and probe scripts make the bounded requests documented in their source. Keep the generated JSON files and `private-notices/` directory on local storage.

```bash
node scripts/discover-external-a2a-agents.mjs --limit 50 --concurrency 4
node scripts/probe-a2a-endpoints.mjs --input a2a-agent-discovery.json --limit 10
node scripts/generate-private-a2a-notices.mjs \
  --discovery a2a-agent-discovery.json \
  --probe a2a-protocol-probe.json \
  --out private-notices
```

The notice generator is draft-only. It sends no email, HTTP request, A2A message, invitation, or task. Review every draft manually, re-fetch the current card/endpoint before contact, and respect the provider's published contact preferences and terms.

## Handling rules

- Do not commit `a2a-agent-discovery.json`, `a2a-protocol-probe.json`, or `private-notices/`.
- `private-notices/` is ignored by Git.
- Do not publish named findings or a provider ranking.
- Publish aggregate counts and methodology only.
- Do not label `method_not_found` as A2A failure; it is specific to the tested method.
- Do not report `A2A-Version` negotiation failures as server defects until the request is corrected and re-tested.
- Use one respectful private notice per finding, then allow a reasonable remediation window.
