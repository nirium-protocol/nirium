// SPDX-License-Identifier: Apache-2.0
// The client config: the key comes from the environment, the caps and the version match the guide.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { HOST, MAX_PER_DAY, MAX_PER_PAYMENT, mcpEnv, NIRIUM_MCP_VERSION } from '../src/config.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const read = (f: string) => readFileSync(join(root, f), 'utf8');
const mcpJson = JSON.parse(read('.mcp.json'));
const server = mcpJson.mcpServers.nirium;

test('the key is read from the environment, never written in the config', () => {
    assert.equal(server.env.STELLAR_SECRET_KEY, '${STELLAR_SECRET_KEY}');
});

test('the config sets the same caps, host and network as the check script', () => {
    const { STELLAR_SECRET_KEY: _key, ...rest } = mcpEnv('unused');
    const { STELLAR_SECRET_KEY: _ref, ...configured } = server.env;
    assert.deepEqual(configured, rest);
    assert.equal(configured.NIRIUM_PAY_MAX_PER_PAYMENT, MAX_PER_PAYMENT);
    assert.equal(configured.NIRIUM_PAY_MAX_PER_DAY, MAX_PER_DAY);
    assert.equal(configured.NIRIUM_PAY_ALLOWED_HOSTS, HOST);
    assert.equal(configured.STELLAR_NETWORK, 'testnet');
});

test('the config, package.json, the installed package and the README name one nirium-mcp version', () => {
    const require = createRequire(import.meta.url);
    assert.deepEqual(server.args, ['-y', `nirium-mcp@${NIRIUM_MCP_VERSION}`]);
    assert.equal(JSON.parse(read('package.json')).dependencies['nirium-mcp'], NIRIUM_MCP_VERSION);
    assert.equal(require('nirium-mcp/package.json').version, NIRIUM_MCP_VERSION);
    assert.match(read('README.md'), new RegExp(`nirium-mcp@${NIRIUM_MCP_VERSION.replace(/\./g, '\\.')}`));
});

test('no file of this example holds a Stellar secret key', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
            if (['node_modules', '.env'].includes(name)) continue;
            const p = join(dir, name);
            if (statSync(p).isDirectory()) walk(p); else files.push(p);
        }
    };
    walk(root);
    for (const f of files) assert.doesNotMatch(readFileSync(f, 'utf8'), /\bS[A-Z2-7]{55}\b/, f);
});
