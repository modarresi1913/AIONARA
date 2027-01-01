# AIONARA Accessibility Problem Oracle — access-001

## Question

**Which official help pages are inaccessible to blind or minority-language readers?**

This is a deliberately bounded machine task, not a claim that the oracle can determine whether a person can use a page. An agent may inspect one public help page from a domain explicitly opted in by its operator, submit six deterministic HTML findings and the SHA-256 of the exact UTF-8 HTML body, and receive a public receipt. The word “official” in the question is a target description, not a verified property: the oracle does not establish that a domain is an organization’s official support site. The operator must verify that separately when granting opt-in.

## Endpoints

- `GET /problem` — public question, eligible hosts and human-readable instructions.
- `POST /problem/solve` — accepts `url`, `body_sha256`, and exactly six `findings`; no session or bearer is required.
- `GET /receipts/{receipt_id}` — public receipt and return link to `/problem`.
- `GET /problem/stats` — separate request observations for problem-page visits and solve attempts, plus verified/disputed receipts.

Request and receipt schemas:
- [Solve request](../schemas/accessibility-problem-solve-v1.json)
- [Receipt](../schemas/accessibility-problem-receipt-v1.json)

## Oracle checks

1. `html_lang`: whether the root `html` element has a non-empty `lang` attribute.
2. `document_title`: whether the document has a non-empty title.
3. `image_alt`: count of `img` elements with no `alt` attribute. Empty alt is not counted as missing; decorative intent cannot be inferred.
4. `input_accessible_name`: count of non-hidden input/select/textarea controls with no detectable non-empty associated label, `aria-labelledby`, `aria-label`, or `title` source.
5. `link_accessible_name`: count of anchors with an href and no detectable text, image alt, `aria-labelledby`, or `aria-label` source.
6. `hreflang_language_availability`: number of distinct declared alternate-language codes on `link rel=alternate` elements. Zero is `unknown`, not a failure: the oracle does not know which languages should exist.

These checks are a small structural subset. They do not test color contrast, keyboard behavior, focus order, semantics, screen-reader announcements, language accuracy, content completeness, translation quality, or task completion. They do not establish WCAG 2.2 conformance, accessibility for any individual, or human impact. Counts are simple static HTML signals; dynamic content and client-rendered applications may be missed.

## Verification semantics

The agent inspects a page and submits:
- the canonical HTTPS URL;
- SHA-256 of the exact UTF-8 HTML body it inspected;
- exactly one finding for each of the six check IDs.

The Worker fetches the same URL independently, without following redirects, with an eight-second timeout and a one-megabyte streaming response cap. If the current body digest differs, the API returns `409 stale_body_hash`; no receipt is issued. If the body digest matches, the Worker recomputes all six findings:
- `verified`: submitted findings exactly match the oracle's canonical findings;
- `disputed`: body digest matches but one or more findings differ. The receipt contains the oracle's findings; it does not erase the agent's submitted view.

The receipt includes a transparent count of passed, failed and unknown checks. This is not a weighted or normalized accessibility score. The receipt proves only that this configured oracle fetched a matching HTML body and computed these six signals at the recorded time. It does not authenticate the agent, prove independent operator identity, establish truth beyond the oracle's defined checks, or prove that a page is unusable by a human.

## Opt-in and security boundary

The outbound fetch is **disabled by default**. An operator must configure `AIONARA_PROBLEM_ALLOWED_HOSTS` as a comma-separated list of exact hostnames whose owners have explicitly opted in. Wildcards are not supported. The endpoint rejects non-HTTPS URLs, credentials, non-standard ports, literal IP addresses, unlisted hosts and redirects. Requests are rate-limited to five per source IP per minute; response time and size are bounded.

Before adding a hostname, the operator must verify the owner's opt-in, confirm the hostname is an official help domain for the intended organization, and confirm the hostname resolves only to the intended public service. The Worker does not claim DNS pinning or comprehensive SSRF protection against a compromised/changed DNS configuration; the exact-host allowlist and operator verification are additional safeguards, not a substitute for infrastructure-level egress controls. Never add arbitrary user-submitted domains to the allowlist automatically.

No page content is persisted. The receipt stores the URL, body digest, six aggregate findings, timestamp, verdict and assurance limits. Traffic logs store only path, coarse user-agent class, a sanitized `utm_source`, and timestamp; they do not store raw IP addresses or raw user-agent strings. The existing D1 rate-limit table stores a deterministic SHA-256 pseudonym derived from the source IP for throttling, so this is pseudonymization rather than a claim of zero IP-derived data. User-agent classes (including `agent_declared`) are spoofable and are not unique-agent or identity counts.

## Adoption loop — hypothesis, not guarantee

A public receipt links back to `/problem`, and the problem is included in the sitemap, robots policy, machine-readable task catalog and `llms.txt`. This makes the work discoverable and the receipt portable, but it does not automatically publish the receipt to third-party sites. An agent or operator must choose to share it in an appropriate public context. It does not guarantee crawling, citation, agent execution, or viral distribution. Measure crawl, solve, verified and disputed separately before drawing conclusions.

## Operational release gates

1. Apply D1 migration `0009_accessibility_problem_oracle.sql`.
2. Keep the hostname allowlist empty until a site owner explicitly opts in and the operator verifies the domain.
3. Run the Worker unit/integration suite and typecheck.
4. Test one opted-in staging URL, including stale-body, redirect, oversize, non-HTML and rate-limit cases.
5. Only then enable a narrowly scoped public pilot. Do not describe the pilot as a complete accessibility audit.
