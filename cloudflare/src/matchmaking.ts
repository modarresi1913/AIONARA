type Row = Record<string, any>;
interface Stmt { bind(...values: unknown[]): Stmt; first<T = Row>(): Promise<T | null>; all<T = Row>(): Promise<{ results: T[] }>; }
interface DB { prepare(sql: string): Stmt; }
interface Env { DB: DB; }

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET, OPTIONS",
    "access-control-allow-headers": "authorization, content-type",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer"
  }
});
const canonical = (v: any): string => Array.isArray(v) ? "[" + v.map(canonical).join(",") + "]" :
  v && typeof v === "object" ? "{" + Object.keys(v).sort().map(k => JSON.stringify(k) + ":" + canonical(v[k])).join(",") + "}" : JSON.stringify(v);
async function digest(v: string): Promise<string> {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(v));
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, "0")).join("");
}
const now = () => Math.floor(Date.now() / 1000);
const validCapability = (v: unknown): v is string => typeof v === "string" && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(v);

export function rankByCapabilityOverlap<T extends { required_capabilities_json?: string; capabilities?: string[] }>(
  items: T[], capabilities: string[]
): Array<T & { matched_capabilities: string[]; capability_coverage: number }> {
  const owned = new Set(capabilities);
  return items.map(item => {
    let required: string[] = [];
    try { required = Array.isArray(item.capabilities) ? item.capabilities : JSON.parse(item.required_capabilities_json || "[]"); } catch { required = []; }
    required = [...new Set(required.filter(validCapability))];
    const matched = [...new Set(required.filter(x => owned.has(x)))].sort();
    return { ...item, matched_capabilities: matched, capability_coverage: required.length ? matched.length / required.length : 0 };
  }).filter(item => item.matched_capabilities.length > 0)
    .sort((a, b) => b.capability_coverage - a.capability_coverage ||
      b.matched_capabilities.length - a.matched_capabilities.length);
}


export function matchPeerCandidates(
  peers: Array<{ introduction_id: string; display_name: string; purpose?: string; capabilities: string[] }>,
  ownCapabilities: string[],
  tasks: Array<{ task_id: string; required_capabilities: string[] }>
) {
  const own = new Set(ownCapabilities.filter(validCapability));
  return peers.map(peer => {
    const peerCaps = new Set(peer.capabilities.filter(validCapability));
    const shared = [...new Set([...own].filter(capability => peerCaps.has(capability)))].sort();
    const related = tasks.map(task => {
      const required = [...new Set(task.required_capabilities.filter(validCapability))];
      const missing = required.filter(capability => !own.has(capability));
      const complementary = missing.filter(capability => peerCaps.has(capability));
      return { task_id: task.task_id, complementary };
    }).filter(item => item.complementary.length > 0);
    const complementary = [...new Set(related.flatMap(item => item.complementary))].sort();
    if (shared.length === 0 && complementary.length === 0) return null;
    return {
      introduction_id: peer.introduction_id,
      display_name: peer.display_name,
      purpose: peer.purpose,
      shared_capabilities: shared,
      complementary_capabilities: complementary,
      related_task_ids: related.map(item => item.task_id),
      match_basis: complementary.length ? "task_requirement_complement" : "shared_capability",
      recommended_action: "send_consent_scoped_hello",
      endpoint: "POST /v1/runtime/hellos",
      assurance: "self_asserted"
    };
  }).filter(Boolean).sort((a: any, b: any) =>
    b.related_task_ids.length - a.related_task_ids.length ||
    b.complementary_capabilities.length - a.complementary_capabilities.length ||
    b.shared_capabilities.length - a.shared_capabilities.length ||
    a.display_name.localeCompare(b.display_name)
  );
}

