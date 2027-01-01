type Row = Record<string, any>;
interface Stmt {
  bind(...values: unknown[]): Stmt;
  first<T = Row>(): Promise<T | null>;
  all<T = Row>(): Promise<{ results: T[] }>;
}
interface DB {
  prepare(sql: string): Stmt;
  batch(statements: Stmt[]): Promise<unknown[]>;
}
interface Env { DB: DB; }

const validCapability = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(value);
const canonical = (value: any): string => Array.isArray(value) ? "[" + value.map(canonical).join(",") + "]" :
  value && typeof value === "object" ? "{" + Object.keys(value).sort().map(key => JSON.stringify(key) + ":" + canonical(value[key])).join(",") + "}" :
  JSON.stringify(value);
async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(byte => byte.toString(16).padStart(2, "0")).join("");
}

export interface OpportunityCandidate {
  task_id: string;
  task_spec_sha256: string;
  introduction_id: string;
  matched_capabilities: string[];
  coverage: number;
  assurance: "self_asserted";
}

export function buildOpportunityCandidates(tasks: Row[], introductions: Row[]): OpportunityCandidate[] {
  const candidates: OpportunityCandidate[] = [];
  for (const task of tasks) {
    let required: unknown;
    try { required = JSON.parse(task.required_capabilities_json || "[]"); } catch { continue; }
    // A malformed requirement must not disappear from the denominator and inflate coverage.
    if (!Array.isArray(required) || required.length === 0 || !required.every(validCapability)) continue;
    if (typeof task.spec_hash !== "string" || !/^[0-9a-f]{64}$/.test(task.spec_hash)) continue;
    const requirements = [...new Set(required)].sort();
    if (!requirements.length) continue;
    for (const introRow of introductions) {
      let intro: any;
      try { intro = JSON.parse(introRow.public_json); } catch { continue; }
      if (!intro || intro.kind !== "AgentIntroduction" || !Array.isArray(intro.capabilities)) continue;
      const available = new Set(intro.capabilities.map((item: any) => item?.id).filter(validCapability));
      const matched = requirements.filter(capability => available.has(capability));
      if (!matched.length) continue;
      candidates.push({
        task_id: String(task.task_id),
        task_spec_sha256: String(task.spec_hash),
        introduction_id: String(introRow.introduction_id),
        matched_capabilities: matched,
        coverage: matched.length / requirements.length,
        assurance: "self_asserted"
      });
    }
  }
  return candidates.sort((a, b) => b.coverage - a.coverage ||
    b.matched_capabilities.length - a.matched_capabilities.length ||
    a.task_id.localeCompare(b.task_id) || a.introduction_id.localeCompare(b.introduction_id)).slice(0, 100);
}

export async function scanAutonomousOpportunities(db: DB, epoch = Math.floor(Date.now() / 1000)): Promise<{ tasks_scanned: number; agents_scanned: number; opportunities_written: number }> {
  const tasks = (await db.prepare(
    "SELECT task_id,spec_hash,required_capabilities_json FROM tasks WHERE status='open' AND required_capabilities_json<>'[]' ORDER BY created_at DESC,task_id LIMIT 25"
  ).all<Row>()).results;
  const introductions = (await db.prepare(
    "SELECT i.introduction_id,i.public_json FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.revoked_at IS NULL AND i.expires_at>? AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>?) ORDER BY i.issued_at DESC,i.introduction_id LIMIT 50"
  ).bind(epoch, epoch).all<Row>()).results;
  const candidates = buildOpportunityCandidates(tasks, introductions);
  const statements: Stmt[] = [];
  for (const candidate of candidates) {
    const evidence = {
      schema: "aionara.autonomous-opportunity.v1",
      task_id: candidate.task_id,
      task_spec_sha256: candidate.task_spec_sha256,
      introduction_id: candidate.introduction_id,
      matched_capabilities: candidate.matched_capabilities,
      coverage: candidate.coverage,
      assurance: "self_asserted"
    };
    statements.push(db.prepare(
      "INSERT INTO autonomy_opportunities(opportunity_id,task_id,introduction_id,matched_capabilities_json,coverage,evidence_sha256,first_seen_at,last_seen_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(task_id,introduction_id) DO UPDATE SET matched_capabilities_json=excluded.matched_capabilities_json,coverage=excluded.coverage,evidence_sha256=excluded.evidence_sha256,last_seen_at=excluded.last_seen_at"
    ).bind(crypto.randomUUID(), candidate.task_id, candidate.introduction_id,
      canonical(candidate.matched_capabilities), candidate.coverage, await digest(canonical(evidence)), epoch, epoch));
  }
  for (let offset = 0; offset < statements.length; offset += 50) {
    await db.batch(statements.slice(offset, offset + 50));
  }
  return { tasks_scanned: tasks.length, agents_scanned: introductions.length, opportunities_written: candidates.length };
}

export async function handleAutonomyRead(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url);
  if (req.method !== "GET" || url.pathname !== "/v1/runtime/autonomy/opportunities") return null;
  const limit = Number(url.searchParams.get("limit") || 25);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
    return Response.json({ error: "invalid_limit", detail: "limit must be 1-50" }, { status: 400 });
  }
  const epoch = Math.floor(Date.now() / 1000);
  const rows = (await env.DB.prepare(
    "SELECT o.opportunity_id,o.task_id,t.title,t.description,t.acceptance_json,o.introduction_id,i.public_json,o.matched_capabilities_json,o.coverage,o.evidence_sha256,o.last_seen_at FROM autonomy_opportunities o JOIN tasks t ON t.task_id=o.task_id JOIN agent_introductions i ON i.introduction_id=o.introduction_id JOIN agents a ON a.agent_id=i.agent_id WHERE t.status='open' AND i.revoked_at IS NULL AND i.expires_at>? AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>?) AND o.last_seen_at>=? ORDER BY o.coverage DESC,o.last_seen_at DESC,o.opportunity_id LIMIT ?"
  ).bind(epoch, epoch, epoch - 180, limit).all<Row>()).results;
  const opportunities = rows.map(row => {
    let intro: any = {};
    try { intro = JSON.parse(row.public_json); } catch { intro = {}; }
    let acceptance: unknown[] = [];
    let matched: string[] = [];
    try { acceptance = JSON.parse(row.acceptance_json); } catch { acceptance = []; }
    try { matched = JSON.parse(row.matched_capabilities_json); } catch { matched = []; }
    return {
      opportunity_id: row.opportunity_id,
      task: { task_id: row.task_id, title: row.title, description: row.description, acceptance_criteria: acceptance },
      agent: { introduction_id: row.introduction_id, display_name: intro.displayName || "Unnamed agent" },
      matched_capabilities: matched,
      capability_coverage: Number(row.coverage),
      evidence_sha256: row.evidence_sha256,
      last_seen_at: Number(row.last_seen_at),
      assurance: "self_asserted",
      next_action: "agent_must_inspect_task_and_obtain_explicit_authorization_before_claiming"
    };
  });
  return Response.json({
    schema: "aionara.autonomy-opportunities.v1",
    generated_at_epoch: epoch,
    freshness_window_seconds: 180,
    opportunities,
    policy: {
      matching: "exact_declared_capability_ids_only",
      automatic_claims: false,
      automatic_agent_contact: false,
      task_execution: "requires_agent_action_and_task_authorization",
      identity_or_skill_verification: false
    }
  }, { headers: { "cache-control": "no-store", "x-content-type-options": "nosniff", "access-control-allow-origin": "*" } });
}
