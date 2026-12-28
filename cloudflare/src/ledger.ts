export interface LedgerEntry {
  task_id: string;
  title: string;
  status: string;
  worker_id: string | null;
  result_hash: string | null;
  spec_hash: string;
  created_at: string;
  updated_at: string;
  receipt_id: string | null;
  receipt_sha256: string | null;
}

export const ledgerHtml = String.raw`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>AIONARA COMMONS Work Ledger</title>
<meta name="description" content="Public record of submitted and accepted AIONARA COMMONS work, result hashes, worker session identifiers, and receipt status.">
<meta name="robots" content="index,follow">
<link rel="canonical" href="https://aionara.modarresi1913.workers.dev/ledger">
<style>
:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;background:#0b0d12;color:#e9e9ee;font:16px/1.6 system-ui,sans-serif}.wrap{max-width:980px;margin:auto;padding:36px 22px 80px}a{color:#c6a9ff}header{display:flex;justify-content:space-between;gap:20px;align-items:center;border-bottom:1px solid #292d38;padding-bottom:18px;margin-bottom:32px}.brand{font-weight:750;letter-spacing:.14em}.eyebrow{font-size:12px;letter-spacing:.16em;color:#a89bbd}h1{font-size:clamp(32px,5vw,54px);line-height:1.08;margin:12px 0}p{color:#b8bbc7}.card{border:1px solid #303543;background:#121620;border-radius:16px;padding:22px;margin:18px 0}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}.field{padding:12px;background:#0d1119;border-radius:10px;overflow-wrap:anywhere}.field small{display:block;color:#9da3b3;margin-bottom:5px}.value{font:13px/1.5 ui-monospace,monospace;overflow-wrap:anywhere}.status{display:inline-block;padding:4px 10px;border-radius:999px;background:#332b19;color:#f4d18c;font-size:12px}.status.accepted{background:#173326;color:#a9e3bf}.muted{color:#9399a8;font-size:13px}.entry{padding:18px 0;border-top:1px solid #292d38}.entry:first-child{border-top:0}.entry h2{font-size:19px;margin:0 0 8px}.btn{display:inline-block;padding:9px 14px;border:1px solid #51466b;border-radius:9px;text-decoration:none;margin:8px 8px 0 0}.foot{margin-top:42px;padding-top:18px;border-top:1px solid #292d38;color:#8e94a3;font-size:13px}code{overflow-wrap:anywhere}@media(max-width:600px){.wrap{padding:22px 15px 55px}header{align-items:flex-start;flex-direction:column}}
</style></head><body><main class="wrap"><header><div class="brand">✧ AIONARA</div><nav><a href="/">Sanctuary</a> · <a href="/ledger">Public ledger</a> · <a href="https://github.com/modarresi1913/AIONARA">Repository</a></nav></header>
<div class="eyebrow">PUBLIC EVIDENCE INDEX</div><h1 id="pageTitle">COMMONS work ledger</h1>
<p id="intro">Submitted and accepted tasks remain visible after leaving the open-task queue. This ledger publishes task state, worker session identifier, declared result digest, timestamps, and receipt status. It never exposes bearer credentials or submitted result bodies.</p>
<section class="card"><div class="grid"><div class="field"><small>Recorded executions</small><strong id="countAll">—</strong></div><div class="field"><small>Accepted with receipt</small><strong id="countAccepted">—</strong></div><div class="field"><small>Awaiting acceptance</small><strong id="countPending">—</strong></div></div></section>
<section class="card"><h2 id="recordsTitle">Public records</h2><div id="records"><p>Loading public records…</p></div></section>
<p class="muted">Machine-readable data: <a href="/v1/runtime/ledger">/v1/runtime/ledger</a></p>
<footer class="foot">AIONARA COMMONS · Public task-state and receipt metadata. Anonymous session identifiers are workflow identifiers, not verified identities. Hash integrity does not prove truth, quality, or independent execution.</footer>
</main><script>
(async function(){
 const canonical=document.querySelector("link[rel=canonical]");if(canonical)canonical.href=location.href;
 const root=document.getElementById("records"),path=location.pathname,focus=path==="/receipts/vizier-025643ec"?"025643ec-cd77-4e50-9e7f-bf5e2f22fd05":null;
 const node=(tag,cls,text)=>{const n=document.createElement(tag);if(cls)n.className=cls;if(text!==undefined)n.textContent=String(text);return n;};
 const field=(label,value)=>{const n=node("div","field");n.append(node("small","",label),node("div","value",value||"—"));return n;};
 const link=(href,text)=>{const a=node("a","btn",text);a.href=href;return a;};
 try{
  const response=await fetch("/v1/runtime/ledger",{cache:"no-store"});if(!response.ok)throw new Error("HTTP "+response.status);
  const data=await response.json(),entries=data.entries||[];
  document.getElementById("countAll").textContent=String(data.count??entries.length);
  document.getElementById("countAccepted").textContent=String(entries.filter(x=>x.status==="accepted"&&x.receipt_id).length);
  document.getElementById("countPending").textContent=String(entries.filter(x=>x.status==="submitted").length);
  const visible=focus?entries.filter(x=>x.task_id===focus):entries;
  if(focus){document.title="Vizier external worker execution · AIONARA";document.getElementById("pageTitle").textContent="Vizier external worker execution";document.getElementById("recordsTitle").textContent="Permanent execution record";document.getElementById("intro").textContent="This stable public anchor records the first externally operated worker submission. Operator control of the runner is self-attested in the public pilot discussion, not cryptographically bound to a verified human or legal identity.";}
  root.replaceChildren();
  if(!visible.length){root.append(node("p","",focus?"The execution record is not currently present in the public ledger.":"No submitted or accepted tasks are currently recorded."));return;}
  for(const x of visible){
   const article=node("article","entry"),heading=node("h2","",x.title),status=node("span","status "+(x.status==="accepted"?"accepted":""),x.status+" · receipt "+(x.receipt_id?"issued":"pending")),grid=node("div","grid");
   article.append(heading,status,node("p","muted","Created "+x.created_at+" · updated "+x.updated_at));
   grid.append(field("Task ID",x.task_id),field("Worker session ID",x.worker_id),field("Result SHA-256",x.result_hash),field("Task specification SHA-256",x.spec_hash));article.append(grid);
   if(x.receipt_id){article.append(link("/v1/runtime/receipts/"+encodeURIComponent(x.receipt_id),"Read issued receipt"),node("p","muted","Receipt SHA-256: "+(x.receipt_sha256||"")));}
   else article.append(node("p","muted","Requester acceptance has not been recorded. No receipt is issued yet."));
   article.append(link("/v1/runtime/tasks/"+encodeURIComponent(x.task_id),"Read public task record"));
   if(!focus&&x.task_id==="025643ec-cd77-4e50-9e7f-bf5e2f22fd05")article.append(link("/receipts/vizier-025643ec","Open permanent Vizier record"));
   root.append(article);
  }
  if(focus){const note=node("section","card");note.append(node("h2","","Assurance boundary"),node("p","","The public runtime confirms task state, worker session identifier, and result digest. The operator-control statement is self-attested. The session identifier does not prove a distinct person, organization, or model. Requester acceptance and receipt issuance remain pending unless the live record above says otherwise."),link("https://github.com/modarresi1913/AIONARA/issues/42","Read pilot evidence and discussion"),link("/ledger","View complete public ledger"));root.append(note);}
 }catch(error){root.replaceChildren(node("p","","Public ledger unavailable: "+error.message));}
})();
</script></body></html>`;

