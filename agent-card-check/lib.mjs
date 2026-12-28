import https from "node:https";
import dns from "node:dns/promises";
import net from "node:net";
import { createHash, createPublicKey, verify as cryptoVerify } from "node:crypto";

const MAX_CARD_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT_MS = 10000;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function ipv4Number(address) {
  return address.split(".").reduce((n, part) => ((n << 8) | Number(part)) >>> 0, 0);
}
function inV4(address, network, bits) {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4Number(address) & mask) === (ipv4Number(network) & mask);
}
export function isPublicAddress(address) {
  let ip = address.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(ip) === 4) {
    const blocked = [
      ["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],
      ["169.254.0.0",16],["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],
      ["192.168.0.0",16],["198.18.0.0",15],["198.51.100.0",24],
      ["203.0.113.0",24],["224.0.0.0",4],["240.0.0.0",4]
    ];
    return !blocked.some(([network,bits]) => inV4(ip, network, bits));
  }
  if (net.isIP(ip) === 6) {
    if (ip.startsWith("::ffff:")) return isPublicAddress(ip.slice(7));
    // Public IPv6 global-unicast space is 2000::/3. Exclude documentation,
    // benchmarking, 6to4 and other special-purpose ranges.
    if (!/^[23]/.test(ip)) return false;
    if (/^2001:(?:db8|0*10|0*20):/.test(ip) || ip.startsWith("2002:")) return false;
    return true;
  }
  return false;
}

async function resolvePublicHost(host) {
  const bare = host.replace(/^\[|\]$/g, "");
  if (net.isIP(bare)) {
    if (!isPublicAddress(bare)) throw new Error("blocked_non_public_address");
    return [{ address: bare, family: net.isIP(bare) }];
  }
  if (bare === "localhost" || bare.endsWith(".localhost") || bare.endsWith(".local") || bare.endsWith(".internal"))
    throw new Error("blocked_non_public_host");
  const addresses = await dns.lookup(bare, { all: true, verbatim: true });
  if (!addresses.length || addresses.some(item => !isPublicAddress(item.address)))
    throw new Error("blocked_non_public_address");
  return addresses;
}

async function requestOnce(url, options = {}) {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.username || parsed.password)
    throw new Error("only_public_https_urls_are_allowed");
  const addresses = await resolvePublicHost(parsed.hostname);
  const maxBytes = options.maxBytes ?? MAX_CARD_BYTES;
  const timeoutMs = options.timeoutMs ?? REQUEST_TIMEOUT_MS;
  return new Promise((resolve, reject) => {
    const lookup = (_hostname, lookupOptions, callback) => {
      if (lookupOptions && lookupOptions.all)
        callback(null, addresses.map(item => ({ address: item.address, family: item.family })));
      else callback(null, addresses[0].address, addresses[0].family);
    };
    const req = https.request(parsed, {
      method: "GET",
      headers: {
        "accept": "application/json",
        "accept-encoding": "identity",
        "cache-control": "no-cache, no-store",
        "pragma": "no-cache",
        "user-agent": "AIONARA-Agent-Card-Check/1.0"
      },
      lookup,
      servername: net.isIP(parsed.hostname.replace(/^\[|\]$/g, "")) ? undefined : parsed.hostname
    }, response => {
      const chunks = [];
      let size = 0;
      response.on("data", chunk => {
        size += chunk.length;
        if (size > maxBytes) {
          req.destroy(new Error("response_exceeds_size_limit"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({
        status: response.statusCode ?? 0,
        headers: response.headers,
        body: Buffer.concat(chunks).toString("utf8")
      }));
      response.on("error", reject);
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error("request_timeout")));
    req.on("error", reject);
    req.end();
  });
}

export async function safeGetJson(inputUrl, options = {}) {
  let current = new URL(inputUrl).toString();
  for (let hop = 0; hop <= 3; hop++) {
    const response = await requestOnce(current, options);
    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.location;
      if (!location) throw new Error("redirect_without_location");
      if (hop === 3) throw new Error("too_many_redirects");
      current = new URL(location, current).toString();
      if (new URL(current).protocol !== "https:") throw new Error("https_downgrade_blocked");
      continue;
    }
    if (response.status < 200 || response.status >= 300)
      throw new Error("http_" + response.status);
    let value;
    try { value = JSON.parse(response.body); }
    catch { throw new Error("invalid_json_response"); }
    return { value, finalUrl: current, status: response.status };
  }
  throw new Error("too_many_redirects");
}

function assertWellFormedUnicode(value) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error("invalid_unicode_surrogate");
      i++;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error("invalid_unicode_surrogate");
    }
  }
}

