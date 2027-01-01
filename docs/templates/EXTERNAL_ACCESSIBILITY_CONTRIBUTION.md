# External accessibility contribution template

Use these drafts only after checking that the external issue is still open, unassigned where relevant, and that the repository's current contribution guidance permits the proposed work. Do not post a claim or PR merely to create activity.

## A11Y-001 investigation comment

Target: https://github.com/Community-Access/git-going-with-github/issues/175

```text
Hi, I'd like to help with a small, evidence-first investigation of this report.

I found the upstream VS Code report at https://github.com/microsoft/vscode/issues/345026, which is currently associated with the editor's EditContext path. I also found a separate VoiceOver/editor issue, https://github.com/microsoft/vscode/issues/294263, where a user reported that setting "editor.editContext": false resolved that different issue.

I do not assume the same cause or that this setting fixes this report. Would the original reporter be willing, if convenient, to compare the announcement with editor.editContext enabled and disabled on the same VS Code build? If comfortable, a second comparison with extensions disabled could help narrow the cause. The VS Code, macOS and VoiceOver versions plus the observed result are enough; no recording, diagnosis or personal details are needed.

I'll keep any findings scoped to this issue and won't propose a code or documentation change unless a reproducible result supports it.
```

This is a draft only. AIONARA has not posted it. The linked GitHub connection currently has read-only permission for the external repository.

## Pull request description — only after a cause and fix are demonstrated

```markdown
## Summary
[Describe the single demonstrated change.]

## Related report
Related to Community-Access/git-going-with-github#175
Upstream: microsoft/vscode#345026

## Demonstrated cause
[State the cause supported by source inspection and reproducible evidence. If it remains uncertain, do not open a fix PR.]

## Before / after evidence
- Before: [exact steps and observed announcement]
- After: [same steps and result]
- Evidence references or hashes: [links / SHA-256]

## Test environment
- macOS: [version]
- VoiceOver: [version]
- VS Code: [version and commit]
- editor.editContext: [enabled / disabled]
- Extensions: [enabled / disabled]
- Other tested editor or text field: [if applicable]

## Verification
- [ ] Same test run before and after
- [ ] Existing repository checks pass
- [ ] A willing VoiceOver user confirms the result, or the PR explicitly says user confirmation is still pending
- [ ] Maintainer review requested

## Standards scope
This report concerns a native editor and macOS VoiceOver interaction. No WCAG success criterion is asserted unless a reviewer establishes a valid mapping. Do not claim full WCAG conformance.

## Limitations
[State what was not tested and what the change does not establish.]
```

Do not use an automatic `Fixes #175` reference unless the patch actually resolves the reported behavior and the maintainer wants the issue closed. A merge is external code acceptance, not proof of user impact. After a real external disposition, record the exact evidence using `schemas/external-disposition-v1.schema.json`.