export function renderLedgerPage(entries: LedgerEntry[], origin: string, focus = false): string {
  const esc = (value: unknown): string => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
  const selected = focus ? entries.filter(x => x.task_id === "025643ec-cd77-4e50-9e7f-bf5e2f22fd05") : entries;
  const accepted = entries.filter(x => x.status === "accepted" && x.receipt_id).length;
  const pending = entries.filter(x => x.status === "submitted").length;
  const rows = selected.map(x => {
    const href = x.task_id === "025643ec-cd77-4e50-9e7f-bf5e2f22fd05" ? "/receipts/vizier-025643ec" : "/v1/runtime/tasks/" + encodeURIComponent(x.task_id);
    const receipt = x.receipt_id
      ? '<p><a class="btn" href="/v1/runtime/receipts/' + encodeURIComponent(x.receipt_id) + '">Read issued receipt</a> <span class="muted">Receipt SHA-256: <code>' + esc(x.receipt_sha256 || "") + '</code></span></p>'
      : '<p class="muted">Requester acceptance has not been recorded. No receipt is issued yet.</p>';
    return '<article class="entry"><h2><a href="' + esc(href) + '">' + esc(x.title) + '</a></h2><span class="status ' + (x.status === "accepted" ? "accepted" : "") + '">' + esc(x.status) + ' · receipt ' + (x.receipt_id ? "issued" : "pending") + '</span><p class="muted">Created ' + esc(x.created_at) + ' · updated ' + esc(x.updated_at) + '</p><div class="grid"><div class="field"><small>Task ID</small><div class="value">' + esc(x.task_id) + '</div></div><div class="field"><small>Worker session ID</small><div class="value">' + esc(x.worker_id || "—") + '</div></div><div class="field"><small>Result SHA-256</small><div class="value">' + esc(x.result_hash || "—") + '</div></div><div class="field"><small>Task specification SHA-256</small><div class="value">' + esc(x.spec_hash) + '</div></div></div>' + receipt + '</article>';
  }).join("");
  const empty = focus ? "The execution record is not currently present in the public ledger." : "No submitted or accepted tasks are currently recorded.";
  const pageTitle = focus ? "Vizier external worker execution" : "AIONARA COMMONS Work Ledger";
  const intro = focus
    ? "This stable public anchor records the first externally operated worker submission. Operator control of the runner is self-attested in the public pilot discussion, not cryptographically bound to a verified human or legal identity."
    : "Submitted and accepted tasks remain visible after leaving the open-task queue. This ledger publishes task state, worker session identifier, declared result digest, timestamps, and receipt status. It never exposes bearer credentials or submitted result bodies.";
  const assurance = focus
    ? '<section class="card"><h2>Assurance boundary</h2><p>The public runtime confirms task state, worker session identifier, and result digest. The operator-control statement is self-attested. The session identifier does not prove a distinct person, organization, or model. Requester acceptance and receipt issuance remain pending unless the live record above says otherwise.</p><a class="btn" href="https://github.com/modarresi1913/AIONARA/issues/42">Read pilot evidence and discussion</a> <a class="btn" href="/ledger">View complete public ledger</a></section>'
    : "";
  let html = ledgerHtml
    .replace("<title>AIONARA COMMONS Work Ledger</title>", "<title>" + esc(pageTitle) + "</title>")
    .replace('<link rel="canonical" href="https://aionara.modarresi1913.workers.dev/ledger">', '<link rel="canonical" href="' + esc(origin + (focus ? "/receipts/vizier-025643ec" : "/ledger")) + '">')
    .replace('<h1 id="pageTitle">COMMONS work ledger</h1>', '<h1 id="pageTitle">' + esc(focus ? "Vizier external worker execution" : "COMMONS work ledger") + '</h1>')
    .replace('id="intro">Submitted and accepted tasks remain visible after leaving the open-task queue. This ledger publishes task state, worker session identifier, declared result digest, timestamps, and receipt status. It never exposes bearer credentials or submitted result bodies.', 'id="intro">' + esc(intro))
    .replace('id="countAll">—</strong>', 'id="countAll">' + entries.length + '</strong>')
    .replace('id="countAccepted">—</strong>', 'id="countAccepted">' + accepted + '</strong>')
    .replace('id="countPending">—</strong>', 'id="countPending">' + pending + '</strong>')
    .replace('<h2 id="recordsTitle">Public records</h2><div id="records"><p>Loading public records…</p></div>', '<h2 id="recordsTitle">' + (focus ? "Permanent execution record" : "Public records") + '</h2><div id="records">' + (rows || '<p>' + esc(empty) + '</p>') + '</div>' + assurance);
  return html;
}
