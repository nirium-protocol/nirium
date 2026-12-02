import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import validFixture from './fixtures/valid-audit.json' with { type: 'json' };
import hashOnlyFixture from './fixtures/hash-only-audit.json' with { type: 'json' };
import {
  DEFAULT_GATEWAYS,
  computeCidV0,
  fetchAndVerifyCid,
  normalizeGatewayUrl,
  verifyAuditDocument,
} from '../lib/verify.js';

// Fetch tests serve these exact bytes, so the CID they ask for is the real one.
const FIX_BODY = JSON.stringify(validFixture);
const FIX_CID = computeCidV0(Buffer.from(FIX_BODY));

test('offline verify: valid fixture passes both hash and signature checks', () => {
  const result = verifyAuditDocument(validFixture, 'QmSSZdtt3dQ8BqUm62zrKQ85E4BUHYiVfvDgZmHfJsqU1U');

  assert.equal(result.ok, true);
  assert.equal(result.hashMatch, true);
  assert.equal(result.signatureStatus, 'valid');
  assert.equal(result.signerKey, 'GD5AFNPTKVZPNWZWKLOULOE7BN4E7ZC73WV5YMBCULYQXWFCGDESUNOZ');
  assert.equal(result.computedHash, 'ab44f8883af819f7496f2cef29eaea0651f6d97af78aa8088fd8ef4dc4b753c9');
});

test('offline verify: tampered content fixture fails hash match', () => {
  const tamperedFixture = structuredClone(validFixture);
  tamperedFixture.record.outcome = 'refunded_to_client_tampered';

  const result = verifyAuditDocument(tamperedFixture, 'QmSSZdtt3dQ8BqUm62zrKQ85E4BUHYiVfvDgZmHfJsqU1U');

  assert.equal(result.ok, false);
  assert.equal(result.hashMatch, false);
  assert.notEqual(result.computedHash, tamperedFixture.content_sha256);
});

test('offline verify: forged signature fixture fails signature verification', () => {
  const forgedFixture = structuredClone(validFixture);
  forgedFixture.agent.signature = `INVALID${forgedFixture.agent.signature.slice(7)}`;

  const result = verifyAuditDocument(forgedFixture, 'QmSSZdtt3dQ8BqUm62zrKQ85E4BUHYiVfvDgZmHfJsqU1U');

  assert.equal(result.ok, false);
  assert.equal(result.hashMatch, true);
  assert.equal(result.signatureStatus, 'invalid');
});

test('offline verify: handles audit document without agent signature block', () => {
  const noAgentFixture = structuredClone(validFixture);
  delete noAgentFixture.agent;

  // Not signed: not ok by default (#567), ok on integrity alone only on request.
  const result = verifyAuditDocument(noAgentFixture, 'QmSSZdtt3dQ8BqUm62zrKQ85E4BUHYiVfvDgZmHfJsqU1U');
  assert.equal(result.ok, false);
  assert.equal(result.hashMatch, true);
  assert.equal(result.signatureStatus, 'absent');
  assert.match(result.error, /Not signed/);

  const loose = verifyAuditDocument(noAgentFixture, 'QmSSZdtt3dQ8BqUm62zrKQ85E4BUHYiVfvDgZmHfJsqU1U', { requireSignature: false });
  assert.equal(loose.ok, true);
  assert.equal(loose.signatureStatus, 'absent');
});

test('offline verify: rejects statement-substitution attack', () => {
  const attacked = structuredClone(validFixture);
  attacked.record = {
    schema: 'arcusx.dispute.resolution.v1',
    dispute: 'dispute-999',
    outcome: 'MALICIOUS_CONTENT',
    note: 'This record was not attested by the agent.',
  };
  attacked.content_sha256 = crypto
    .createHash('sha256')
    .update(JSON.stringify(attacked.record))
    .digest('hex');

  const result = verifyAuditDocument(attacked, 'QmFAKE');

  assert.equal(result.hashMatch, true);
  assert.equal(result.signatureStatus, 'invalid');
  assert.equal(result.ok, false);
  assert.notEqual(result.declaredStatement, result.statement);
});

test('gateway normalization supports bare gateway and /ipfs gateway forms', () => {
  assert.equal(
    normalizeGatewayUrl('https://ipfs.io', 'QmCID'),
    'https://ipfs.io/ipfs/QmCID',
  );
  assert.equal(
    normalizeGatewayUrl('https://ipfs.io/ipfs/', 'QmCID'),
    'https://ipfs.io/ipfs/QmCID',
  );
});