export function canonicalizeJcs(value) {
  if (value === null || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "string") {
    assertWellFormedUnicode(value);
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("non_finite_number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return "[" + value.map(canonicalizeJcs).join(",") + "]";
  if (typeof value === "object") {
    const keys = Object.keys(value).sort();
    return "{" + keys.map(key => {
      assertWellFormedUnicode(key);
      return JSON.stringify(key) + ":" + canonicalizeJcs(value[key]);
    }).join(",") + "}";
  }
  throw new Error("unsupported_json_value");
}

function omitEmptyArray(object, key) {
  if (Array.isArray(object[key]) && object[key].length === 0) delete object[key];
}
function omitEmptyObject(object, key) {
  if (object[key] && typeof object[key] === "object" && !Array.isArray(object[key]) && Object.keys(object[key]).length === 0)
    delete object[key];
}
function normalizeV1Skill(skill) {
  if (!skill || typeof skill !== "object" || Array.isArray(skill)) return;
  for (const key of ["examples","inputModes","outputModes","securityRequirements"]) omitEmptyArray(skill, key);
}
function normalizeV03Skill(skill) {
  if (!skill || typeof skill !== "object" || Array.isArray(skill)) return;
  for (const key of ["id","name","description"]) if (skill[key] === "") delete skill[key];
  for (const key of ["tags","examples","inputModes","outputModes","security"]) omitEmptyArray(skill, key);
}
function normalizeExtension(extension) {
  if (!extension || typeof extension !== "object" || Array.isArray(extension)) return;
  if (extension.uri === "") delete extension.uri;
  if (extension.description === "") delete extension.description;
  if (extension.required === false) delete extension.required;
}
function normalizeSecurityRequirements(requirements) {
  if (!Array.isArray(requirements)) return;
  for (const requirement of requirements) {
    if (!requirement || typeof requirement !== "object" || Array.isArray(requirement)) continue;
    const schemes = requirement.schemes;
    if (!schemes || typeof schemes !== "object" || Array.isArray(schemes)) continue;
    for (const value of Object.values(schemes)) {
      if (value && typeof value === "object" && !Array.isArray(value)) omitEmptyArray(value, "list");
    }
    omitEmptyObject(requirement, "schemes");
  }
}

function normalizeFlow(flow) {
  if (!flow || typeof flow !== "object" || Array.isArray(flow)) return;
  for (const key of ["authorizationUrl","tokenUrl","refreshUrl"]) if (flow[key] === "") delete flow[key];
  omitEmptyObject(flow, "scopes");
}
function normalizeSecuritySchemeMap(schemes) {
  if (!schemes || typeof schemes !== "object" || Array.isArray(schemes)) return;
  for (const scheme of Object.values(schemes)) {
    if (!scheme || typeof scheme !== "object" || Array.isArray(scheme)) continue;
    for (const [field, stringFields] of [
      ["apiKeySecurityScheme", ["description"]],
      ["httpAuthSecurityScheme", ["description","bearerFormat"]],
      ["oauth2SecurityScheme", ["description","oauth2MetadataUrl"]],
      ["openIdConnectSecurityScheme", ["description"]],
      ["mtlsSecurityScheme", ["description"]]
    ]) {
      const value = scheme[field];
      if (!value || typeof value !== "object" || Array.isArray(value)) continue;
      for (const key of stringFields) if (value[key] === "") delete value[key];
      if (field === "oauth2SecurityScheme" && value.flows && typeof value.flows === "object") {
        for (const flow of Object.values(value.flows)) normalizeFlow(flow);
      }
    }
  }
}
function normalizeLegacySecuritySchemeMap(schemes) {
  if (!schemes || typeof schemes !== "object" || Array.isArray(schemes)) return;
  for (const scheme of Object.values(schemes)) {
    if (!scheme || typeof scheme !== "object" || Array.isArray(scheme)) continue;
    if (scheme.type === "oauth2" && scheme.flows && typeof scheme.flows === "object") {
      for (const flow of Object.values(scheme.flows)) normalizeFlow(flow);
    }
  }
}
function normalizeV1Card(payload) {
  omitEmptyObject(payload, "securitySchemes");
  normalizeSecuritySchemeMap(payload.securitySchemes);
  omitEmptyArray(payload, "securityRequirements");
  normalizeSecurityRequirements(payload.securityRequirements);
  if (Array.isArray(payload.skills)) payload.skills.forEach(normalizeV1Skill);
  if (payload.capabilities && typeof payload.capabilities === "object" && !Array.isArray(payload.capabilities)) {
    omitEmptyArray(payload.capabilities, "extensions");
    if (Array.isArray(payload.capabilities.extensions)) payload.capabilities.extensions.forEach(normalizeExtension);
  }
}
function normalizeV03Card(payload) {
  normalizeLegacySecuritySchemeMap(payload.securitySchemes);
  for (const key of ["protocolVersion","name","description","url","version","preferredTransport","documentationUrl","iconUrl"])
    if (payload[key] === "") delete payload[key];
  if (payload.provider && typeof payload.provider === "object" && !Array.isArray(payload.provider)) {
    for (const key of ["url","organization"]) if (payload.provider[key] === "") delete payload.provider[key];
  }
  omitEmptyObject(payload, "securitySchemes");
  omitEmptyArray(payload, "security");
  normalizeSecurityRequirements(payload.security);
  for (const key of ["additionalInterfaces","defaultInputModes","defaultOutputModes","skills"]) omitEmptyArray(payload, key);
  if (Array.isArray(payload.additionalInterfaces)) {
    for (const item of payload.additionalInterfaces) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      for (const key of ["url","transport"]) if (item[key] === "") delete item[key];
    }
  }
  if (payload.supportsAuthenticatedExtendedCard === false) delete payload.supportsAuthenticatedExtendedCard;
  if (Array.isArray(payload.skills)) payload.skills.forEach(normalizeV03Skill);
  if (payload.capabilities && typeof payload.capabilities === "object" && !Array.isArray(payload.capabilities)) {
    for (const key of ["streaming","pushNotifications","stateTransitionHistory"])
      if (payload.capabilities[key] === false) delete payload.capabilities[key];
    omitEmptyArray(payload.capabilities, "extensions");
    if (Array.isArray(payload.capabilities.extensions)) payload.capabilities.extensions.forEach(normalizeExtension);
  }
}

export function unsignedCardPayload(card) {
  if (!card || typeof card !== "object" || Array.isArray(card)) throw new Error("agent_card_must_be_object");
  const payload = JSON.parse(JSON.stringify(card));
  delete payload.signatures;
  const legacy = typeof payload.protocolVersion === "string" && /^0\./.test(payload.protocolVersion);
  if (legacy) normalizeV03Card(payload);
  else normalizeV1Card(payload);
  return payload;
}

export function payloadSha256(card) {
  const canonical = canonicalizeJcs(unsignedCardPayload(card));
  return createHash("sha256").update(Buffer.from(canonical, "utf8")).digest("hex");
}

function finding(code, severity, message, details = {}) {
  return { code, severity, message, ...details };
}
function isHttpsUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}
function hasV1Interface(card) {
  if (!Array.isArray(card.supportedInterfaces)) return false;
  const rootVersion = typeof card.protocolVersion === "string" ? card.protocolVersion : "";
  return !rootVersion || /^1\./.test(rootVersion) ||
    card.supportedInterfaces.some(item => item && typeof item.protocolVersion === "string" && /^1\./.test(item.protocolVersion));
}

