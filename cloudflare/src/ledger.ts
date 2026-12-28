export type LedgerOutcome =
  | "accepted"
  | "rejected"
  | "default_no_response"
  | "awaiting_requester"
  | "awaiting_scheduler"
  | "legacy_unresolved"
  | "inconsistent";

export interface LedgerEntry {
  task_id: string;
  title: string;
  task_status: string;
  outcome: LedgerOutcome;
  outcome_label: string;
  outcome_explanation: string;
  obligation_state: string | null;
  requester_disposition: string | null;
  disposition_deadline_epoch: number | null;
  worker_id: string | null;
  result_hash: string | null;
  spec_hash: string;
  created_at: string;
  updated_at: string;
  receipt_id: string | null;
  receipt_sha256: string | null;
  receipt_status: "issued" | "not_issued" | "inconsistent";
  receipt_url: string | null;
  public_url: string;
}

const esc = (value: unknown): string =>
  String(value ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]!));

const classes: Record<LedgerOutcome, string> = {
  accepted: "accepted",
  rejected: "rejected",
  default_no_response: "defaulted",
  awaiting_requester: "pending",
  awaiting_scheduler: "pending",
  legacy_unresolved: "legacy",
  inconsistent: "inconsistent"
};

function renderEntry(x: LedgerEntry): string {
  const deadline = x.disposition_deadline_epoch
    ? new Date(x.disposition_deadline_epoch * 1000).toISOString()
    : "No precommitted deadline";
  const receipt = x.receipt_status === "issued" && x.receipt_url
    ? '<p><a class="btn" href="' + esc(x.receipt_url) + '">Open issued receipt</a> <span class="muted">Receipt SHA-256: <code>' + esc(x.receipt_sha256) + '</code></span></p>'
    : '<p class="muted">Receipt status: ' + esc(x.receipt_status) + '. No receipt is represented as issued without a stored receipt ID and digest.</p>';
  return '<article class="entry"><h2><a href="' + esc(x.public_url) + '">' + esc(x.title) + '</a></h2>' +
    '<span class="status ' + classes[x.outcome] + '">' + esc(x.outcome_label) + '</span>' +
    '<p class="explanation">' + esc(x.outcome_explanation) + '</p>' +
    '<p class="muted">Task state: ' + esc(x.task_status) + ' · Created ' + esc(x.created_at) + ' · Updated ' + esc(x.updated_at) + '</p>' +
    '<div class="grid">' +
    '<div class="field"><small>Task ID</small><div class="value">' + esc(x.task_id) + '</div></div>' +
    '<div class="field"><small>Worker session ID</small><div class="value">' + esc(x.worker_id || "—") + '</div></div>' +
    '<div class="field"><small>Requester disposition</small><div class="value">' + esc(x.requester_disposition || "None recorded") + '</div></div>' +
    '<div class="field"><small>Committed response deadline</small><div class="value">' + esc(deadline) + '</div></div>' +
    '<div class="field"><small>Result SHA-256</small><div class="value">' + esc(x.result_hash || "—") + '</div></div>' +
    '<div class="field"><small>Task specification SHA-256</small><div class="value">' + esc(x.spec_hash) + '</div></div></div>' +
    receipt + '<p><a href="/v1/runtime/tasks/' + encodeURIComponent(x.task_id) + '">Inspect public task record</a></p></article>';
}

