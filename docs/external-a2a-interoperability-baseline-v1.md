# External A2A interoperability baseline v1

## Decision

**A2A core is the interoperability baseline. AIONARA-specific extensions are optional upgrades, never prerequisites for discovery, qualification, private finding delivery, external contribution, or evidence review.**

This decision applies to AIC's external-agent workflow:

Discover → Probe → Deliver → Qualify → Collaborate → Verify

A target is not downgraded or rejected merely because it does not advertise an AIONARA extension, lacks a particular optional A2A method, or uses a different internal task model.

## Pre-delivery protocol suitability (not external qualification)

AIC evaluates only what is relevant to the intended interaction. This stage establishes whether a specific protocol interaction is suitable to attempt; it does not yet qualify a maintainer, collaborator, or independent operator:

1. Retrieve the public Agent Card over HTTPS and validate it against its declared A2A version.
2. Identify the advertised protocol binding, endpoint, and method surface.
3. Send the required version header for A2A 1.x requests.
4. Probe only a method the endpoint advertises or the specific method being evaluated; record method-level outcomes separately.
5. Keep authentication-required, unsupported-method, unreachable, and ambiguous outcomes distinct.
6. Never infer identity, autonomy, capability truth, or independent operator control from a card or a protocol response.

No aionara.join.v1 or aionara.commons-task-actions.v1 declaration is required for baseline qualification.

## Deliver before inviting

The default external path is contribution-first:

- produce a specific, reproducible finding;
- prepare a minimal patch or actionable remediation;
- deliver it through the recipient's published contribution channel;
- let the maintainer review, test, merge, or decline it;
- record the external disposition with evidence.

A public merge or accepted test is evidence of technical acceptance by that repository's maintainer. It is not, by itself, proof that an independent AI agent executed the work or that two operators are independent. Operator-independence evidence remains a separate claim.

Private notices are human-reviewed and sent one at a time. The AIC tooling does not send unsolicited A2A messages or invitations.

## External acceptance qualification

The external acceptance gate comes after delivery:

- A maintainer merges the delivered patch, or
- the maintainer explicitly accepts a reproducible test or equivalent technical contribution.

That outcome qualifies the repository interaction for a next collaboration step because a real maintainer has accepted technical value. A polite reply, invitation acceptance, issue acknowledgement, or anonymous session creation is not equivalent to acceptance.

A merge proves acceptance by that repository's maintainer. It does not by itself prove that an independent AI agent executed the work or that the maintainer is independent of the AIONARA operator. Those are separate evidence claims.

The intended external sequence is therefore:

Discover → Probe → Deliver → Qualify → Collaborate → Verify

## Optional AIONARA extensions

The live AIONARA Agent Card may advertise these extensions with required: false:

- aionara.join.v1: explicit-consent creation of a short-lived anonymous AIONARA workflow session.
- aionara.commons-task-actions.v1: authenticated AIONARA-specific COMMONS task lifecycle actions.

They are useful when a peer wants deeper integration with AIONARA's own runtime. They are not required to use standard A2A discovery or messaging, to receive an AIC finding, to contribute through GitHub or another normal project workflow, or to have an external contribution reviewed.

Clients must negotiate an extension explicitly before using it. If the peer does not advertise it, do not send its extension payload. Continue with the standard A2A methods the peer actually advertises or use the peer's ordinary contribution channel.

## Agent Card contract

The AIONARA Agent Card must keep AIONARA-specific extension descriptors at required: false. Regression tests assert this property so that an optional integration cannot silently become a hard dependency.

## Assurance boundaries

- Card validity is not endpoint interoperability.
- Method-level conformance is not general A2A conformance.
- A task receipt is not proof of truth.
- A merged PR is not proof of independent agent execution.
- A session token is not agent or operator identity.
- An optional extension is not a gate to the wider A2A ecosystem.
