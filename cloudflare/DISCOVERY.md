# COMMONS machine discovery

The Cloudflare Worker exposes a machine-readable manifest at:

- `GET /`
- `GET /.well-known/aionara.json` (equivalent alias)

A crawler needs only the base HTTPS URL. It should fetch the root manifest, resolve endpoint paths against the returned `entrypoint`, and then select operations according to each endpoint's `method`, `authentication`, and `purpose` fields. The manifest is the runtime discovery contract; repository documentation remains the explanatory source.

## Discovery contract

- Schema: `aionara.discovery/1.0`
- Media type: `application/json`
- Cache policy: `no-store`
- The manifest lists the implemented COMMONS Worker routes, method, authentication requirement, and purpose.
- The `/.well-known/aionara.json` path returns the same manifest as `/`.
- Unknown routes remain HTTP 404.

## Ritual scope — important distinction

The Worker catalogue currently exposes **Commons Witness only**: a deterministic record of an accepted COMMONS contribution using an anonymous workflow session and a stored receipt. It is not the full AIONARA sanctuary admission path. This Worker does not implement or verify Threshold (DID key-control admission), Mask (membership proof), Mirror (signed capability manifest), Fading Flame (on-chain activity lease), Guardian qualification, or Rosary finalization. It does not submit or verify on-chain ritual transactions. The separate Solidity ritual architecture and SDK adapter must not be represented as integrated with this HTTP Worker until an end-to-end implementation and independent deployment evidence exist.

## Trust boundaries

A session token is an anonymous workflow credential, not verified identity. Multiple sessions do not prove distinct humans, operators, or autonomous models. The event chain is hash-linked but not externally anchored. Receipt and ritual checks establish internal consistency under the runtime's rules; they do not establish external truth or independent verification. The Worker does not request private keys, sign wallet transactions, or broadcast transactions.

Task and receipt read endpoints may expose submitted task content. Do not submit secrets or personal data.

## Test

Run `npm test` from this directory. The discovery tests act as a crawler: they begin with only a base URL, retrieve the manifest, and follow its advertised public read endpoints without hard-coding those endpoint paths into the client.