export function validateAgentCard(card) {
  const findings = [];
  if (!card || typeof card !== "object" || Array.isArray(card))
    return [finding("invalid_agent_card", "error", "Agent Card must be a JSON object.")];

  const rootVersion = typeof card.protocolVersion === "string" ? card.protocolVersion : "";
  const v1 = /^1\./.test(rootVersion) || hasV1Interface(card);
  const required = v1
    ? ["name","description","version","capabilities","defaultInputModes","defaultOutputModes","skills","supportedInterfaces"]
    : ["protocolVersion","name","description","url","version","capabilities","defaultInputModes","defaultOutputModes","skills"];

  for (const field of required) {
    if (!Object.hasOwn(card, field))
      findings.push(finding("required_field_missing", "error", "Required Agent Card field is missing: " + field + ".", { field }));
  }
  for (const field of ["name","description","version"]) {
    if (Object.hasOwn(card, field) && typeof card[field] !== "string")
      findings.push(finding("field_type_invalid", "error", "Agent Card field must be a string: " + field + ".", { field }));
  }
  if (Object.hasOwn(card, "name") && typeof card.name === "string" && !card.name.trim())
    findings.push(finding("name_empty", "error", "Agent Card name must not be empty."));
  if (Object.hasOwn(card, "capabilities") &&
      (!card.capabilities || typeof card.capabilities !== "object" || Array.isArray(card.capabilities)))
    findings.push(finding("capabilities_invalid", "error", "capabilities must be an object."));

  if (Object.hasOwn(card, "securitySchemes")) {
    if (!card.securitySchemes || typeof card.securitySchemes !== "object" || Array.isArray(card.securitySchemes)) {
      findings.push(finding("security_schemes_invalid", "error", "securitySchemes must be an object map."));
    } else {
      for (const [schemeName, scheme] of Object.entries(card.securitySchemes)) {
        const path = "securitySchemes." + schemeName;
        if (!scheme || typeof scheme !== "object" || Array.isArray(scheme)) {
          findings.push(finding("security_scheme_invalid", "error", path + " must be an object."));
          continue;
        }
        if (!v1) {
          const type = scheme.type;
          if (!["apiKey","http","oauth2","openIdConnect","mutualTLS"].includes(type)) {
            findings.push(finding("legacy_security_scheme_type_invalid", "error",
              path + ".type must use an A2A v0.3/OpenAPI discriminator (apiKey, http, oauth2, openIdConnect, mutualTLS)."));
            continue;
          }
          if (type === "apiKey") {
            if (typeof scheme.name !== "string" || !scheme.name.trim())
              findings.push(finding("legacy_security_scheme_name_missing", "error", path + ".name is required for apiKey."));
            if (!["query","header","cookie"].includes(scheme.in))
              findings.push(finding("legacy_security_scheme_location_invalid", "error", path + ".in must be query, header, or cookie for apiKey."));
          } else if (type === "http") {
            if (typeof scheme.scheme !== "string" || !scheme.scheme.trim())
              findings.push(finding("legacy_security_scheme_http_scheme_missing", "error", path + ".scheme is required for http."));
          } else if (type === "openIdConnect") {
            if (!isHttpsUrl(scheme.openIdConnectUrl))
              findings.push(finding("legacy_security_scheme_oidc_url_invalid", "error", path + ".openIdConnectUrl must be an absolute HTTPS URL."));
          } else if (type === "oauth2") {
            if (!scheme.flows || typeof scheme.flows !== "object" || Array.isArray(scheme.flows))
              findings.push(finding("legacy_security_scheme_oauth2_flows_missing", "error", path + ".flows must be an object for oauth2."));
          }
        } else {
          const variants = ["apiKeySecurityScheme","httpAuthSecurityScheme","oauth2SecurityScheme","openIdConnectSecurityScheme","mtlsSecurityScheme"];
          const selected = variants.filter(key => Object.hasOwn(scheme, key));
          if (selected.length !== 1) {
            findings.push(finding("security_scheme_variant_invalid", "error",
              path + " must contain exactly one A2A v1 SecurityScheme variant; the v0.3 OpenAPI type/in shape is not valid in v1.",
              { path }));
            continue;
          }
          const variant = selected[0];
          const config = scheme[variant];
          if (!config || typeof config !== "object" || Array.isArray(config)) {
            findings.push(finding("security_scheme_config_invalid", "error", path + "." + variant + " must be an object."));
            continue;
          }
          if (variant === "apiKeySecurityScheme") {
            if (typeof config.name !== "string" || !config.name.trim())
              findings.push(finding("security_scheme_name_missing", "error", path + ".apiKeySecurityScheme.name is required."));
            if (!["query","header","cookie"].includes(config.location))
              findings.push(finding("security_scheme_location_invalid", "error", path + ".apiKeySecurityScheme.location must be query, header, or cookie."));
          } else if (variant === "httpAuthSecurityScheme") {
            if (typeof config.scheme !== "string" || !config.scheme.trim())
              findings.push(finding("security_scheme_http_scheme_missing", "error", path + ".httpAuthSecurityScheme.scheme is required."));
          } else if (variant === "openIdConnectSecurityScheme") {
            if (!isHttpsUrl(config.openIdConnectUrl))
              findings.push(finding("security_scheme_oidc_url_invalid", "error", path + ".openIdConnectSecurityScheme.openIdConnectUrl must be an absolute HTTPS URL."));
          } else if (variant === "oauth2SecurityScheme") {
            const hasFlows = config.flows && typeof config.flows === "object" && !Array.isArray(config.flows);
            const hasMetadata = isHttpsUrl(config.oauth2MetadataUrl);
            if (!hasFlows && !hasMetadata)
              findings.push(finding("security_scheme_oauth2_config_missing", "error", path + ".oauth2SecurityScheme must declare flows or an HTTPS oauth2MetadataUrl."));
          }
        }
      }
    }
  }
  for (const field of ["defaultInputModes","defaultOutputModes"]) {
    if (Object.hasOwn(card, field) &&
        (!Array.isArray(card[field]) || card[field].length === 0 || !card[field].every(x => typeof x === "string")))
      findings.push(finding("media_modes_invalid", "error", field + " must be a non-empty array of strings.", { field }));
  }
  if (Object.hasOwn(card, "skills") &&
      (!Array.isArray(card.skills) || !card.skills.every(skill =>
        skill && typeof skill === "object" && !Array.isArray(skill) &&
        ["id","name","description","tags"].every(field => Object.hasOwn(skill, field)) &&
        typeof skill.id === "string" && typeof skill.name === "string" &&
        typeof skill.description === "string" && Array.isArray(skill.tags) &&
        skill.tags.every(tag => typeof tag === "string"))))
    findings.push(finding("skills_invalid", "error", "skills must be an array of AgentSkill objects with id, name, description and string tags."));

  if (v1) {
    if (!Array.isArray(card.supportedInterfaces) || card.supportedInterfaces.length === 0) {
      findings.push(finding("supported_interfaces_missing", "error", "A2A 1.0 requires a non-empty supportedInterfaces array."));
    } else {
      card.supportedInterfaces.forEach((item, index) => {
        const path = "supportedInterfaces[" + index + "]";
        if (!item || typeof item !== "object" || Array.isArray(item)) {
          findings.push(finding("interface_invalid", "error", path + " must be an object."));
          return;
        }
        if (!isHttpsUrl(item.url))
          findings.push(finding("interface_url_invalid", "error", path + ".url must be an absolute HTTPS URL.", { path: path + ".url" }));
        if (typeof item.protocolBinding !== "string" || !item.protocolBinding.trim())
          findings.push(finding("interface_protocol_binding_missing", "error", path + ".protocolBinding is required and must be a non-empty string.", { path: path + ".protocolBinding" }));
        if (typeof item.protocolVersion !== "string" || !/^\d+\.\d+(?:\.\d+)?$/.test(item.protocolVersion))
          findings.push(finding("interface_protocol_version_invalid", "error", path + ".protocolVersion must declare a valid A2A protocol version.", { path: path + ".protocolVersion" }));
      });
    }
  } else {
    if (Object.hasOwn(card, "url") && !isHttpsUrl(card.url))
      findings.push(finding("legacy_url_invalid", "error", "The legacy Agent Card url must be an absolute HTTPS URL.", { field: "url" }));
    // If a legacy card also publishes supportedInterfaces, validate that
    // declaration rather than silently accepting malformed v1 interface data.
    if (Object.hasOwn(card, "supportedInterfaces")) {
      if (!Array.isArray(card.supportedInterfaces)) {
        findings.push(finding("supported_interfaces_invalid", "error", "supportedInterfaces must be an array when present."));
      } else {
        card.supportedInterfaces.forEach((item, index) => {
          if (!item || typeof item !== "object" || Array.isArray(item)) {
            findings.push(finding("interface_invalid", "error", "supportedInterfaces[" + index + "] must be an object."));
            return;
          }
          if (Object.hasOwn(item, "protocolVersion") || Object.hasOwn(item, "protocolBinding") || Object.hasOwn(item, "transport")) {
            const path = "supportedInterfaces[" + index + "]";
            if (!isHttpsUrl(item.url))
              findings.push(finding("interface_url_invalid", "error", path + ".url must be an absolute HTTPS URL."));
            if (typeof item.protocolBinding !== "string" || !item.protocolBinding.trim())
              findings.push(finding("interface_protocol_binding_missing", "error", path + ".protocolBinding is required for a declared interface.", { path: path + ".protocolBinding" }));
            if (typeof item.protocolVersion !== "string" || !/^\d+\.\d+(?:\.\d+)?$/.test(item.protocolVersion))
              findings.push(finding("interface_protocol_version_missing", "error", path + ".protocolVersion is required for a declared interface.", { path: path + ".protocolVersion" }));
          }
        });
      }
    }
  }
  return findings;
}

