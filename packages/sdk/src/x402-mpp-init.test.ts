/**
 * `initMpp()` / `mppFetch()` — the paid MPP Charge path, with no network.
 *
 * Issue #349: the paid request never completed against a real Charge server.
 * The break was in the published `@stellar/mpp` build (its charge client calls
 * `toEnvelope().v1()`, a method that stellar-sdk 17 turned into a property), so
 * nothing in this file needs to change for the fix: what is tested here is that
 * Nirium hands the right method and the right options to `mppx` and returns the
 * paid response untouched. The end-to-end settlement is in
 * `examples/mpp-charge-testnet`.
 */

jest.mock('ws', () => ({ default: class WS {}, WebSocket: class WS {} }));
jest.mock('@x402/fetch', () => ({
  x402Client: class {},
  wrapFetchWithPayment: () => (url: string, init?: unknown) => fetch(url, init as RequestInit),
}));
jest.mock('@x402/stellar', () => ({
  createEd25519Signer: () => ({
    address: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    signAuthEntry: async () => ({ signedAuthEntry: 'mock' }),
  }),
}));
jest.mock('@x402/stellar/exact/client', () => ({ ExactStellarScheme: class {} }));
jest.mock('@stellar/stellar-sdk', () => ({
  Networks: {
    TESTNET: 'Test SDF Network ; September 2015',
    PUBLIC: 'Public Global Stellar Network ; September 2015',
  },
}));

const mockCharge = jest.fn((parameters: unknown) => ({ method: 'stellar.charge', parameters }));
const mockClientFetch = jest.fn();
const mockCreate = jest.fn((config: unknown) => ({ config, fetch: mockClientFetch }));

jest.mock('mppx/client', () => ({ Mppx: { create: (config: unknown) => mockCreate(config) } }));
jest.mock('@stellar/mpp/charge/client', () => ({ stellar: { charge: (p: unknown) => mockCharge(p) } }));

import { Agent } from './index';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

// A dummy seed built at run time, so no secret-shaped literal lives in the repo.
// The real StrKey is unloadable here (the SDK pulls ESM-only deps, the reason
// this file mocks it), so encode the strkey the way StrKey does: version byte,
// 32 payload bytes, CRC16-XModem, base32.
function dummySecretSeed(payload: Buffer): string {
  const body = Buffer.concat([Buffer.from([18 << 3]), payload]);
  let crc = 0;
  for (const byte of body) {
    crc ^= byte << 8;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }

  let bits = 0;
  let value = 0;
  let encoded = '';
  for (const byte of Buffer.concat([body, Buffer.from([crc & 0xff, crc >> 8])])) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      encoded += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return bits > 0 ? encoded + BASE32[(value << (5 - bits)) & 31] : encoded;
}

const SECRET = dummySecretSeed(Buffer.alloc(32, 1));

describe('initMpp', () => {
  beforeEach(() => {
    mockCharge.mockClear();
    mockCreate.mockClear();
    mockClientFetch.mockReset();
  });

  it('registers one stellar charge method and leaves global fetch alone', () => {
    const agent = new Agent({ apiKey: 'unused' });
    const globalFetch = globalThis.fetch;
    agent.initMpp({ secretKey: SECRET, network: 'stellar:testnet', mode: 'pull' });

    expect(mockCharge).toHaveBeenCalledTimes(1);
    expect(mockCharge).toHaveBeenCalledWith({ secretKey: SECRET, mode: 'pull' });
    expect(mockCreate).toHaveBeenCalledTimes(1);
    expect(mockCreate.mock.calls[0][0]).toEqual({
      methods: [{ method: 'stellar.charge', parameters: { secretKey: SECRET, mode: 'pull' } }],
      // Without this, mppx would also intercept the 402s x402Fetch handles.
      polyfill: false,
    });
    expect(globalThis.fetch).toBe(globalFetch);
  });

  it('defaults to pull mode and forwards push when asked', () => {
    const agent = new Agent({ apiKey: 'unused' });
    agent.initMpp({ secretKey: SECRET });
    agent.initMpp({ secretKey: SECRET, mode: 'push' });

    expect(mockCharge.mock.calls.map(([parameters]) => (parameters as { mode: string }).mode))
      .toEqual(['pull', 'push']);
  });

  it('throws before initMpp and refuses to build a client on demand', async () => {
    const agent = new Agent({ apiKey: 'unused' });
    await expect(agent.mppFetch('http://127.0.0.1:3412/signals/trading')).rejects.toThrow(
      /Call agent\.initMpp\(\) first/,
    );
    expect(mockCreate).not.toHaveBeenCalled();
  });
});

describe('mppFetch', () => {
  beforeEach(() => {
    mockCharge.mockClear();
    mockCreate.mockClear();
    mockClientFetch.mockReset();
  });

  it('returns the paid response, receipt included, without touching the URL', async () => {
    const receipt = Buffer.from(JSON.stringify({
      method: 'stellar',
      reference: '85b0f58bc98dc45ba5a5522c37e60936b7d3c49e8efb7746a3d2f7c3a9cad9a4',
      status: 'success',
    })).toString('base64url');
    mockClientFetch.mockResolvedValue(new Response(JSON.stringify({ signal: 'buy' }), {
      status: 200,
      headers: { 'content-type': 'application/json', 'payment-receipt': receipt },
    }));

    const agent = new Agent({ apiKey: 'unused' });
    agent.initMpp({ secretKey: SECRET, mode: 'pull' });
    const init = { headers: { accept: 'application/json' } };
    const response = await agent.mppFetch('http://127.0.0.1:3412/signals/trading', init);

    // The client's fetch is what handles the 402, signs, and retries: one call.
    expect(mockClientFetch).toHaveBeenCalledTimes(1);
    expect(mockClientFetch).toHaveBeenCalledWith('http://127.0.0.1:3412/signals/trading', init);
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({ signal: 'buy' });

    const header = response.headers.get('payment-receipt');
    expect(header).toBe(receipt);
    expect(JSON.parse(Buffer.from(header!, 'base64url').toString('utf8')).reference)
      .toBe('85b0f58bc98dc45ba5a5522c37e60936b7d3c49e8efb7746a3d2f7c3a9cad9a4');
  });

  it('surfaces a failed settlement as-is instead of throwing or retrying', async () => {
    mockClientFetch.mockResolvedValue(new Response(JSON.stringify({ error: 'PaymentVerificationError' }), {
      status: 402,
    }));

    const agent = new Agent({ apiKey: 'unused' });
    agent.initMpp({ secretKey: SECRET });
    const response = await agent.mppFetch('http://127.0.0.1:3412/signals/trading');

    expect(response.status).toBe(402);
    expect(mockClientFetch).toHaveBeenCalledTimes(1);
  });
});
