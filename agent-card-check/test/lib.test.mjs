import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign as cryptoSign } from "node:crypto";
import {
  auditCardDocuments,
  canonicalizeJcs,
  classifyA2aJsonRpcProbe,
  isPublicAddress,
  payloadSha256,
  unsignedCardPayload,
  validateAgentCard,
  verifyAgentCardSignature
} from "../lib.mjs";

function cardV1() {
  return {
    name: "Example Agent",
    description: "A public test agent.",
    version: "1.0.0",
    supportedInterfaces: [{
      url: "https://agent.example/a2a",
      protocolBinding: "JSONRPC",
      protocolVersion: "1.0"
    }],
    capabilities: { streaming: false, pushNotifications: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain"],
    skills: [{
      id: "example",
      name: "Example",
      description: "Example skill",
      tags: ["test"]
    }]
  };
}

function signedCard(privateKey, publicJwk, card = cardV1()) {
  const protectedHeader = Buffer.from(JSON.stringify({
    alg: "ES256",
    typ: "JOSE",
    kid: "test-key-1"
  })).toString("base64url");
  const payload = canonicalizeJcs(unsignedCardPayload(card));
  const signingInput = protectedHeader + "." + Buffer.from(payload, "utf8").toString("base64url");
  const signature = cryptoSign("sha256", Buffer.from(signingInput, "ascii"), {
    key: privateKey,
    dsaEncoding: "ieee-p1363"
  }).toString("base64url");
  return {
    card: { ...card, signatures: [{ protected: protectedHeader, signature }] },
    jwks: { keys: [{ ...publicJwk, kid: "test-key-1", use: "sig", key_ops: ["verify"] }] }
  };
}

test("JCS sorts object keys recursively and preserves explicitly supplied defaults", () => {
  assert.equal(canonicalizeJcs({ z: 1, a: { y: false, x: 0 } }), '{"a":{"x":0,"y":false},"z":1}');
  assert.equal(canonicalizeJcs({ flag: false }), '{"flag":false}');
});

test("JCS payload applies proto presence rules without dropping explicitly set optional defaults", () => {
  const card = cardV1();
  card.capabilities.extensions = [];
  card.skills[0].examples = [];
  card.skills[0].inputModes = [];
  const normalized = unsignedCardPayload(card);
  assert.equal(normalized.capabilities.streaming, false);
  assert.equal("extensions" in normalized.capabilities, false);
  assert.equal("examples" in normalized.skills[0], false);
  assert.equal("inputModes" in normalized.skills[0], false);
  assert.deepEqual(normalized.skills[0].tags, ["test"]);
});

test("legacy 0.3 digest preserves the raw unsigned JSON rather than applying the 1.x profile", () => {
  const legacy = {
    protocolVersion: "0.3.0",
    name: "Legacy Agent",
    description: "",
    url: "https://legacy.example/a2a",
    version: "1.0.0",
    preferredTransport: "",
    provider: { organization: "", url: "" },
    capabilities: { streaming: false, pushNotifications: false, extensions: [] },
    defaultInputModes: [],
    defaultOutputModes: [],
    skills: [],
    additionalInterfaces: [],
    signatures: [{ protected: "x", signature: "y" }]
  };
  const normalized = unsignedCardPayload(legacy);
  assert.equal(normalized.protocolVersion, "0.3.0");
  assert.equal(normalized.description, "");
  assert.equal(normalized.preferredTransport, "");
  assert.deepEqual(normalized.provider, { organization: "", url: "" });
  assert.deepEqual(normalized.capabilities, { streaming: false, pushNotifications: false, extensions: [] });
  assert.deepEqual(normalized.defaultInputModes, []);
  assert.deepEqual(normalized.defaultOutputModes, []);
  assert.deepEqual(normalized.skills, []);
  assert.deepEqual(normalized.additionalInterfaces, []);
  assert.equal("signatures" in normalized, false);
});

test("JCS preserves explicitly present optional security fields and omits empty repeated scope lists", () => {
  const card = cardV1();
  card.securitySchemes = {
    bearer: { httpAuthSecurityScheme: { description: "", scheme: "Bearer", bearerFormat: "" } }
  };
  card.securityRequirements = [{ schemes: { bearer: { list: [] } } }];
  const normalized = unsignedCardPayload(card);
  assert.deepEqual(normalized.securitySchemes, {
    bearer: { httpAuthSecurityScheme: { description: "", scheme: "Bearer", bearerFormat: "" } }
  });
  assert.deepEqual(normalized.securityRequirements, [{ schemes: { bearer: {} } }]);
});

test("A2A securitySchemes rejects OpenAPI-style objects and accepts the A2A oneof shape", () => {
  const malformed = cardV1();
  malformed.securitySchemes = {
    apiKey: { type: "apiKey", in: "header", name: "X-API-Key" }
  };
  assert.ok(validateAgentCard(malformed).some(item => item.code === "security_scheme_variant_invalid"));

  const valid = cardV1();
  valid.securitySchemes = {
    apiKey: { apiKeySecurityScheme: { location: "header", name: "X-API-Key" } }
  };
  assert.deepEqual(validateAgentCard(valid), []);
});

test("legacy card accepts its OpenAPI-style security scheme but flags incomplete v1 interface data", () => {
  const card = {
    protocolVersion: "0.3.0",
    name: "Legacy dual-advertisement",
    description: "Test fixture",
    url: "https://agent.example/a2a",
    version: "1.0.0",
    preferredTransport: "JSONRPC",
    supportedInterfaces: [{
      url: "https://agent.example/a2a",
      protocolBinding: "JSONRPC",
      transport: "JSONRPC"
    }],
    capabilities: { streaming: false, pushNotifications: false },
    securitySchemes: {
      apiKey: { type: "apiKey", in: "header", name: "X-API-Key" }
    },
    security: [],
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: [{
      id: "read",
      name: "Read",
      description: "Read data",
      tags: ["read"]
    }]
  };
  const codes = validateAgentCard(card).map(item => item.code);
  assert.ok(codes.includes("interface_protocol_version_missing"));
  assert.equal(validateAgentCard(card).find(item => item.code === "interface_protocol_version_missing").severity, "warning");
  assert.ok(!codes.includes("legacy_security_scheme_type_invalid"));
  assert.ok(!codes.includes("security_scheme_variant_invalid"));
});

test("A2A 1.0 card without iss or exp is not falsely rejected", () => {
  const card = cardV1();
  assert.equal(card.iss, undefined);
  assert.equal(card.exp, undefined);
  assert.deepEqual(validateAgentCard(card), []);
});

test("multi-version interfaces accept both A2A 1.x and legacy 0.3 declarations", () => {
  const card = cardV1();
  card.protocolVersion = "0.3.0";
  card.url = "https://agent.example/a2a";
  card.supportedInterfaces.push({
    url: "https://agent.example/a2a-v03",
    protocolBinding: "JSONRPC",
    protocolVersion: "0.3"
  });
  assert.deepEqual(validateAgentCard(card), []);
});

test("a declared interface missing protocolBinding or protocolVersion is rejected", () => {
  const card = cardV1();
  card.supportedInterfaces[0] = {
    url: "https://agent.example/a2a",
    transport: "JSONRPC"
  };
  const codes = validateAgentCard(card).map(item => item.code);
  assert.ok(codes.includes("interface_protocol_binding_missing"));
  assert.ok(codes.includes("interface_protocol_version_invalid"));
});

test("ES256 verifies against the matching published JWKS kid", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicJwk = publicKey.export({ format: "jwk" });
  const signed = signedCard(privateKey, publicJwk);
  assert.equal(verifyAgentCardSignature(signed.card, signed.card.signatures[0], signed.jwks).status, "valid");
});