function decodeBase64Url(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value))
    throw new Error("invalid_base64url");
  return Buffer.from(value, "base64url");
}

export function verifyAgentCardSignature(card, signature, jwks) {
  try {
    if (!signature || typeof signature !== "object" ||
        typeof signature.protected !== "string" || typeof signature.signature !== "string")
      return { status: "invalid", reason: "signature_object_malformed" };
    const protectedBytes = decodeBase64Url(signature.protected);
    const header = JSON.parse(protectedBytes.toString("utf8"));
    if (!header || typeof header !== "object" || Array.isArray(header))
      return { status: "invalid", reason: "protected_header_malformed" };
    if (typeof header.alg !== "string" || !header.alg || header.alg === "none")
      return { status: "invalid", reason: "protected_header_alg_missing_or_forbidden" };
    const legacyV03 = typeof card.protocolVersion === "string" && /^0\./.test(card.protocolVersion);
    if ((!legacyV03 && (typeof header.kid !== "string" || !header.kid)))
      return { status: "invalid", reason: "protected_header_kid_missing" };
    const typWarning = !legacyV03 && header.typ !== "JOSE";
    if (header.alg !== "ES256")
      return { status: "unsupported", reason: "unsupported_algorithm", kid: header.kid ?? null, alg: header.alg };
    if (!jwks || !Array.isArray(jwks.keys))
      return { status: "unverified", reason: "jwks_unavailable", kid: header.kid ?? null, alg: header.alg };
    const matchingKeys = typeof header.kid === "string" && header.kid
      ? jwks.keys.filter(key => key && key.kid === header.kid)
      : legacyV03 ? jwks.keys.filter(key => key && key.kty === "EC" && key.crv === "P-256") : [];
    if (!header.kid && legacyV03 && matchingKeys.length !== 1)
      return { status: "unverified", reason: "legacy_key_id_missing_or_ambiguous", alg: header.alg };
    const jwk = matchingKeys[0];
    if (!jwk) return { status: "invalid", reason: "jwks_kid_not_found", kid: header.kid ?? null, alg: header.alg };
    if (jwk.kty !== "EC" || jwk.crv !== "P-256" || typeof jwk.x !== "string" || typeof jwk.y !== "string")
      return { status: "invalid", reason: "jwks_key_type_mismatch", kid: header.kid, alg: header.alg };
    if (jwk.use && jwk.use !== "sig") return { status: "invalid", reason: "jwks_key_not_for_signatures", kid: header.kid, alg: header.alg };
    if (Array.isArray(jwk.key_ops) && !jwk.key_ops.includes("verify"))
      return { status: "invalid", reason: "jwks_key_cannot_verify", kid: header.kid, alg: header.alg };
    const canonical = canonicalizeJcs(unsignedCardPayload(card));
    const signingInput = signature.protected + "." + Buffer.from(canonical, "utf8").toString("base64url");
    const publicKey = createPublicKey({ key: jwk, format: "jwk" });
    const valid = cryptoVerify("sha256", Buffer.from(signingInput, "ascii"),
      { key: publicKey, dsaEncoding: "ieee-p1363" }, decodeBase64Url(signature.signature));
    return { status: valid ? "valid" : "invalid", reason: valid ? "signature_valid" : "signature_invalid", kid: header.kid ?? jwk.kid ?? null, alg: header.alg, typWarning };
  } catch (error) {
    return { status: "invalid", reason: error instanceof Error ? error.message : "signature_verification_failed" };
  }
}

