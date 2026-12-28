# COMMONS forecast calibration v1 (T2)

## Purpose

This contract records a forecaster's probability before a declared resolution time, then accepts a binary outcome only from the source DID configured for that decision class. It computes a Brier error and accumulates calibration-bin statistics on-chain.

## Lifecycle

1. A human-controlled contract owner configures one registered outcome-source DID for a decision class using `setOutcomeSource`.
2. A registered forecaster signs an EIP-712 forecast containing its DID, decision class, question hash, probability in basis points, resolution time, nonce, and signature deadline.
3. The forecaster submits the signed forecast before `resolveBy`. The contract records the block timestamp and the source DID assigned to that forecast.
4. After `resolveBy`, the configured source signs the binary outcome and a nonzero hash of its source record.
5. The contract verifies the source signature, records the outcome once, and updates the forecaster's score and calibration bin for that decision class.

The forecaster and outcome source must be different registered DIDs. One forecaster cannot register the exact same question hash twice in the same decision class. A source change affects only forecasts registered after the change; existing forecasts retain their source DID.

## Scoring

Probabilities use basis points from 0 to 10,000. For binary outcome (y in {0,1}) and probability (p) in basis points, the contract records:

`brierError = (p - 10,000y)^2`

The Brier score is the mean of these squared errors divided by (10^8). Lower is better. The contract stores the unnormalized sum and count, so clients can reproduce the mean without rounding loss.

Calibration bins are ten probability intervals: [0%,10%), ... [80%,90%), [90%,100%]. The exact 100% probability is included in the final bin. For each bin the contract stores count, sum of predicted basis points, and sum of observed basis points. A client can derive average predicted and observed frequencies from those totals.

## Important boundaries

- This v1 supports binary outcomes only.
- The owner-selected source DID is a deliberate human trust gate. The contract verifies that DID's registered key signed the result; it does not independently establish that the source's underlying observation is true.
- `sourceRecordHash` anchors a source record digest, not the record's availability or quality.
- The proposition itself is represented by `questionHash`; the human-readable resolution criterion must be published and retained off-chain before registration.
- The EIP-712 signature and on-chain registration make the forecast commitment attributable to a registered key and time-bounded. They do not prove the forecaster had no prior knowledge.
- Scores are descriptive evidence, not an automatic rank, credential, Guardian qualification, or general measure of intelligence.
- No minimum sample size, confidence interval, source dispute, or automatic credential upgrade is implemented here.

Do not use the aggregate as a reputation threshold until the decision-class taxonomy, source governance, minimum sample policy, uncertainty reporting, and dispute process are independently reviewed.