test("signature byte rotation does not change the canonical unsigned payload digest", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicJwk = publicKey.export({ format: "jwk" });
  const first = signedCard(privateKey, publicJwk);
  const second = signedCard(privateKey, publicJwk);
  assert.notEqual(first.card.signatures[0].signature, second.card.signatures[0].signature);
  assert.equal(payloadSha256(first.card), payloadSha256(second.card));
  const result = auditCardDocuments(first.card, second.card, { jwks: first.jwks });
  assert.equal(result.stable, true);
  assert.equal(result.status, "pass");
  assert.equal(result.validSignatureCount, 1);
});

test("a changed unsigned payload is reported even if signatures are excluded", () => {
  const first = cardV1();
  const second = { ...cardV1(), description: "Changed description." };
  const result = auditCardDocuments(first, second);
  assert.equal(result.stable, false);
  assert.ok(result.findings.some(item => item.code === "card_payload_changed_between_fetches"));
});

test("an explicitly trusted JWKS URL can verify a card whose protected header has no jku", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicJwk = publicKey.export({ format: "jwk" });
  const signed = signedCard(privateKey, publicJwk);
  const result = auditCardDocuments(signed.card, signed.card, {
    jwksUrl: "https://keys.example/jwks.json",
    jwksByUrl: { "https://keys.example/jwks.json": signed.jwks }
  });
  assert.equal(result.status, "pass");
  assert.equal(result.validSignatureCount, 1);
});