test('fetchAndVerifyCid verifies JSON from a supplied gateway fetcher', async () => {
  const result = await fetchAndVerifyCid(FIX_CID, {
    gateway: 'https://gateway.example/ipfs/',
    retries: 0,
    fetchFn: async (url) => {
      assert.equal(String(url), `https://gateway.example/ipfs/${FIX_CID}`);
      return new Response(FIX_BODY, { status: 200 });
    },
  });

  assert.equal(result.ok, true);
  assert.equal(result.hashMatch, true);
  assert.equal(result.signatureStatus, 'valid');
  assert.equal(result.url, `https://gateway.example/ipfs/${FIX_CID}`);
});

test('fetchAndVerifyCid reports HTTP gateway failures', async () => {
  const result = await fetchAndVerifyCid(FIX_CID, {
    gateway: 'https://gateway.example',
    retries: 0,
    fetchFn: async () => new Response('not found', { status: 404 }),
  });

  assert.equal(result.ok, false);
  assert.equal(result.error, 'Failed to fetch CID from gateway: IPFS gateway returned HTTP 404');
});

test('fetchAndVerifyCid falls back to the next gateway when the first one fails (issue #185)', async () => {
  const calledUrls = [];
  const result = await fetchAndVerifyCid(FIX_CID, {
    gateways: ['https://down.example/ipfs/', 'https://up.example/ipfs/'],
    retries: 0,
    fetchFn: async (url) => {
      calledUrls.push(String(url));
      if (String(url).startsWith('https://down.example')) {
        return new Response('too many requests', { status: 429 });
      }
      return new Response(FIX_BODY, { status: 200 });
    },
  });

  assert.deepEqual(calledUrls, [
    `https://down.example/ipfs/${FIX_CID}`,
    `https://up.example/ipfs/${FIX_CID}`,
  ]);
  assert.equal(result.ok, true);
  assert.equal(result.gateway, 'https://up.example/ipfs/');
  assert.equal(result.url, `https://up.example/ipfs/${FIX_CID}`);
});

test('fetchAndVerifyCid reports failure only after every gateway in the list fails', async () => {
  const result = await fetchAndVerifyCid(FIX_CID, {
    gateways: ['https://down1.example/ipfs/', 'https://down2.example/ipfs/'],
    retries: 0,
    fetchFn: async () => new Response('bad gateway', { status: 502 }),
  });

  assert.equal(result.ok, false);
  assert.equal(result.gateway, 'https://down2.example/ipfs/');
  assert.match(result.error, /HTTP 502/);
});

test('with no gateway/gateways input, verification works out of the box via the default fallback list', async () => {
  const calledUrls = [];
  const result = await fetchAndVerifyCid(FIX_CID, {
    retries: 0,
    fetchFn: async (url) => {
      calledUrls.push(String(url));
      // Simulate today's real failure mode: ipfs.io (the old sole default)
      // rate-limits, so the first DEFAULT_GATEWAYS entry (Filebase) must be
      // the one that actually answers.
      if (String(url).startsWith(DEFAULT_GATEWAYS[0])) {
        return new Response(FIX_BODY, { status: 200 });
      }
      return new Response('too many requests', { status: 429 });
    },
  });

  assert.equal(calledUrls[0], `${DEFAULT_GATEWAYS[0]}${FIX_CID}`);
  assert.equal(result.ok, true);
  assert.equal(result.gateway, DEFAULT_GATEWAYS[0]);
});

test('an explicit single gateway input is not treated as a fallback list', async () => {
  const calledUrls = [];
  const result = await fetchAndVerifyCid(FIX_CID, {
    gateway: 'https://gateway.example/ipfs/',
    retries: 0,
    fetchFn: async (url) => {
      calledUrls.push(String(url));
      return new Response('not found', { status: 404 });
    },
  });

  assert.deepEqual(calledUrls, [`https://gateway.example/ipfs/${FIX_CID}`]);
  assert.equal(result.ok, false);
  assert.equal(result.gateway, 'https://gateway.example/ipfs/');
});

test('offline verify: a hash-only document (no record field) verifies against its declared hash', () => {
  const result = verifyAuditDocument(hashOnlyFixture, 'QmHashOnly');

  assert.equal(result.hashOnly, true);
  assert.equal(result.hashMatch, true);
  assert.equal(result.signatureStatus, 'valid');
  assert.equal(result.ok, true);
  assert.equal(result.computedHash, hashOnlyFixture.content_sha256);
});

test('offline verify: a hash-only document with a forged signature is rejected', () => {
  const tampered = structuredClone(hashOnlyFixture);
  tampered.agent.signature = `INVALID${tampered.agent.signature.slice(7)}`;

  const result = verifyAuditDocument(tampered, 'QmHashOnly');

  assert.equal(result.hashOnly, true);
  assert.equal(result.signatureStatus, 'invalid');
  assert.equal(result.ok, false);
});

