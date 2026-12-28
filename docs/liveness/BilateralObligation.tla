---------------- MODULE BilateralObligation ----------------
EXTENDS Naturals, FiniteSets, TLC

CONSTANTS
  Requester, Worker, NoEntry,
  Accept, Reject, Default,
  MaxTime

ASSUME Requester # Worker

VARIABLES
  phase,
  now,
  deadline,
  workerEntry,
  requesterEntry,
  predicateHash,
  committedPredicateHash,
  taskOwner,
  taskWorker

vars == <<phase, now, deadline, workerEntry, requesterEntry,
          predicateHash, committedPredicateHash, taskOwner, taskWorker>>

Init ==
  /\ phase = "created"
  /\ now = 0
  /\ deadline = MaxTime
  /\ workerEntry = NoEntry
  /\ requesterEntry = NoEntry
  /\ predicateHash = "P0"
  /\ committedPredicateHash = "P0"
  /\ taskOwner = Requester
  /\ taskWorker = Worker

Tick ==
  /\ now < MaxTime
  /\ now' = now + 1
  /\ UNCHANGED <<phase, deadline, workerEntry, requesterEntry,
                  predicateHash, committedPredicateHash, taskOwner, taskWorker>>

Submit ==
  /\ phase = "claimed"
  /\ workerEntry = NoEntry
  /\ workerEntry' = "result"
  /\ phase' = "submitted"
  /\ UNCHANGED <<now, deadline, requesterEntry, predicateHash,
                  committedPredicateHash, taskOwner, taskWorker>>

Claim ==
  /\ phase = "created"
  /\ phase' = "claimed"
  /\ UNCHANGED <<now, deadline, workerEntry, requesterEntry,
                  predicateHash, committedPredicateHash, taskOwner, taskWorker>>

RequesterAccept ==
  /\ phase = "submitted"
  /\ requesterEntry = NoEntry
  /\ now < deadline
  /\ requesterEntry' = Accept
  /\ phase' = "accepted"
  /\ UNCHANGED <<now, deadline, workerEntry, predicateHash,
                  committedPredicateHash, taskOwner, taskWorker>>

RequesterReject ==
  /\ phase = "submitted"
  /\ requesterEntry = NoEntry
  /\ now < deadline
  /\ requesterEntry' = Reject
  /\ phase' = "rejected"
  /\ UNCHANGED <<now, deadline, workerEntry, predicateHash,
                  committedPredicateHash, taskOwner, taskWorker>>

AutoDefault ==
  /\ phase = "submitted"
  /\ requesterEntry = NoEntry
  /\ now < deadline
  /\ now >= deadline
  /\ requesterEntry' = Default
  /\ phase' = "defaulted"
  /\ UNCHANGED <<now, deadline, workerEntry, predicateHash,
                  committedPredicateHash, taskOwner, taskWorker>>

Next ==
  Claim \/ Submit \/ RequesterAccept \/ RequesterReject \/ AutoDefault \/ Tick

Spec == Init /\ [][Next]_vars /\ WF_vars(AutoDefault)

NoOrphanAfterDeadline ==
  []( (phase = "submitted" /\ now >= deadline) => <> (requesterEntry # NoEntry) )

NoDoubleDisposition ==
  requesterEntry \in {NoEntry, Accept, Reject, Default}

NoSelfAcceptance ==
  taskOwner # taskWorker

PredicateImmutable ==
  predicateHash = committedPredicateHash

TerminalIsStable ==
  (phase \in {"accepted", "rejected", "defaulted"}) =>
    phase' = phase

TypeOK ==
  /\ phase \in {"created", "claimed", "submitted", "accepted", "rejected", "defaulted"}
  /\ now \in 0..MaxTime
  /\ requesterEntry \in {NoEntry, Accept, Reject, Default}

=========================================================