test("legacy v0.3 signatures are not misrepresented as v1-verified", () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const publicJwk = publicKey.export({ format: "jwk" });
  const legacy = {
    protocolVersion: "0.3.0",
    name: "Legacy Agent",
    description: "Legacy card",
    url: "https://legacy.example/a2a",
    version: "1.0.0",
    capabilities: { streaming: false },
    defaultInputModes: ["text/plain"],
    defaultOutputModes: ["text/plain"],
    skills: [{ id: "legacy", name: "Legacy", description: "Legacy skill", tags: ["legacy"] }]
  };
  const protectedHeader = Buffer.from(JSON.stringify({ alg: "ES256", typ: "JOSE" })).toString("base64url");
  const payload = canonicalizeJcs(unsignedCardPayload(legacy));
  const signingInput = protectedHeader + "." + Buffer.from(payload, "utf8").toString("base64url");
  const signature = cryptoSign("sha256", Buffer.from(signingInput, "ascii"), {
    key: privateKey,
    dsaEncoding: "ieee-p1363"
  }).toString("base64url");
  const result = verifyAgentCardSignature({ ...legacy, signatures: [{ protected: protectedHeader, signature }] }, {
    protected: protectedHeader,
    signature
  }, { keys: [{ ...publicJwk, use: "sig" }] });
  assert.equal(result.status, "unsupported");
  assert.equal(result.reason, "legacy_v03_signature_profile_not_verified");
});

test("a signature with an unknown kid cannot be verified", () => {
  const card = cardV1();
  const protectedHeader = Buffer.from(JSON.stringify({ alg: "ES256" })).toString("base64url");
  const result = verifyAgentCardSignature(card, {
    protected: protectedHeader,
    signature: Buffer.from("x").toString("base64url")
  }, { keys: [] });
  assert.equal(result.status, "invalid");
  assert.equal(result.reason, "protected_header_kid_missing");
});

test("public-address guard blocks private and link-local IPs", () => {
  assert.equal(isPublicAddress("127.0.0.1"), false);
  assert.equal(isPublicAddress("10.0.0.4"), false);
  assert.equal(isPublicAddress("169.254.169.254"), false);
  assert.equal(isPublicAddress("192.168.1.1"), false);
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
});

test("read-only A2A probe classification requires a matching JSON-RPC response", () => {
  const requestId = "aionara-probe-1";
  assert.equal(classifyA2aJsonRpcProbe({
    status: 404,
    value: { jsonrpc: "2.0", id: requestId, error: { code: -32001, message: "Task not found" } }
  }, requestId), "a2a_task_lookup_confirmed");
  assert.equal(classifyA2aJsonRpcProbe({
    status: 200,
    value: { jsonrpc: "2.0", id: requestId, error: { code: -32601, message: "Method not found" } }
  }, requestId), "jsonrpc_method_not_found");
  assert.equal(classifyA2aJsonRpcProbe({
    status: 400,
    value: { jsonrpc: "2.0", id: requestId, error: { code: -32009, message: "Version not supported" } }
  }, requestId), "a2a_version_not_supported");
  assert.equal(classifyA2aJsonRpcProbe({
    status: 401,
    value: { error: "unauthorized" }
  }, requestId), "authentication_required");
  assert.equal(classifyA2aJsonRpcProbe({
    status: 200,
    value: { jsonrpc: "2.0", id: "different-id", result: {} }
  }, requestId), "not_matching_jsonrpc_response");
  assert.equal(classifyA2aJsonRpcProbe({
    status: 200,
    value: { jsonrpc: "2.0", id: requestId, result: { id: "unexpected" } }
  }, requestId), "jsonrpc_result_observed");
});