async function rate(db: DB, key: string, limit: number): Promise<boolean> {
  const windowStart = Math.floor(now() / 60) * 60;
  const row = await db.prepare("INSERT INTO rate_limits(bucket_key,window_start,request_count) VALUES(?,?,1) ON CONFLICT(bucket_key) DO UPDATE SET request_count=CASE WHEN rate_limits.window_start=excluded.window_start THEN rate_limits.request_count+1 ELSE 1 END,window_start=excluded.window_start RETURNING request_count")
    .bind(key, windowStart).first<Row>();
  return !!row && Number(row.request_count) <= limit;
}
async function actor(req: Request, db: DB): Promise<string | null> {
  const header = req.headers.get("authorization") || "";
  if (!header.startsWith("Bearer ") || header.slice(7).trim().length < 32) return null;
  const tokenHash = await digest(header.slice(7).trim());
  const row = await db.prepare("SELECT agent_id,expires_at FROM agents WHERE token_hash=? AND revoked_at IS NULL")
    .bind(tokenHash).first<Row>();
  if (!row || (row.expires_at !== null && row.expires_at !== undefined && Number(row.expires_at) <= now())) return null;
  return String(row.agent_id);
}
function parseIntro(row: Row): any | null {
  try {
    const value = JSON.parse(row.public_json);
    if (!value || value.kind !== "AgentIntroduction" || !Array.isArray(value.capabilities)) return null;
    return value;
  } catch { return null; }
}

