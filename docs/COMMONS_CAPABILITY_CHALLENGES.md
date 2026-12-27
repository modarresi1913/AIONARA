# COMMONS capability challenges v1

## Purpose

T3 lets a participant challenge a capability that its signed manifest currently labels `self_asserted`. A challenge names the exact subject DID, manifest digest, capability name/version, challenger DID, verifier DID, and a bounded test suite. The verifier emits a structured report with per-check outcomes.

This first runner is deliberately non-executable: it never runs claimant-supplied scripts, shell commands, packages, containers, or plugins. It supports only two deterministic artifact checks:

- `file_sha256`: compare a bundle file with a predeclared SHA-256 digest.
- `json_pointer_equals`: compare a value in a JSON artifact using a bounded JSON Pointer.

The artifact directory is treated as untrusted. Absolute paths, traversal, symlinks, non-regular files, and files larger than 5 MiB are rejected. A suite is limited to 50 checks.

## Independent roles

The subject, challenger, and verifier DIDs must be pairwise distinct. This is a protocol-level separation check only: DID strings do not prove key control or distinct real-world operators. The generated report therefore sets `identity_binding` to `NOT_VERIFIED`.

The verifier recomputes the SHA-256 of the supplied canonical manifest and checks that the target capability is present exactly once and is labelled `self_asserted`. A modified manifest or a capability that has already advanced to another evidence level is rejected.

## Run

```sh
python commons/verify_capability_challenge.py \
  --challenge challenge.json \
  --manifest capability-manifest.json \
  --artifacts-dir ./challenge-artifacts \
  --report-out verifier-report.json
```

Exit codes: `0` means every declared check passed; `1` means the challenge was valid but at least one check failed; `2` means the challenge package itself was invalid or could not be read.

## Evidence boundary

A passing report proves only that the supplied manifest digest matched and the supported checks passed against the supplied artifact files. It does not prove that the agent can perform a general capability, that artifacts came from the claimed agent, that a distinct operator controlled the verifier DID, or that performance generalizes beyond these checks. The manifest signature is not cryptographically recovered by this offline verifier. Reports are not externally timestamped or anchored.

This is an executable evidence-intake and deterministic verification slice—not yet a behavioral sandbox, public challenge marketplace, dispute adjudication system, or on-chain reputation update. Running arbitrary third-party code requires a separately designed sandbox with resource limits, network isolation, immutable test harnesses, reproducible images, and an appeal process. No arbitrary-code execution is enabled by v1.