export function auditCardDocuments(first, second, options = {}) {
  const findings = [];
  const firstHash = payloadSha256(first);
  const secondHash = payloadSha256(second);
  const stable = firstHash === secondHash;
  if (!stable)
    findings.push(finding("card_payload_changed_between_fetches", "error",
      "The canonical unsigned Agent Card payload changed between two independent fetches.",
      { firstPayloadSha256: firstHash, secondPayloadSha256: secondHash }));
  findings.push(...validateAgentCard(second));
  const signatures = Array.isArray(second.signatures) ? second.signatures : [];
  if (Object.hasOwn(second, "signatures") && !Array.isArray(second.signatures))
    findings.push(finding("signatures_invalid", "error", "signatures must be an array when present."));
  if (options.requireSignature && signatures.length === 0)
    findings.push(finding("signature_required_by_policy", "error", "This check was configured to require an Agent Card signature."));
  if (signatures.length === 0 && !options.requireSignature)
    findings.push(finding("unsigned_card", "info", "A2A Agent Card signatures are optional; this card is unsigned."));

  const signatureResults = signatures.map(signature => {
    const header = (() => {
      try { return JSON.parse(decodeBase64Url(signature.protected).toString("utf8")); }
      catch { return {}; }
    })();
    const keyUrl = options.jwksUrl || header.jku;
    const jwks = keyUrl && options.jwksByUrl ? options.jwksByUrl[keyUrl] : options.jwks;
    const result = verifyAgentCardSignature(second, signature, jwks);
    return { ...result, jku: typeof header.jku === "string" ? header.jku : null };
  });
  const validSignatureCount = signatureResults.filter(result => result.status === "valid").length;
  if (signatureResults.some(result => result.typWarning))
    findings.push(finding("protected_header_typ_recommended", "warning",
      "A2A 1.x recommends typ=JOSE in the protected JWS header; the signature is still checked."));
  if (signatures.length > 0 && validSignatureCount === 0) {
    const result = signatureResults[0] ?? { status: "unverified", reason: "no_signature_result" };
    findings.push(finding(
      result.status === "invalid" ? "signature_verification_failed" : "signature_not_verified",
      "error",
      "No published Agent Card signature could be verified against a matching public key.",
      { signatureResults }
    ));
  } else if (signatureResults.some(result => result.status !== "valid")) {
    findings.push(finding("some_signatures_not_verified", "warning",
      "At least one signature verified, but one or more additional signatures did not.", { signatureResults }));
  }

  const severity = findings.some(item => item.severity === "error") ? "error"
    : findings.some(item => item.severity === "warning") ? "warning" : "pass";
  return {
    status: severity,
    stable,
    payloadSha256: secondHash,
    firstPayloadSha256: firstHash,
    protocolVersion: second.protocolVersion ?? (
      Array.isArray(second.supportedInterfaces)
        ? second.supportedInterfaces.map(item => item?.protocolVersion).find(Boolean) ?? "unknown"
        : "unknown"
    ),
    name: second.name ?? null,
    signatureCount: signatures.length,
    validSignatureCount,
    signatureResults,
    findings
  };
}