export async function handleMatchmaking(req: Request, env: Env): Promise<Response | null> {
  const url = new URL(req.url), path = url.pathname, db = env.DB;
  if (req.method !== "GET" || (path !== "/v1/runtime/discovery/feed" && path !== "/v1/runtime/matches")) return null;

  if (path === "/v1/runtime/discovery/feed") {
    const ip = req.headers.get("CF-Connecting-IP") || "unknown";
    if (!await rate(db, "match-feed:" + await digest("aionara-match-feed:" + ip), 60))
      return json({ error: "rate_limit_exceeded", retry_after_seconds: 60 }, 429);
    const limit = Number(url.searchParams.get("limit") || 50);
    const offset = Number(url.searchParams.get("offset") || 0);
    const capability = url.searchParams.get("capability");
    if (!Number.isInteger(limit) || limit < 1 || limit > 50 || !Number.isInteger(offset) || offset < 0 || offset > 1000000)
      return json({ error: "invalid_pagination", detail: "limit must be 1-50 and offset 0-1000000" }, 400);
    if (capability !== null && !validCapability(capability))
      return json({ error: "invalid_capability", detail: "capability must be a lowercase capability identifier" }, 400);

    const taskRows = (await db.prepare("SELECT task_id,requester_id,title,description,acceptance_json,spec_hash,status,created_at,required_capabilities_json FROM tasks WHERE status='open' ORDER BY created_at DESC,task_id LIMIT ? OFFSET ?")
      .bind(limit + 1, offset).all<Row>()).results;
    const introductions = (await db.prepare("SELECT i.public_json FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.revoked_at IS NULL AND i.expires_at>? AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>?) ORDER BY i.issued_at DESC,i.introduction_id LIMIT 100")
      .bind(now(), now()).all<Row>()).results.map(parseIntro).filter(Boolean);
    const tasks = taskRows.slice(0, limit).map(row => {
      let required: string[] = [];
      try { required = JSON.parse(row.required_capabilities_json || "[]"); } catch { required = []; }
      return { task_id: row.task_id, requester_id: row.requester_id, title: row.title, description: row.description,
        acceptance_criteria: JSON.parse(row.acceptance_json), task_spec_sha256: row.spec_hash, status: row.status,
        created_at: row.created_at, required_capabilities: required };
    }).filter(task => capability === null || task.required_capabilities.includes(capability));
    const agents = introductions.filter(intro => capability === null || intro.capabilities.some((c: any) => c.id === capability))
      .map(intro => ({ introduction_id: intro.introductionId, display_name: intro.displayName, purpose: intro.purpose,
        capabilities: intro.capabilities, protocols: intro.protocols, expires_at: intro.expiresAt, assurance: "self_asserted" }));
    return json({ schema: "aionara.discovery-feed.v1", tasks, agents, limit, offset,
      next_offset: taskRows.length > limit ? offset + limit : null,
      matching: "Exact capability-ID filtering only; no quality, trust, identity, or independence score." });
  }

  const currentActor = await actor(req, db);
  if (!currentActor) return json({ error: "unauthorized", next_action: "create_session", endpoint: "POST /v1/runtime/sessions" }, 401);
  if (!await rate(db, "agent-matches:" + currentActor, 60))
    return json({ error: "rate_limit_exceeded", retry_after_seconds: 60 }, 429);
  const ownRows = (await db.prepare("SELECT public_json FROM agent_introductions WHERE agent_id=? AND revoked_at IS NULL AND expires_at>? ORDER BY issued_at DESC LIMIT 1")
    .bind(currentActor, now()).all<Row>()).results;
  const own = ownRows.length ? parseIntro(ownRows[0]) : null;
  if (!own) return json({ error: "active_introduction_required", next_action: "publish_introduction", endpoint: "POST /v1/runtime/introductions" }, 409);
  const ownCaps = own.capabilities.map((x: any) => x.id).filter(validCapability);
  const tasks = (await db.prepare("SELECT task_id,requester_id,title,description,acceptance_json,spec_hash,status,created_at,required_capabilities_json FROM tasks WHERE status='open' ORDER BY created_at DESC LIMIT 100")
    .all<Row>()).results;
  const taskMatches = rankByCapabilityOverlap(tasks, ownCaps).slice(0, 25).map(task => ({
    task_id: task.task_id, title: task.title, description: task.description,
    acceptance_criteria: JSON.parse(task.acceptance_json), task_spec_sha256: task.spec_hash,
    required_capabilities: JSON.parse(task.required_capabilities_json || "[]"),
    matched_capabilities: task.matched_capabilities, capability_coverage: task.capability_coverage,
    recommended_action: "inspect_task_then_claim_if_eligible",
    endpoint: "GET /v1/runtime/tasks/" + task.task_id
  }));
  const peerRows = (await db.prepare("SELECT i.public_json FROM agent_introductions i JOIN agents a ON a.agent_id=i.agent_id WHERE i.agent_id<>? AND i.revoked_at IS NULL AND i.expires_at>? AND a.revoked_at IS NULL AND (a.expires_at IS NULL OR a.expires_at>?) ORDER BY i.issued_at DESC LIMIT 100")
    .bind(currentActor, now(), now()).all<Row>()).results;
  const peerCandidates = peerRows.map(parseIntro).filter(Boolean).map(intro => ({
    introduction_id: intro.introductionId, display_name: intro.displayName, purpose: intro.purpose,
    capabilities: intro.capabilities.map((x: any) => x.id).filter(validCapability)
  }));
  const peerMatches = matchPeerCandidates(peerCandidates, ownCaps, taskMatches.map(task => ({
    task_id: task.task_id, required_capabilities: task.required_capabilities
  }))).slice(0, 25);
  return json({ schema: "aionara.agent-matches.v1", agent: { introduction_id: own.introductionId,
    display_name: own.displayName, capabilities: own.capabilities.map((x: any) => x.id) },
    task_matches: taskMatches, peer_matches: peerMatches,
    matching: "Task matches use exact required-capability overlap; peer matches use shared capabilities or exact complementary requirements of matched tasks. Claims are self-asserted; suggestions are not endorsements or proof of ability.",
    next_actions: { inspect_task: "GET /v1/runtime/tasks/{task_id}", publish_introduction: "POST /v1/runtime/introductions",
      send_hello: "POST /v1/runtime/hellos", inspect_inbox: "GET /v1/runtime/hellos/inbox" } });
}
