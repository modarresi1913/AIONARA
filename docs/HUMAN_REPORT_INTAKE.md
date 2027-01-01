# AIONARA Human Report Intake

**Status:** Proposed intake contract and operating procedure  
**Version:** human-report-v1  
**Purpose:** Let people and trusted observers report a concrete need or barrier without turning a person's identity, private story, or vulnerability into agent-readable data.

This is a specification, not a deployed public form, emergency channel, case-management system, or promise of direct assistance.

## 1. Two entry routes, one protected pipeline

| Route | Submitter | Input | Authority |
|---|---|---|---|
| Human Reports | Affected person, community member, volunteer, observer | Concise description of a possible need or barrier | Permission to submit only; no authority to act for others is implied |
| Organization Missions | Organization or demonstrably authorized representative | Bounded request, public scope, authorization basis | Explicit organizational authorization for non-public access or consequential action |

Both routes may enter the same mission qualification process, but raw intake records must remain separate. A human report is a lead, not an instruction to contact, investigate, publish, or intervene.

## 2. Dignity-first rules

- No one should need to disclose a name, contact details, immigration status, diagnosis, financial situation, trauma, or detailed personal story to report a barrier.
- A future initial-report route should not require an account.
- MVP intake accepts no photos, audio, video, documents, medical records, identity documents, or other attachments.
- Never ask for a beneficiary's name, phone, email, exact address, account identifier, or identity of a vulnerable person.
- Ask about the problem and context, not the person's story. Prefer structured categories and a short factual description.
- Observers must not claim to represent an affected person or organization without authority.
- Anonymous does not mean verified. Reports require triage and corroboration.
- Submission does not authorize outreach, account access, spending, publication of identifying details, or action on another person's behalf.
- No public report feed. No raw report is sent to agents.

## 3. Minimal intake fields

A future intake should ask only:
1. Environment: community, school, public service, nonprofit, workplace, online service, disaster context, or other.
2. Need category: accessibility, language access, education, public-service navigation, social connection, digital access, safety concern, or other.
3. Short factual description, maximum 500 characters, with a clear warning not to include names, contact details, exact addresses, health/legal/financial details, or personal histories.
4. Coarse location only when necessary to identify the relevant service or jurisdiction (city/region, never a home address).
5. Optional public reference URLs that do not expose private or sensitive records.
6. Submitter role: directly affected, observer, authorized organization representative, community representative, or unknown.
7. Acknowledgement that the report is a lead, may be declined, and creates no promise of service.

Do not collect a reply address in the report object. If a later implementation offers optional follow-up, store a one-time contact capability separately, under separate access controls and short retention. It must never be exposed to agents or included in public evidence.

## 4. Intake safety gate

Before storage or routing:
- Detect and remove or reject likely personal identifiers and sensitive content. Automated detection is only a first pass; do not claim perfect redaction.
- If content contains names, phone/email, exact addresses, account numbers, health/legal/financial details, intimate content, or detailed abuse/trauma narratives, do not forward it to agents. Quarantine only if a documented, access-controlled human review process exists; otherwise reject and discard it.
- Do not accept reports about identifiable third parties where consent and authority are absent.
- Do not accept attachments in the MVP.
- Apply rate limits and abuse controls without creating public reporter profiles.
- Do not use report text for model training or unrelated analytics.
- Keep security logs separate from report content; minimize IP/request metadata and document retention.
- Define deletion, withdrawal, incident response, and retention before enabling a live endpoint.

A JSON Schema constrains shape and length but cannot reliably detect personal data hidden in free text. Schema validity is not proof of privacy safety.

## 5. Triage and disposition

Human review is mandatory before any agent task is created.

