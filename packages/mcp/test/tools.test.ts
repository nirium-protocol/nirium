import test from 'node:test';
import assert from 'node:assert/strict';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createNiriumMcpServer, NiriumMcpOptions } from '../src/index.js';

// Mock response creator
function createMockResponse(data: unknown, status = 200) {
    return new Response(JSON.stringify(data), {
        status,
        headers: { 'Content-Type': 'application/json' },
    });
}

// Mock fetch handler simulating Nirium Agent API
const mockAgentApiFetch: typeof fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('/api/tickers')) {
        return createMockResponse({ xlmUsdc: 0.12, sdexSpread: 0.001, baseFee: 100 });
    }
    if (url.includes('/api/loop/status')) {
        return createMockResponse({ running: false, scanCount: 42, uptime: 3600 });
    }
    if (url.includes('/api/loop/start')) {
        return createMockResponse({ started: true, config: init?.body ? JSON.parse(String(init.body)) : {} });
    }
    if (url.includes('/api/loop/stop')) {
        return createMockResponse({ stopped: true });
    }
    if (url.includes('/api/execute-demo')) {
        return createMockResponse({ simulation: true, executed: true });
    }
    if (url.includes('/api/nodes')) {
        return createMockResponse([{ id: 'node-1', status: 'online', network: 'testnet' }]);
    }
    if (url.includes('/api/audit/log')) {
        return createMockResponse({ cid: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' });
    }
    if (url.includes('/api/reporting/summary')) {
        return createMockResponse({ settledPayouts: 10, totalUsdc: '500.00' });
    }
    if (url.includes('/api/treasury/info')) {
        return createMockResponse({ role: 'RebalanceManager', defindexSupported: true });
    }
    if (url.includes('/api/treasury/vault/')) {
        return createMockResponse({ vaultId: 'CVAULT123', assets: ['CUSDC'] });
    }
    if (url.includes('/api/treasury/vaults')) {
        return createMockResponse([{ vaultId: 'CVAULT123' }]);
    }
    if (url.includes('/api/treasury/strategy/')) {
        return createMockResponse({ strategyId: 'CSTRAT123', asset: 'CUSDC' });
    }
    if (url.includes('/api/treasury/deploy')) {
        return createMockResponse({ unsignedXdr: 'AAAA...deploy' });
    }
    if (url.includes('/api/treasury/deposit')) {
        return createMockResponse({ unsignedXdr: 'AAAA...deposit' });
    }
    if (url.includes('/api/treasury/withdraw')) {
        return createMockResponse({ unsignedXdr: 'AAAA...withdraw' });
    }
    if (url.includes('/api/treasury/set-rebalance-manager')) {
        return createMockResponse({ unsignedXdr: 'AAAA...set-rebalance' });
    }
    if (url.includes('/api/treasury/rebalance/execute')) {
        return createMockResponse({ txHash: '1234...hash', status: 'confirmed' });
    }
    if (url.includes('/api/treasury/rebalance')) {
        return createMockResponse({ unsignedXdr: 'AAAA...rebalance' });
    }
    if (url.includes('/api/treasury/submit')) {
        return createMockResponse({ txHash: '5678...hash', status: 'confirmed' });
    }
    if (url.includes('/api/v1/premium/') || url.includes('/api/v1/mpp/')) {
        return createMockResponse({ paidData: true, signals: [{ id: 1, action: 'BUY' }] });
    }

    return createMockResponse({ error: 'Not found' }, 404);
};

// Mock paid fetch handler representing a mock signer / payment facilitator
const mockPaidFetch: typeof fetch = async (input, init) => {
    return createMockResponse({ paid: true, facilitator: 'mock-signer', signals: [{ token: 'USDC' }] });
};

// All 18 registered tools with sample valid arguments for testing
const TOOL_DEFINITIONS: Record<string, { validArgs: Record<string, unknown>; invalidArgs: Record<string, unknown> }> = {
    get_market_state: {
        validArgs: {},
        invalidArgs: { unknownKey: 'extra' }, // schema is empty, should still pass or ignore
    },
    get_loop_status: {
        validArgs: {},
        invalidArgs: {},
    },
    stop_loop: {
        validArgs: {},
        invalidArgs: {},
    },
    get_premium_market: {
        validArgs: {},
        invalidArgs: {},
    },
    get_wallet_info: {
        validArgs: {},
        invalidArgs: {},
    },
    get_nodes: {
        validArgs: {},
        invalidArgs: {},
    },
    anchor_audit_record: {
        validArgs: { hash: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', network: 'testnet' },
        invalidArgs: {}, // missing both hash and record -> returns semantic error
    },
    get_reporting_summary: {
        validArgs: { from: '2026-01-01', to: '2026-02-01', network: 'testnet' },
        invalidArgs: { network: 'unsupported-network-xyz' }, // invalid enum
    },
    check_x402_price: {
        validArgs: { url: 'https://seller.example/free' },
        invalidArgs: { url: 12345 },
    },
    pay_x402_url: {
        validArgs: { url: 'https://seller.example/free' },
        invalidArgs: { url: 12345 },
    },
    get_mpp_market: {
        validArgs: {},
        invalidArgs: {},
    },
    get_treasury_info: {
        validArgs: {},
        invalidArgs: {},
    },
    get_treasury_vault: {
        validArgs: { vaultId: 'CVAULT123456789', holder: 'GABC123' },
        invalidArgs: { vaultId: 12345 }, // invalid type
    },
    get_treasury_vaults: {
        validArgs: { manager: 'GABC123' },
        invalidArgs: { manager: 12345 }, // invalid type
    },
    get_treasury_strategy_asset: {
        validArgs: { strategyId: 'CSTRAT123456789' },
        invalidArgs: { strategyId: 12345 }, // invalid type
    },
    withdraw_from_treasury_vault: {
        validArgs: { vault: 'CVAULT123', from: 'GFROM123', shares: '500' },
        invalidArgs: { vault: 12345 }, // invalid type
    },
    set_treasury_rebalance_manager: {
        validArgs: { vault: 'CVAULT123', manager: 'GMANAGER123', rebalanceManager: 'GNEWREBALANCE123' },
        invalidArgs: { vault: 'CVAULT123' }, // missing manager & rebalanceManager
    },
    submit_treasury_tx: {
        validArgs: { xdr: 'AAAA...signedXdr' },
        invalidArgs: { xdr: 99999 }, // invalid type
    },
};

test('Nirium MCP Server: verifies tool registry completeness', () => {
    const server = createNiriumMcpServer({ treasury: true, fetchFn: mockAgentApiFetch });
    const tools = (server as any)._registeredTools;

    const registeredNames = Object.keys(tools);
    assert.equal(registeredNames.length, 18, `Expected exactly 18 tools, found ${registeredNames.length}`);

    const expectedNames = Object.keys(TOOL_DEFINITIONS);
    for (const name of expectedNames) {
        assert.ok(tools[name], `Tool ${name} must be registered on server`);
        assert.ok(tools[name].description, `Tool ${name} must have a non-empty description`);
        assert.ok(typeof tools[name].handler === 'function', `Tool ${name} must have an executable handler`);
    }
});

test('Nirium MCP Server: checks input schema validation for every tool', () => {
    const server = createNiriumMcpServer({ treasury: true, fetchFn: mockAgentApiFetch });
    const tools = (server as any)._registeredTools;

    for (const [toolName, def] of Object.entries(TOOL_DEFINITIONS)) {
        const tool = tools[toolName];
        assert.ok(tool, `Tool ${toolName} not found`);

        const schema = tool.inputSchema;
        assert.ok(schema, `Tool ${toolName} has no inputSchema`);

        // Validate valid arguments pass schema validation
        const validParsed = schema.safeParse(def.validArgs);
        assert.ok(validParsed.success, `Tool ${toolName} schema rejected valid args: ${JSON.stringify(validParsed.error?.format())}`);

        // If defined, test schema rejects invalid arguments
        if (Object.keys(def.invalidArgs).length > 0 && toolName !== 'get_market_state' && toolName !== 'anchor_audit_record') {
            const invalidParsed = schema.safeParse(def.invalidArgs);
            assert.equal(invalidParsed.success, false, `Tool ${toolName} schema unexpectedly accepted invalid args`);
        }
    }
});

test('Nirium MCP Server: calls every tool handler with valid input and verifies result shape', async () => {
    const server = createNiriumMcpServer({
        treasury: true,
        resolveHost: async () => ['93.184.216.34'],
        pay: { maxPerPayment: '0.05', maxPerDay: '1' },
        paySigner: { createPaymentPayload: async () => { throw new Error('nothing to sign here'); } },
        fetchFn: mockAgentApiFetch,
        paidFetch: mockPaidFetch,
        mppFetch: mockPaidFetch,
        niriumApiKey: 'test-api-key',
    });
    const tools = (server as any)._registeredTools;

    for (const [toolName, def] of Object.entries(TOOL_DEFINITIONS)) {
        const tool = tools[toolName];
        const res = await tool.handler(def.validArgs, {});

        // Result shape assertions
        assert.ok(res, `Tool ${toolName} returned null or undefined`);
        assert.ok(Array.isArray(res.content), `Tool ${toolName} content must be an array`);
        assert.ok(res.content.length >= 1, `Tool ${toolName} content array must have at least 1 element`);
        assert.equal(res.content[0].type, 'text', `Tool ${toolName} content[0].type must be 'text'`);
        assert.ok(typeof res.content[0].text === 'string' && res.content[0].text.length > 0, `Tool ${toolName} text must be a non-empty string`);
        assert.notEqual(res.isError, true, `Tool ${toolName} unexpectedly returned isError=true for valid input: ${res.content[0].text}`);
    }
});

test('Nirium MCP Server: calls tools with invalid input and checks clear error instead of throwing', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createNiriumMcpServer({
        treasury: true,
        fetchFn: mockAgentApiFetch,
        paidFetch: mockPaidFetch,
        mppFetch: mockPaidFetch,
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    // 1. Invalid argument type
    const invalidTypeRes = await client.callTool({
        name: 'get_treasury_vault',
        arguments: { vaultId: 12345 },
    });
    assert.equal(invalidTypeRes.isError, true, 'get_treasury_vault must return isError=true on invalid argument type');
    assert.ok(String(invalidTypeRes.content[0].text).includes('Invalid arguments'), 'Must return clear validation error');

    // 2. Missing required fields in set_treasury_rebalance_manager
    const missingFieldsRes = await client.callTool({
        name: 'set_treasury_rebalance_manager',
        arguments: { vault: 'CVAULT123' },
    });
    assert.equal(missingFieldsRes.isError, true, 'set_treasury_rebalance_manager must return isError=true on missing required fields');

    // 3. Invalid enum in get_reporting_summary
    const invalidEnumRes = await client.callTool({
        name: 'get_reporting_summary',
        arguments: { network: 'not-a-valid-network' },
    });
    assert.equal(invalidEnumRes.isError, true, 'get_reporting_summary must return isError=true on invalid network enum');

    // 4. Semantic error in anchor_audit_record (neither hash nor record provided)
    const emptyAnchorRes = await client.callTool({
        name: 'anchor_audit_record',
        arguments: {},
    });
    assert.equal(emptyAnchorRes.isError, true, 'anchor_audit_record must return isError=true when both hash and record are missing');
    assert.ok(String(emptyAnchorRes.content[0].text).includes('Provide `hash`'), 'Must provide clear guidance on missing fields');

    await client.close();
});

test('Nirium MCP Server: tools behind closed node routes are not registered', async () => {
    // The node answers 410 for these since Treasury was discontinued (30 Nov 2026).
    const closed = [
        'start_loop', 'execute_demo', 'get_premium_signals', 'execute_paid_strategy', 'get_mpp_signals',
        'deploy_treasury_vault', 'deposit_to_treasury_vault', 'build_treasury_rebalance', 'execute_treasury_rebalance',
    ];
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createNiriumMcpServer({ treasury: true, fetchFn: mockAgentApiFetch });
    const client = new Client({ name: 'test-client', version: '1.0.0' });
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const names = (await client.listTools()).tools.map((t) => t.name);
    for (const name of closed) assert.ok(!names.includes(name), `${name} must not be registered`);

    await client.close();
});

test('Nirium MCP Server: paid tools refuse when wallet/RPC is unset (zero keys)', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    // Default server with zero keys/secrets
    const server = createNiriumMcpServer({ treasury: true, fetchFn: mockAgentApiFetch, stellarKey: '', rpcUrl: '' });
    const client = new Client({ name: 'test-client', version: '1.0.0' });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const paidTools = [
        'get_premium_market',
        'get_mpp_market',
    ];

    for (const toolName of paidTools) {
        const res = await client.callTool({
            name: toolName,
            arguments: TOOL_DEFINITIONS[toolName].validArgs,
        });

        assert.equal(res.isError, true, `Paid tool ${toolName} must return isError=true when wallet is unset`);
        assert.ok(
            String(res.content[0].text).includes('Payment tools unavailable'),
            `Paid tool ${toolName} must return clear unavailable message, got: ${res.content[0].text}`,
        );
    }

    await client.close();
});

test('Nirium MCP Server: paid tools refuse when STELLAR_SECRET_KEY is invalid (signer error handling)', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    // Server with invalid key that causes signer creation to throw
    const server = createNiriumMcpServer({
        treasury: true,
        fetchFn: mockAgentApiFetch,
        stellarKey: 'S_INVALID_KEY_NOT_ED25519',
        rpcUrl: 'https://soroban-testnet.stellar.org',
    });
    const client = new Client({ name: 'test-client', version: '1.0.0' });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const res = await client.callTool({
        name: 'get_premium_market',
        arguments: {},
    });

    assert.equal(res.isError, true, 'Paid tool must return isError=true when secret key is invalid');
    assert.ok(
        String(res.content[0].text).includes('Failed to initialize x402 signer'),
        `Expected error mentioning failed signer initialization, got: ${res.content[0].text}`,
    );

    await client.close();
});

test('Nirium MCP Server: end-to-end client lists all 18 tools over InMemoryTransport', async () => {
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const server = createNiriumMcpServer({ treasury: true, fetchFn: mockAgentApiFetch });
    const client = new Client({ name: 'test-client', version: '1.0.0' });

    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

    const result = await client.listTools();
    assert.equal(result.tools.length, 18, `Expected 18 tools listed, got ${result.tools.length}`);

    // Verify wallet info tool response format
    const walletInfoRes = await client.callTool({ name: 'get_wallet_info', arguments: {} });
    assert.equal(walletInfoRes.isError, undefined);
    const walletData = JSON.parse(walletInfoRes.content[0].text as string);
    assert.equal(walletData.freeTools.length, 10);
    assert.equal(walletData.authenticatedTools.length, 4);
    assert.equal(walletData.paidToolsX402.length, 2);
    assert.equal(walletData.paidToolsMpp.length, 1);

    await client.close();
});

const TREASURY_TOOLS = Object.keys(TOOL_DEFINITIONS).filter((n) => n.includes('treasury'));

test('Nirium MCP Server: treasury tools are off by default (11 tools)', async () => {
    assert.equal(TREASURY_TOOLS.length, 7);
    const prev = process.env.NIRIUM_MCP_TREASURY;
    delete process.env.NIRIUM_MCP_TREASURY;
    try {
        const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
        const server = createNiriumMcpServer({ fetchFn: mockAgentApiFetch });
        const client = new Client({ name: 'test-client', version: '1.0.0' });
        await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);

        const names = (await client.listTools()).tools.map((t) => t.name);
        assert.equal(names.length, 11, `Expected 11 tools without treasury, got ${names.length}`);
        for (const t of TREASURY_TOOLS) assert.ok(!names.includes(t), `${t} must not load by default`);

        const wallet = JSON.parse((await client.callTool({ name: 'get_wallet_info', arguments: {} })).content[0].text as string);
        assert.equal(wallet.freeTools.length, 6);
        assert.equal(wallet.authenticatedTools.length, 1);
        assert.match(wallet.treasuryTools, /^off/);
        await client.close();
    } finally {
        if (prev !== undefined) process.env.NIRIUM_MCP_TREASURY = prev;
    }
});

test('Nirium MCP Server: NIRIUM_MCP_TREASURY=1 turns treasury tools on, on testnet only', () => {
    const prev = process.env.NIRIUM_MCP_TREASURY;
    process.env.NIRIUM_MCP_TREASURY = '1';
    try {
        const testnet = Object.keys((createNiriumMcpServer({ fetchFn: mockAgentApiFetch }) as any)._registeredTools);
        assert.equal(testnet.length, 18);

        const mainnet = Object.keys((createNiriumMcpServer({ fetchFn: mockAgentApiFetch, isMainnet: true }) as any)._registeredTools);
        assert.equal(mainnet.length, 11, 'treasury tools must never load on mainnet');

        const optionWins = Object.keys((createNiriumMcpServer({ fetchFn: mockAgentApiFetch, isMainnet: true, treasury: true }) as any)._registeredTools);
        assert.equal(optionWins.length, 11, 'treasury: true must not override mainnet');
    } finally {
        if (prev === undefined) delete process.env.NIRIUM_MCP_TREASURY; else process.env.NIRIUM_MCP_TREASURY = prev;
    }
});