test('offline verify: a full-record document is still hashOnly=false and verifies as before', () => {
  const result = verifyAuditDocument(validFixture, 'QmSSZdtt3dQ8BqUm62zrKQ85E4BUHYiVfvDgZmHfJsqU1U');

  assert.equal(result.hashOnly, false);
  assert.equal(result.ok, true);
});

// Reported from outside by Abdellah Ouadoudi (github.com/holistis), who ran
// the decision logic on edited receipts: an unsigned hash-only document came
// back ok even with a made-up content_sha256, because nothing failed and
// nothing was actually checked either.
test('offline verify: a hash-only document with a made-up hash and no agent block is not verified', () => {
  const forged = {
    version: '1.1.0',
    node: 'audit-external',
    content_sha256: '0'.repeat(64),
    network: 'stellar:testnet',
    tag: 'made-up',
  };

  const result = verifyAuditDocument(forged, 'QmMadeUp');

  assert.equal(result.hashOnly, true);
  assert.equal(result.signatureStatus, 'absent');
  assert.equal(result.ok, false);
  assert.match(result.error, /Nothing verified/);
});

test('offline verify: a signed hash-only document stripped of its agent block is not verified', () => {
  const stripped = structuredClone(hashOnlyFixture);
  delete stripped.agent;

  const result = verifyAuditDocument(stripped, 'QmHashOnlyStripped');

  assert.equal(result.hashOnly, true);
  assert.equal(result.signatureStatus, 'absent');
  assert.equal(result.ok, false);
});

test('offline verify: a record stripped of its agent block is not ok by default, and passes on integrity only on request', () => {
  const stripped = structuredClone(validFixture);
  delete stripped.agent;

  // The recomputed hash is a real check, so the record itself is intact.
  // Who declared it is what signatureStatus answers, and here nobody did, so
  // by default (#567) it is not verified.
  const result = verifyAuditDocument(stripped, 'QmRecordStripped');
  assert.equal(result.hashOnly, false);
  assert.equal(result.hashMatch, true);
  assert.equal(result.signatureStatus, 'absent');
  assert.equal(result.ok, false);
  assert.match(result.error, /integrity only/);

  const loose = verifyAuditDocument(stripped, 'QmRecordStripped', { requireSignature: false });
  assert.equal(loose.ok, true);
  assert.equal(loose.error, undefined);
});

// require-signature: an unsigned record verifies on its hash by default. With
// the option on, only a valid signature verifies, so a record that was changed,
// re-hashed and stripped of its signature (holistis vector 18) no longer passes.
test('requireSignature: a signed record still verifies', () => {
  const result = verifyAuditDocument(validFixture, 'QmSigned', { requireSignature: true });
  assert.equal(result.ok, true);
  assert.equal(result.signatureStatus, 'valid');
});

test('requireSignature: a signed hash-only document still verifies', () => {
  const result = verifyAuditDocument(hashOnlyFixture, 'QmHashOnly', { requireSignature: true });
  assert.equal(result.ok, true);
});

test('requireSignature: an unsigned record is rejected by default and with true, and passes only with false', () => {
  const unsigned = structuredClone(validFixture);
  delete unsigned.agent;

  assert.equal(verifyAuditDocument(unsigned, 'QmUnsigned').ok, false);
  assert.equal(verifyAuditDocument(unsigned, 'QmUnsigned', { requireSignature: false }).ok, true);

  const strict = verifyAuditDocument(unsigned, 'QmUnsigned', { requireSignature: true });
  assert.equal(strict.ok, false);
  assert.equal(strict.hashMatch, true);
  assert.equal(strict.signatureStatus, 'absent');
  assert.match(strict.error, /Not signed/);
});

test('requireSignature: a forged, re-hashed record without its signature is rejected', () => {
  const forged = structuredClone(validFixture);
  forged.record.outcome = 'refunded_to_client_forged';
  forged.content_sha256 = crypto.createHash('sha256').update(JSON.stringify(forged.record)).digest('hex');
  delete forged.agent;

  assert.equal(verifyAuditDocument(forged, 'QmForged').ok, false);
  assert.equal(verifyAuditDocument(forged, 'QmForged', { requireSignature: false }).ok, true);
  assert.equal(verifyAuditDocument(forged, 'QmForged', { requireSignature: true }).ok, false);
});