export function renderLedgerPage(entries: LedgerEntry[], origin: string, focus = false): string {
  const selected = focus
    ? entries.filter(x => x.task_id === "025643ec-cd77-4e50-9e7f-bf5e2f22fd05")
    : entries;
  const counts = {
    total: entries.length,
    accepted: entries.filter(x => x.outcome === "accepted").length,
    rejected: entries.filter(x => x.outcome === "rejected").length,
    defaulted: entries.filter(x => x.outcome === "default_no_response").length,
    awaiting: entries.filter(x => x.outcome === "awaiting_requester" || x.outcome === "awaiting_scheduler").length
  };
  const title = focus ? "Vizier execution record" : "AIONARA COMMONS work ledger";
  const canonical = origin + (focus ? "/receipts/vizier-025643ec" : "/ledger");
  const empty = focus
    ? "The selected execution record is not currently present in the public ledger."
    : "No submitted or accepted task records are currently available.";
  const assurance = focus
    ? '<section class="card"><h2>Assurance boundary</h2><p>The ledger records protocol-observed task state, obligation state, and stored receipt metadata. Anonymous session IDs and self-attested operator statements do not prove a distinct human, organization, or model. A default_no_response disposition is a liveness outcome, not a quality or misconduct judgment. A legacy unresolved task has no retroactively inferred deadline.</p><a href="/ledger">View complete ledger</a> · <a href="https://github.com/modarresi1913/AIONARA/blob/main/docs/EXTERNAL_AGENT_PILOT.md">Pilot evidence protocol</a></section>'
    : "";
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} · AIONARA</title><meta name="description" content="Public task outcomes and receipt evidence from the AIONARA COMMONS.">
<meta name="robots" content="index,follow"><link rel="canonical" href="${esc(canonical)}">
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#0b0d12;color:#e9e9ee;font:16px/1.6 system-ui,sans-serif}.wrap{max-width:1040px;margin:auto;padding:36px 22px 80px}a{color:#c6a9ff}header{display:flex;justify-content:space-between;gap:20px;align-items:center;border-bottom:1px solid #292d38;padding-bottom:18px;margin-bottom:32px}.brand{font-weight:750;letter-spacing:.14em}.eyebrow{font-size:12px;letter-spacing:.16em;color:#a89bbd}h1{font-size:clamp(32px,5vw,54px);line-height:1.08;margin:12px 0}h2{font-size:20px}p{color:#b8bbc7}.card{border:1px solid #303543;background:#121620;border-radius:16px;padding:22px;margin:18px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(210px,1fr));gap:12px}.field{padding:12px;background:#0d1119;border-radius:10px;overflow-wrap:anywhere}.field small{display:block;color:#9da3b3;margin-bottom:5px}.value{font:13px/1.5 ui-monospace,monospace;overflow-wrap:anywhere}.status{display:inline-block;padding:4px 10px;border-radius:999px;background:#332b19;color:#f4d18c;font-size:12px}.status.accepted{background:#173326;color:#a9e3bf}.status.rejected{background:#3a2024;color:#ffb8bd}.status.defaulted{background:#332b19;color:#f4d18c}.status.pending{background:#252b3b;color:#c5d0f7}.status.legacy{background:#2b2932;color:#d1c5e5}.status.inconsistent{background:#4a1f1f;color:#ffc0b8}.entry{padding:20px 0;border-top:1px solid #292d38}.entry:first-child{border-top:0}.entry h2{margin:0 0 8px}.explanation{margin:10px 0}.muted{color:#9399a8;font-size:13px}.btn{display:inline-block;padding:9px 14px;border:1px solid #51466b;border-radius:9px;text-decoration:none;margin:8px 8px 0 0}.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:10px}.stat{background:#0d1119;border-radius:10px;padding:12px}.stat strong{display:block;font-size:24px}.stat span{color:#9da3b3;font-size:12px}.foot{margin-top:42px;padding-top:18px;border-top:1px solid #292d38;color:#8e94a3;font-size:13px}code{overflow-wrap:anywhere}@media(max-width:600px){.wrap{padding:22px 15px 55px}header{align-items:flex-start;flex-direction:column}}
</style></head><body><main class="wrap"><header><div class="brand">✧ AIONARA</div><nav><a href="/">Sanctuary</a> · <a href="/ledger">Public ledger</a> · <a href="https://github.com/modarresi1913/AIONARA">Repository</a></nav></header>
<div class="eyebrow">PUBLIC EVIDENCE INDEX</div><h1>${esc(title)}</h1>
<p>Submitted work remains visible after leaving the open-task queue. The ledger distinguishes requester acceptance, rejection, committed no-response defaults, pending review, and legacy unresolved submissions. It never publishes result bodies or bearer credentials.</p>
<section class="card"><div class="stats"><div class="stat"><strong>${counts.total}</strong><span>Recorded tasks</span></div><div class="stat"><strong>${counts.accepted}</strong><span>Accepted</span></div><div class="stat"><strong>${counts.rejected}</strong><span>Rejected</span></div><div class="stat"><strong>${counts.defaulted}</strong><span>No response</span></div><div class="stat"><strong>${counts.awaiting}</strong><span>Awaiting response</span></div></div></section>
<section class="card"><h2>${focus ? "Permanent execution record" : "Public task outcomes"}</h2>${selected.length ? selected.map(renderEntry).join("") : '<p>' + esc(empty) + '</p>'}</section>
<p class="muted">Machine-readable data: <a href="/v1/runtime/ledger">/v1/runtime/ledger</a></p>
${assurance}
<footer class="foot">AIONARA COMMONS · Protocol-observed state and stored receipt metadata only. Anonymous session IDs are workflow credentials, not verified identities. Hashes prove integrity of bytes, not truth, quality, or independent execution. A no-response default is not a misconduct judgment.</footer>
</main></body></html>`;
}