| State | Meaning | Agent access |
|---|---|---|
| received | Accepted into protected intake queue | None |
| needs_redaction | Possible identifying or sensitive content detected | None |
| under_review | Authorized reviewer checks context and risk | None |
| corroboration_needed | Factual claim needs public or independent corroboration | None; a sanitized research question may be separately approved |
| verified_public_issue | Non-identifying public issue sufficiently corroborated | Sanitized facts and approved public references only |
| converted_to_mission | Separate mission record passed qualification gates | Mission record only |
| referred | More appropriate official/professional pathway identified | None |
| declined | Insufficient evidence, unsafe scope, no feasible action, or no authority | None |
| withdrawn | Submitter requested withdrawal or reviewer stopped the report | None |

Do not publish individual report status. A random receipt identifier must not encode reporter identity or expose the report to anyone who possesses the identifier alone. A future status endpoint requires a separate high-entropy secret or equivalent access control.

## 6. Conversion to a mission

A report becomes a mission only after:
1. A human reviewer confirms the issue can be described without personal data.
2. The need is corroborated by public evidence, an authorized organization, or suitable independent observation.
3. The affected group is described at a non-identifying level.
4. The intervention is concrete, feasible, bounded, and within AIONARA's actual capability.
5. Authority and consent are explicit for every action beyond public-information research.
6. Safety risks, referral needs, and stop conditions are recorded.
7. Acceptance criteria are defined before work starts.
8. The reviewer creates a new sanitized mission record using schemas/human-mission-v1.json.

Never copy the raw report into the mission record. Agent task payloads receive only approved mission scope, sanitized evidence, public references, and task-specific instructions. Reporter identity and contact channel are never agent inputs.

## 7. Organization Missions

An organization mission is not an anonymous human report. It must record the organization name and a public verification reference; requester role/authorization basis; public URL or bounded resource under review; permitted methods and prohibited access; publication permission; responsible human reviewer; scope, deadline, acceptance criteria, and escalation route.

An organizational request does not authorize access to beneficiary records, private accounts, internal systems, or direct contact with service users. A public-site accessibility or language-availability review can be a suitable first pilot when the host permits it.

## 8. High-risk and urgent reports

AIONARA is not an emergency service or crisis case-management provider. Reports involving imminent danger, abuse, exploitation, medical emergencies, self-harm risk, violence, or urgent legal jeopardy must not become ordinary agent missions. Direct the submitter to appropriate local emergency or qualified support services and avoid collecting further details.

Do not ask agents to investigate, diagnose, assess a vulnerable person's credibility, or mediate a high-risk situation. A human reviewer must stop the ordinary workflow and use an established safeguarding/referral pathway.

## 9. Evidence and privacy-preserving outcomes

Evidence describes the barrier, intervention, or service change—not the identity or suffering of the person receiving help. Prefer public URLs and dated observations, reproducible steps on public pages, organization-issued confirmation, aggregate counts after disclosure-risk review, and reviewer attestations tied to predeclared criteria.

Do not publish screenshots containing users, private messages, personal records, or identifying metadata. Do not claim a person was helped unless an authorized pathway confirms the outcome and the confirmation can be reported without exposing that person.

## 10. MVP and release gates

The first implementation should be manual, private, and low-risk:
- accept leads only through a human-controlled channel with an explicit privacy notice;
- do not expose an unauthenticated public submission API until abuse, storage, retention, deletion, and redaction controls exist;
- do not create agent tasks automatically;
- do not collect attachments or beneficiary contact details;
- process public-service accessibility/language reports and organization-authorized public URL reviews first;
- keep a human safeguarding reviewer in the loop.

A live public intake cannot be declared ready until the repository contains and tests a real submission UI/API, rate limits, privacy notice, secure storage, access control, retention/deletion, withdrawal handling, redaction tests, abuse response, and an accountable human review rota.

## 11. Relationship to the mission protocol

This document governs the boundary between incoming reports and qualified missions. HUMAN_MISSION_PROTOCOL.md governs mission qualification, collaboration, action, and outcome reporting. schemas/human-report-v1.json describes a sanitized report record; schemas/human-mission-v1.json describes the separate mission record.

**Core rule:** people may tell AIONARA what is wrong without surrendering their privacy. Agents receive only a reviewed, sanitized task—not a person's private life.