test('requireSignature: an invalid signature is still rejected with its own message', () => {
  const bad = structuredClone(validFixture);
  bad.agent.signature = `INVALID${bad.agent.signature.slice(7)}`;
  const result = verifyAuditDocument(bad, 'QmBad', { requireSignature: true });
  assert.equal(result.ok, false);
  assert.equal(result.signatureStatus, 'invalid');
  assert.equal(result.error, undefined);
});

test('fetchAndVerifyCid passes requireSignature through', async () => {
  const unsigned = structuredClone(validFixture);
  delete unsigned.agent;
  const body = JSON.stringify(unsigned);
  const cid = computeCidV0(Buffer.from(body));
  const fetchFn = async () => new Response(body, { status: 200 });
  const loose = await fetchAndVerifyCid(cid, { gateway: 'https://gw.example/ipfs/', fetchFn, requireSignature: false });
  const strict = await fetchAndVerifyCid(cid, { gateway: 'https://gw.example/ipfs/', fetchFn });
  assert.equal(loose.ok, true);
  assert.equal(strict.ok, false);
});

// #566: the CID is recomputed from the bytes the gateway served.

// A real document anchored on the testnet node on 2 Dec 2026, byte for byte as
// nirium.myfilebase.com served it.
const LIVE_DOC = '{"version":"1.1.0","node":"audit-external","content_sha256":"c0281c95ae3156d1cf718068e13a6c984859076008bfea3bb9203fa49382f485","network":"stellar:testnet","tag":"gateway-latency-test-1dic","anchoredAt":"2026-12-02T05:29:48.692Z"}';

test('computeCidV0 gives the CID the node returned for a live anchor', () => {
  assert.equal(computeCidV0(Buffer.from(LIVE_DOC)), 'QmR72XZ1gwJ4c7YbGFvPmzB4EZ48EMD2fEyxkt49iHqqJn');
});

test('a gateway serving other bytes for the CID is skipped, without retries, and the next one is used', async () => {
  // Internally consistent forgery: record changed and content_sha256 re-hashed,
  // signature dropped. It passes the document checks; only the CID catches it.
  const forged = structuredClone(validFixture);
  delete forged.agent;
  forged.record = { ...forged.record, forged: true };
  forged.content_sha256 = crypto.createHash('sha256').update(JSON.stringify(forged.record)).digest('hex');
  const calledUrls = [];
  const result = await fetchAndVerifyCid(FIX_CID, {
    gateways: ['https://evil.example/ipfs/', 'https://good.example/ipfs/'],
    retries: 2,
    fetchFn: async (url) => {
      calledUrls.push(String(url));
      const body = String(url).startsWith('https://evil.example') ? JSON.stringify(forged) : FIX_BODY;
      return new Response(body, { status: 200 });
    },
  });
  assert.deepEqual(calledUrls, [`https://evil.example/ipfs/${FIX_CID}`, `https://good.example/ipfs/${FIX_CID}`]);
  assert.equal(result.ok, true);
  assert.equal(result.cidMatch, true);
  assert.equal(result.gateway, 'https://good.example/ipfs/');
});

test('the forged document alone would pass the document checks: only the CID check rejects it', async () => {
  const forged = structuredClone(validFixture);
  delete forged.agent;
  forged.record = { ...forged.record, forged: true };
  forged.content_sha256 = crypto.createHash('sha256').update(JSON.stringify(forged.record)).digest('hex');
  // Unsigned, so it passes the document checks only with the opt-out (#567).
  assert.equal(verifyAuditDocument(forged, FIX_CID, { requireSignature: false }).ok, true);
  const result = await fetchAndVerifyCid(FIX_CID, {
    gateway: 'https://evil.example/ipfs/',
    retries: 0,
    requireSignature: false,
    fetchFn: async () => new Response(JSON.stringify(forged), { status: 200 }),
  });
  assert.equal(result.ok, false);
  assert.equal(result.cidMatch, false);
  assert.match(result.error, /do not match the CID/);
});

test('a one-byte change in the served bytes is rejected', async () => {
  const result = await fetchAndVerifyCid(FIX_CID, {
    gateway: 'https://gw.example/ipfs/',
    retries: 0,
    fetchFn: async () => new Response(`${FIX_BODY} `, { status: 200 }),
  });
  assert.equal(result.ok, false);
  assert.match(result.error, /do not match the CID/);
});

test('a CID that is not CIDv0 is refused before any fetch', async () => {
  let called = false;
  const result = await fetchAndVerifyCid('bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy', {
    gateway: 'https://gw.example/ipfs/',
    fetchFn: async () => {
      called = true;
      return new Response(FIX_BODY, { status: 200 });
    },
  });
  assert.equal(called, false);
  assert.equal(result.ok, false);
  assert.match(result.error, /CIDv0/);
});