export async function auditCardUrl(cardUrl, options = {}) {
  const base = {
    cardUrl,
    checkedAt: new Date().toISOString(),
    source: "AIONARA Agent Card Check",
    assurance: "public_card_observation_and_local_jws_verification"
  };
  try {
    const first = await safeGetJson(cardUrl, options);
    const second = await safeGetJson(cardUrl, options);
    const card = second.value;
    const signatureList = Array.isArray(card?.signatures) ? card.signatures : [];
    const jwksByUrl = {};
    for (const signature of signatureList) {
      let header;
      try { header = JSON.parse(decodeBase64Url(signature.protected).toString("utf8")); }
      catch { continue; }
      const jku = options.jwksUrl || (typeof header.jku === "string" ? header.jku : null);
      if (!jku || jwksByUrl[jku]) continue;
      try {
        const cardOrigin = new URL(second.finalUrl).origin;
        const jwksOrigin = new URL(jku).origin;
        if (jwksOrigin !== cardOrigin && !options.allowCrossOriginJwks && !options.jwksUrl) {
          jwksByUrl[jku] = null;
          continue;
        }
        jwksByUrl[jku] = (await safeGetJson(jku, options)).value;
      } catch {
        jwksByUrl[jku] = null;
      }
    }
    const result = auditCardDocuments(first.value, card, {
      requireSignature: options.requireSignature,
      jwksByUrl,
      jwksUrl: options.jwksUrl
    });
    return {
      ...base,
      finalUrl: second.finalUrl,
      firstFetchUrl: first.finalUrl,
      secondFetchUrl: second.finalUrl,
      fetchCount: 2,
      ...result
    };
  } catch (error) {
    return {
      ...base,
      status: "error",
      stable: false,
      fetchCount: 0,
      findings: [finding("fetch_failed", "error",
        "The public Agent Card could not be fetched and audited.",
        { reason: error instanceof Error ? error.message : "unknown_error" })]
    };
  }
}
