#!/usr/bin/env node

// ═══════════════════════════════════════════════════════════════
// nirium-cli — receipts and x402 payments from the terminal
// ═══════════════════════════════════════════════════════════════
//
// Everything below is one flat file on purpose, not a build artifact:
// "files" in package.json ships bin/ and text files only, so any command
// implemented in a separate compiled module never reaches npm unless
// dist/ is added to that list too. Inlining avoids depending on a build
// step existing at publish time at all.

import { Command, Option } from 'commander';
import fs from 'fs';
import path from 'path';
import os from 'os';
import crypto from 'crypto';
import readline from 'readline';
import { execSync } from 'child_process';
import { fileURLToPath } from 'url';
import express from 'express';
import { Agent as NiriumAgent, x402Serve } from 'nirium';
import { Keypair, StrKey, Horizon, TransactionBuilder, Operation, Networks } from '@stellar/stellar-sdk';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

function readCliVersion() {
    try {
        const pkgPath = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'package.json');
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (typeof pkg.version === 'string' && pkg.version.length > 0) return pkg.version;
    } catch {
        // bin/nirium.js ships next to package.json. A missing file must not crash doctor.
    }
    return '0.0.0';
}

const doctorUserAgent = `nirium-doctor/${readCliVersion()}`;

const program = new Command();

program
    .name('nirium')
    .description('Anchor and verify receipts, pay or serve an x402 API on Stellar, check an agent and export reports')
    .version(readCliVersion());

// --- COMMAND: create bot ---
program
    .command('create')
    .argument('<type>', 'What to create: x402 (a server that charges) or bot (a listener for a server that speaks /ws/signals; the hosted feed closed on 1 Dec 2026)')
    .option('-n, --name <name>', 'Name of the project', 'nirium-bot-v1')
    .option('-t, --template <template>', 'Language template (ts, py) — bot only', 'ts')
    .description('Scaffold a new Nirium project')
    .action(async (type, options) => {
        if (type !== 'bot' && type !== 'x402') {
            console.error('❌ Error: type must be "x402" (charge for your API) or "bot" (listen to a /ws/signals server).');
            process.exit(1);
        }

        const targetDir = path.join(process.cwd(), options.name);

        if (fs.existsSync(targetDir)) {
            console.error(`❌ Error: Directory ${options.name} already exists.`);
            process.exit(1);
        }

        console.log(type === 'x402'
            ? `\n💸 [Scaffold] Creating x402 paid API: ${options.name}...`
            : `\n🧬 [Scaffold] Creating ${options.template === 'ts' ? 'TypeScript' : 'Python'} bot: ${options.name}...`);

        fs.mkdirSync(targetDir, { recursive: true });

        if (type === 'x402') {
            scaffoldX402(targetDir, options.name);
        } else if (options.template === 'ts') {
            scaffoldTS(targetDir, options.name);
        } else {
            scaffoldPY(targetDir, options.name);
        }

        console.log(`\n✅ Project initialized in ./${options.name}`);
        if (type === 'bot') {
            console.log('\n⚠️  Nirium\'s hosted signal feed closed on 1 Dec 2026. Set NIRIUM_API_URL in .env to a server that speaks /ws/signals.');
        }
        console.log(`\n🚀 Get started:`);
        console.log(`   cd ${options.name}`);
        if (options.template === 'ts') {
            console.log(`   npm install`);
            console.log(`   npm run dev`);
        } else {
            console.log(`   python -m venv venv`);
            console.log(`   source venv/bin/activate`);
            console.log(`   pip install -r requirements.txt`);
            console.log(`   python main.py`);
        }
    });

// --- COMMAND: status ---
program
    .command('status')
    .description('Check agent connection status')
    .option('-u, --url <url>', 'Agent URL', 'https://nirium-agent.fly.dev')
    .option('--json', 'Output the raw /health fields plus ok, as JSON')
    .option('--timeout <ms>', 'Give up after this many milliseconds', '5000')
    .action(async (options) => {
        const timeoutMs = Number(options.timeout);
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            const msg = `Invalid --timeout '${options.timeout}': must be a positive number of milliseconds.`;
            if (options.json) {
                console.log(JSON.stringify({ ok: false, error: msg }));
                process.exit(1);
            }
            console.error(`❌ Error: ${msg}`);
            process.exit(1);
        }

        let response;
        try {
            response = await fetch(`${options.url}/health`, { signal: AbortSignal.timeout(timeoutMs) });
        } catch (err) {
            const networkError = (err?.name === 'TimeoutError' || err?.name === 'AbortError')
                ? `Timed out after ${timeoutMs}ms waiting for ${options.url}/health`
                : `Agent unreachable at ${options.url}`;
            if (options.json) {
                console.log(JSON.stringify({ ok: false, error: networkError }, null, 2));
                process.exit(1);
            }
            console.log(`🔴 ${networkError}`);
            process.exit(1);
        }

        // A non-2xx body can still carry JSON worth showing; an unreadable
        // body is not the same failure as being unreachable, so it is its
        // own `data: null` instead of falling into the catch above.
        let data = null;
        try {
            data = await response.json();
        } catch { /* empty or non-JSON body */ }

        if (options.json) {
            console.log(JSON.stringify({ ...(data || {}), ok: response.ok }, null, 2));
            if (!response.ok) process.exit(1);
            return;
        }

        if (response.ok) {
            console.log('🟢 Agent is operational');
            if (data?.service) {
                console.log(`   Service: ${data.service}`);
            }
            if (data?.version !== undefined && data.version !== null) {
                console.log(`   Version: ${data.version}`);
            }
            if (data?.network !== undefined && data.network !== null) {
                console.log(`   Network: ${data.network}`);
            }
            if (data?.uptime !== undefined && data.uptime !== null) {
                console.log(`   Uptime:  ${data.uptime}s`);
            }
        } else {
            console.log('🔴 Agent returned error:', response.status);
            process.exit(1);
        }
    });

// Tried in order when no --gateway is given. ipfs.io and dweb.link answer 429
// for healthy CIDs under load (#185), and Pinata serves our pins but often
// takes 5-7s, so a dedicated gateway goes first. Same chain as the
// verify-audit-cid Action (#259), plus Pinata.
const DEFAULT_GATEWAYS = [
    'https://nirium.myfilebase.com',
    'https://gateway.pinata.cloud',
    'https://ipfs.io',
    'https://dweb.link',
];

// --- COMMAND: verify ---
program
    .command('verify')
    .argument('<cid>', 'IPFS Content Identifier (CID) of the audit document')
    .option('-g, --gateway <url>', 'IPFS gateway URL - repeatable, tried in order as fallbacks (default: Filebase, Pinata, ipfs.io, dweb.link)', (val, prev) => [...(prev || []), val], [])
    .option('--retries <n>', 'Retries per gateway on a 404 (content may not be propagated yet), with backoff', '2')
    .option('--timeout <ms>', 'Per-request timeout in milliseconds', '8000')
    .option('--json', 'Output result as JSON')
    .option('--hash <hex>', 'Expected sha-256 of the evidence (hex, optional sha-256: prefix), for hash-only anchors')
    .option('--evidence <file>', 'Original evidence file; its sha-256 is compared with the anchored hash')
    .option('--allow-unsigned', 'Accept a document with no agent signature on its hash alone (integrity only: it does not say which key declared it)')
    .option('--require-signature', 'Default since 4.0.0 (kept so existing scripts keep working): fail unless the document carries a valid agent signature')
    .option('--require-pq', 'Fail unless the document carries a valid post-quantum signature (pq, ML-DSA-65) whose key is the first one the signer registered on their own account, before the anchor')
    .option('--seller-receipt <file>', "The seller's signed x402 receipt (JSON), to check it against the digest in the record")
    .option('--response-body <file>', 'The response body you received, to check it against the digest in the record')
    .option('--horizon <url>', 'Horizon used to look up the post-quantum key registration (default: from the document network)')
    .description('Independently verify IPFS audit document content hash, agent ed25519 signature and, when present, its post-quantum (ML-DSA-65) signature')
    .action(async (cid, options) => {
        let expectedHash, sellerReceipt, responseBody;
        try {
            if (options.hash && options.evidence) throw new Error('Use either --hash or --evidence, not both');
            if (options.hash) expectedHash = normalizeHashInput(options.hash);
            if (options.evidence) expectedHash = crypto.createHash('sha256').update(fs.readFileSync(options.evidence)).digest('hex');
            if (options.sellerReceipt) {
                try { sellerReceipt = parseStrictJson(fs.readFileSync(options.sellerReceipt, 'utf8')); } catch (err) { throw new Error(`--seller-receipt: ${err.message}`); }
            }
            if (options.responseBody) responseBody = new Uint8Array(fs.readFileSync(options.responseBody));
        } catch (err) {
            console.error(`❌ ${printable(err.message)}`);
            process.exit(1);
        }

        const retries = Number(options.retries);
        const timeoutMs = Number(options.timeout);
        if (!Number.isInteger(retries) || retries < 0) {
            console.error(`❌ Error: Invalid --retries '${options.retries}': must be a non-negative integer.`);
            process.exit(1);
        }
        if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
            console.error(`❌ Error: Invalid --timeout '${options.timeout}': must be a positive number of milliseconds.`);
            process.exit(1);
        }

        const gateways = options.gateway.length > 0 ? options.gateway : DEFAULT_GATEWAYS;
        if (options.allowUnsigned && options.requireSignature) {
            console.error('❌ Use either --allow-unsigned or --require-signature, not both');
            process.exit(1);
        }
        const result = await fetchAndVerifyCid(cid, gateways, globalThis.fetch, { expectedHash, requireSignature: !options.allowUnsigned, retries, timeoutMs, requirePq: !!options.requirePq, horizonUrl: options.horizon, sellerReceipt, responseBody });
        if (options.json) {
            // Same JSON value: only how the invisible characters inside its strings are written changes.
            console.log(JSON.stringify(result, null, 2).split('\n').map((l) => printable(l)).join('\n'));
        } else {
            console.log(formatVerifyOutput(result));
        }
        if (!result.ok) {
            process.exit(1);
        }
    });

// --- COMMAND: anchor ---
program
    .command('anchor')
    .description('Anchor a sha-256 hash (or a small JSON record) to IPFS via an Audit Trail node')
    .option('--file <path>', 'Anchor the sha-256 of this file - the file itself is never uploaded')
    .option('--hash <hex>', 'sha-256 hex of your evidence (64 chars, optional sha-256: prefix)')
    .option('--record <json>', 'Small JSON object (max 8KB) to anchor verbatim, e.g. \'{"order":"A-12"}\'. Put what the payment or action was for here: only the record is covered by its hash and by --sign')
    .option('--tx <hash>', 'Transaction hash to associate with this anchor. Node metadata: not covered by the hash or by --sign')
    .option('--tag <tag>', 'Free-form label for this anchor. Node metadata: not covered by the hash or by --sign')
    .option('--sign', 'Attach an ed25519 attestation of which key produced this anchor (signs the record or hash, not --tx or --tag)')
    .option('--key-env <VAR>', 'Environment variable holding the Stellar secret key to sign with (--sign only; default: the config store\'s secretKey)')
    .option('--pq', 'Also sign with your post-quantum key (ML-DSA-65, from `nirium pq keygen`), over the same statement as --sign. Needs --sign')
    .option('--pq-seed-env <VAR>', 'Environment variable holding the ML-DSA-65 seed (64 hex chars) to sign with. Implies --pq (default: the config store\'s pqSeed)')
    .option('-u, --url <url>', 'Agent URL', 'https://nirium-agent.fly.dev')
    .option('--save <file>', 'Save your own copy of the anchored document; its bytes give back the same CID if IPFS ever loses it')
    .option('--json', 'Output result as JSON')
    .action(async (options) => {
        await executeAnchorCommand(options);
    });

// --- COMMAND: pq ---
const pqCommand = program
    .command('pq')
    .description('Post-quantum (ML-DSA-65) key for your receipts: create it, show its id, register it on your own Stellar account');

pqCommand
    .command('keygen')
    .description('Create an ML-DSA-65 key and keep its seed in ~/.niriumrc.json (pqSeed). The seed is never printed')
    .option('--force', 'Replace an existing pqSeed. Only the first key your account registers counts, so replacing a key that was already registered loses it for good')
    .option('--json', 'Output result as JSON')
    .action(async (options) => {
        await executePqKeygenCommand(options);
    });

pqCommand
    .command('id')
    .description('Print the key id (sha-256 of the ML-DSA-65 public key) of your key: the value `nirium pq register` writes on your account')
    .option('--pq-seed-env <VAR>', 'Environment variable holding the ML-DSA-65 seed (default: the config store\'s pqSeed)')
    .option('--json', 'Output result as JSON')
    .action(async (options) => {
        await executePqIdCommand(options);
    });

pqCommand
    .command('register')
    .description('Register your post-quantum key on your own Stellar account (manage_data nirium-pq-v1 = key id). Once: only the first key an account registers counts')
    .addOption(new Option('-n, --network <network>', 'Stellar network').choices(['stellar:testnet', 'stellar:pubnet']).default('stellar:testnet'))
    .option('--key-env <VAR>', 'Environment variable holding the Stellar secret key of the account (default: the config store\'s secretKey)')
    .option('--pq-seed-env <VAR>', 'Environment variable holding the ML-DSA-65 seed (default: the config store\'s pqSeed)')
    .option('--horizon <url>', 'Horizon URL (default: from --network)')
    .option('--fee <stroops>', 'Maximum fee for the transaction, in stroops', '1000')
    .option('--yes-mainnet', 'Required with stellar:pubnet: the transaction is real and locks one base reserve of your own XLM until the entry is removed')
    .option('--json', 'Output result as JSON')
    .action(async (options) => {
        await executePqRegisterCommand(options);
    });

// --- COMMAND: cid ---
program
    .command('cid')
    .argument('<file>', 'A saved receipt (from `nirium anchor --save`) or any file up to 256 KiB')
    .option('--expect <cid>', 'Exit non-zero unless the file gives back this CID')
    .option('--json', 'Output result as JSON')
    .description('Recompute a file\'s IPFS CID (CIDv0) locally, no IPFS node needed: proves a saved copy is the original')
    .action((file, options) => {
        executeCidCommand(file, options);
    });

// --- COMMAND: doctor ---
program
    .command('doctor')
    .description('CLI preflight diagnostics for x402 misconfiguration (the MPP check only validates config), or a remote seller with --seller')
    .option('-n, --network <network>', 'Stellar network: testnet or pubnet', 'testnet')
    .option('-c, --config <path>', 'Path to environment or config file')
    .option('--seller <url>', 'Validate a remote x402 seller at this URL without paying')
    .option('--json', 'Output results as JSON for CI integration')
    .action(async (options) => {
        const report = options.seller
            ? await runDoctorSeller(options.seller)
            : await runDoctorDiagnostics(options);
        if (options.json) {
            console.log(JSON.stringify(report, null, 2));
        } else {
            console.log(formatDoctorOutput(report));
        }
        if (!report.ok) {
            process.exit(1);
        }
    });

// --- COMMAND: pay ---
program
    .command('pay')
    .description('💳 Pay an x402-protected endpoint straight from the terminal with Stellar auth entry signing')
    .argument('<url>', 'URL of the x402-protected endpoint')
    .option('--max-amount <usd>', 'Refuse to pay more than this, e.g. 5 or $0.50 (default: no cap beyond the SDK default)')
    .option('-n, --network <network>', 'CAIP-2 network ID (stellar:testnet or stellar:pubnet)', 'stellar:testnet')
    .option('-c, --config <path>', 'Custom path to configuration file or .env')
    .option('--json', 'Output execution result as JSON')
    .action(async (url, options) => {
        await executePayCommand(url, options);
    });

// --- COMMAND: serve ---
program
    .command('serve')
    .description('🚀 Spin up a local x402-protected demo HTTP server to test payments against')
    .option('-p, --price <price>', 'Price for access (e.g. $0.02)', '$0.02')
    .option('-P, --pay-to <address>', 'Stellar public key (G...) to receive payments')
    .option('--port <port>', 'Port number to listen on', '3000')
    .option('-n, --network <network>', 'CAIP-2 network ID (stellar:testnet or stellar:pubnet)', 'stellar:testnet')
    .option('-r, --route <route>', 'Route path to protect', '/api/v1/data')
    // Kept only to refuse it with a clear message: commander's own
    // "unknown option" would not tell the user the key is now exposed.
    .addOption(new Option('-k, --api-key <key>').hideHelp())
    .option('-c, --config <path>', 'Custom path to config file')
    .action(async (options) => {
        await executeServeCommand(options);
    });

// --- COMMAND: config ---
program
    .command('config')
    .description('⚙️ Manage local CLI configuration store (~/.niriumrc.json)')
    .argument('[action]', 'Action to perform: set, get, list, or delete', 'list')
    .argument('[key]', 'Configuration key name')
    .argument('[value]', 'Value to set for the configuration key')
    .action(async (action, key, value) => {
        await executeConfigCommand(action, key, value);
    });

// --- COMMAND: report ---
const reportCommand = program
    .command('report')
    .description('📊 Institutional-format summaries and exports from the Reporting node - not certified regulatory reporting');

reportCommand
    .command('summary')
    .description('Aggregate payroll, payments, and anchors for a period')
    .option('--from <date>', 'ISO date, start of period (default: set by the node, currently 2026-01-01)')
    .option('--to <date>', 'ISO date, end of period')
    .option('--network <network>', 'testnet or mainnet (default: all)')
    .option('--check', 'Download the exports for the same period and fail unless they add up to the summary')
    .option('-u, --url <url>', 'Agent URL', 'https://nirium-agent.fly.dev')
    .option('--json', 'Output as JSON')
    .action(async (options) => {
        await executeReportSummaryCommand(options);
    });

reportCommand
    .command('export')
    .argument('<type>', 'anchors, payments, or payroll')
    .description('Export rows for a period - "export anchors" prints when and on which network each anchor was made (no CIDs: a CID belongs to whoever anchored it)')
    .option('--from <date>', 'ISO date, start of period (default: set by the node, currently 2026-01-01)')
    .option('--to <date>', 'ISO date, end of period')
    .option('--limit <n>', 'Max rows (server caps at 1000)')
    .option('--network <network>', 'testnet or mainnet (default: all)')
    .option('--csv <file>', 'Write the CSV export to this file instead of printing rows')
    .option('-u, --url <url>', 'Agent URL', 'https://nirium-agent.fly.dev')
    .option('--json', 'Output the full JSON response instead of one row per line')
    .action(async (type, options) => {
        await executeReportExportCommand(type, options);
    });

// A server that charges: start it, call it with any x402 client, and the USDC
// settles on Stellar before the response leaves.
function scaffoldX402(dir, name) {
    const pkgJson = {
        name,
        version: '0.1.0',
        private: true,
        type: 'module',
        scripts: { dev: 'tsx watch src/server.ts', build: 'tsc' },
        dependencies: {
            nirium: '^0.25.1',
            express: '^5.1.0',
            '@x402/express': '^2.17.0',
            '@x402/core': '^2.17.0',
            '@x402/stellar': '^2.17.0',
            tsx: '^4.19.0',
            typescript: '^5.7.0',
            dotenv: '^16.4.5',
        },
        devDependencies: { '@types/node': '^20.19.0', '@types/express': '^5.0.0' },
    };
    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkgJson, null, 2));

    fs.mkdirSync(path.join(dir, 'src'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'src', 'server.ts'), `
import express from 'express';
import { x402Serve } from 'nirium';
import 'dotenv/config';

const app = express();
const port = Number(process.env.PORT || 3000);

// Behind a proxy that ends TLS (Fly, Railway, Render, nginx), this makes the 402 say https.
app.set('trust proxy', 1);

// Only needed if a browser will pay: without these headers it cannot read the 402 or send the payment.
app.use((req, res, next) => {
  res.set({
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'Content-Type, PAYMENT-SIGNATURE',
    'Access-Control-Expose-Headers': 'PAYMENT-REQUIRED, PAYMENT-RESPONSE',
  });
  if (req.method === 'OPTIONS') return void res.sendStatus(204);
  next();
});

// Everything listed in \`routes\` charges before it answers. No payment, and your handler never runs.
app.use('/premium', x402Serve({
  payTo: process.env.STELLAR_PAY_TO!,            // your G... account
  facilitatorApiKey: process.env.X402_FACILITATOR_API_KEY!,
  network: (process.env.STELLAR_NETWORK === 'mainnet' ? 'stellar:pubnet' : 'stellar:testnet'),
  routes: {
    'GET /report': { price: '$0.02', description: 'Example report' },
  },
}));

// Replace this with what you sell.
app.get('/premium/report', (_req, res) => {
  res.json({ title: 'Example report', rows: [{ item: 'A', count: 3 }, { item: 'B', count: 5 }] });
});

app.listen(port, () => console.log(\`Charging at http://localhost:\${port}/premium/report\`));
`.trimStart());

    fs.writeFileSync(path.join(dir, '.env'),
        'STELLAR_PAY_TO=\n'
        + '# Free, and one per network. A mainnet key returns 401 on testnet:\n'
        + '#   testnet  https://channels.openzeppelin.com/testnet/gen\n'
        + '#   mainnet  https://channels.openzeppelin.com/gen\n'
        + 'X402_FACILITATOR_API_KEY=\n'
        + 'STELLAR_NETWORK=testnet\n');
    fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules\ndist\n.env\n');

    fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({
        compilerOptions: {
            target: 'ES2022', module: 'ESNext', moduleResolution: 'bundler',
            strict: true, esModuleInterop: true, skipLibCheck: true, outDir: 'dist',
        },
        include: ['src'],
    }, null, 2));
}

function scaffoldTS(dir, name) {
    const pkgJson = {
        name,
        version: '0.1.0',
        private: true,
        scripts: {
            "dev": "tsx watch src/index.ts",
            "build": "tsc"
        },
        dependencies: {
            "nirium": "^0.25.1",
            "tsx": "^4.19.0",
            "typescript": "^5.7.0",
            "dotenv": "^16.4.5"
        },
        devDependencies: {
            "@types/node": "^20.19.0"
        }
    };

    fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkgJson, null, 2));
    fs.mkdirSync(path.join(dir, 'src'));

    const indexSrc = `
import { Agent } from 'nirium';
import 'dotenv/config';

const agent = new Agent({
  baseUrl: process.env.NIRIUM_API_URL || 'http://localhost:3002',
  apiKey: process.env.NIRIUM_API_KEY
});

agent.subscribe((signal) => {
  console.log('🧬 [Signal Received]:', signal.signal_type, signal.pair);
  // Logic to execute on signals...
});

console.log('✅ Listening for signals...');
`;
    fs.writeFileSync(path.join(dir, 'src', 'index.ts'), indexSrc);
    fs.writeFileSync(path.join(dir, '.env'), '# A server that speaks /ws/signals. Nirium\'s hosted feed closed on 1 Dec 2026.\nNIRIUM_API_URL=http://localhost:3002\nNIRIUM_API_KEY=');
    fs.writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({
        compilerOptions: {
            target: "es2022",
            module: "nodenext",
            strict: true,
            esModuleInterop: true,
            skipLibCheck: true
        }
    }, null, 2));
}

function scaffoldPY(dir, name) {
    const reqs = "nirium>=0.9.0\npython-dotenv>=1.0.0";
    fs.writeFileSync(path.join(dir, 'requirements.txt'), reqs);

    const mainSrc = `
import asyncio
import os
from nirium import Agent
from dotenv import load_dotenv

load_dotenv()

async def main():
    agent = Agent(
        api_url=os.getenv("NIRIUM_API_URL", "http://localhost:3002"),
        api_key=os.getenv("NIRIUM_API_KEY")
    )

    @agent.on("signal")
    async def handle_signal(signal):
        print(f"🧬 [Signal]: {signal['signal_type']} on {signal['pair']}")

    @agent.on("connected")
    async def on_connect(data):
        print("✅ Connected")

    await agent.subscribe()

if __name__ == "__main__":
    asyncio.run(main())
`;
    fs.writeFileSync(path.join(dir, 'main.py'), mainSrc);
    fs.writeFileSync(path.join(dir, '.env'), '# A server that speaks /ws/signals. Nirium\'s hosted feed closed on 1 Dec 2026.\nNIRIUM_API_URL=http://localhost:3002\nNIRIUM_API_KEY=');
}

// ═══════════════════════════════════════════════════════════════
// config — ~/.niriumrc.json store, shared by pay/serve/config
// ═══════════════════════════════════════════════════════════════

const CONFIG_FILE = path.join(os.homedir(), '.niriumrc.json');

function loadConfig(customPath) {
    const filePath = customPath || CONFIG_FILE;
    try {
        if (fs.existsSync(filePath)) {
            const raw = fs.readFileSync(filePath, 'utf8');
            return JSON.parse(raw);
        }
    } catch {
        // Ignore read errors gracefully
    }
    return {};
}

function saveConfig(config, customPath) {
    const filePath = customPath || CONFIG_FILE;
    try {
        fs.writeFileSync(filePath, JSON.stringify(config, null, 2), {
            encoding: 'utf8',
            mode: 0o600,
        });
        // Enforce permissions even on pre-existing files (writeFileSync mode
        // only applies when the file is created, not when it already exists).
        try {
            fs.chmodSync(filePath, 0o600);
        } catch {
            // best effort on platforms without POSIX permissions (e.g. some Windows setups)
        }
    } catch (err) {
        throw new Error(`Failed to save config to ${filePath}: ${err?.message || String(err)}`);
    }
}

function maskSecret(secret) {
    if (!secret) return '(not set)';
    if (secret.length <= 8) return 'S****';
    return `${secret.slice(0, 4)}...${secret.slice(-4)}`;
}

// `--max-amount` is a USD figure ("5", "$5", "0.50"), not atomic units.
// Rejects 0, negative and non-numeric so a typo fails before any network
// call instead of silently capping at $0 or NaN (which compares false to
// everything and would let every payment through).
function parseMaxAmountUsd(raw) {
    const stripped = raw.startsWith('$') ? raw.slice(1) : raw;
    const usd = Number(stripped);
    if (!Number.isFinite(usd) || usd <= 0) {
        throw new Error(`Invalid --max-amount '${raw}': must be a positive USD amount, e.g. --max-amount 5 or --max-amount '$0.50'.`);
    }
    return usd;
}

// A secret passed as a CLI argument sits in the shell history file and
// in `ps`'s full command line for anyone else on the machine to read —
// true for any process, not just this one. `pay` used to take `--secret`
// for exactly that reason, so this prompt is the replacement: it reads
// from the terminal without echoing the input and without it ever
// becoming a process argument. Only used when neither NIRIUM_SECRET_KEY
// nor the config store already has a key.
function promptHiddenSecret(question) {
    return new Promise((resolve, reject) => {
        if (!process.stdin.isTTY) {
            reject(new Error('no interactive terminal to prompt on'));
            return;
        }
        const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
        // readline always echoes keystrokes to `output`; the only hook it
        // gives you to stop that is overriding the writer it calls internally.
        const realWrite = rl._writeToOutput;
        rl._writeToOutput = function (str) {
            // Pass the prompt text itself through once, then swallow every
            // character typed after it — nothing from the secret reaches
            // the terminal, not even asterisks that could leak its length.
            if (str === question) realWrite.call(rl, str);
        };
        rl.question(question, (answer) => {
            rl.history = rl.history.slice(1); // readline records the answer in its own history buffer
            rl._writeToOutput = realWrite;
            rl.close();
            process.stdout.write('\n');
            resolve(answer.trim());
        });
    });
}

// Credentials that `config set` never takes as an argument.
const SECRET_CONFIG_KEYS = {
    secretKey: {
        prompt: 'Stellar secret key (S...): ',
        valid: (v) => StrKey.isValidEd25519SecretSeed(v),
        invalid: 'not a valid Stellar secret key (expected S...).',
    },
    facilitatorApiKey: {
        prompt: 'Facilitator API key: ',
        valid: (v) => typeof v === 'string' && v.length > 0,
        invalid: 'the facilitator API key is empty.',
    },
    pqSeed: {
        prompt: 'ML-DSA-65 seed (64 hex chars): ',
        valid: (v) => /^[0-9a-fA-F]{64}$/.test(v),
        invalid: 'not a 64-hex-char ML-DSA-65 seed.',
    },
};

// Hidden prompt on a terminal, stdin otherwise. Never a process argument.
// `timeoutMs` (stdin only) resolves to '' when nothing finishes arriving in
// time, so a caller that has no other source for the value can fail with its
// own "missing key" error instead of waiting on a pipe that never closes.
async function readSecretInput(question, { timeoutMs } = {}) {
    if (process.stdin.isTTY) return promptHiddenSecret(question);
    const read = (async () => {
        const chunks = [];
        for await (const chunk of process.stdin) chunks.push(chunk);
        return Buffer.concat(chunks).toString('utf8').trim();
    })();
    if (!timeoutMs) return read;
    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(''), timeoutMs); });
    try {
        return await Promise.race([read, timeout]);
    } finally {
        clearTimeout(timer);
    }
}

const SERVE_STDIN_TIMEOUT_MS = Number(process.env.NIRIUM_STDIN_TIMEOUT_MS) || 10_000;

async function executeConfigCommand(action, key, value) {
    const currentConfig = loadConfig();

    if (!action || action === 'list') {
        console.log('⚙️ Nirium CLI Configuration:');
        console.log(`   secretKey:          ${maskSecret(currentConfig.secretKey)}`);
        console.log(`   payTo:              ${currentConfig.payTo || '(not set)'}`);
        console.log(`   network:            ${currentConfig.network || '(default: stellar:testnet)'}`);
        console.log(`   facilitatorApiKey:  ${maskSecret(currentConfig.facilitatorApiKey)}`);
        console.log(`   pqSeed:             ${currentConfig.pqSeed ? '(set, hidden)' : '(not set)'}`);
        return;
    }

    if (action === 'get') {
        if (!key) {
            console.error('❌ Error: Please specify a configuration key (e.g. `nirium config get secretKey`)');
            process.exit(1);
        }
        const val = currentConfig[key];
        if (key === 'pqSeed') {
            console.log(`${key}: ${val ? '(set, hidden)' : '(not set)'}`);
        } else if (key.toLowerCase().includes('secret') || key.toLowerCase().includes('key')) {
            console.log(`${key}: ${maskSecret(val)}`);
        } else {
            console.log(`${key}: ${val || '(not set)'}`);
        }
        return;
    }

    const secretSpec = action === 'set' ? SECRET_CONFIG_KEYS[key] : undefined;
    if (secretSpec) {
        // Same reason `pay` has no --secret: an argument ends up in the shell
        // history file and in `ps` output. Refuse it instead of storing it.
        if (value !== undefined) {
            console.error(`❌ Error: \`nirium config set ${key}\` does not take the value as an argument.\n`
                + 'A credential typed on the command line stays in your shell history and is visible in `ps` '
                + 'to other users on this machine, so it was NOT saved. Treat the value you typed as exposed.\n'
                + `Run \`nirium config set ${key}\` with no value to get a hidden prompt, `
                + 'or pipe it on stdin from a file or secret manager.');
            process.exit(1);
        }
        const secret = await readSecretInput(secretSpec.prompt);
        if (!secretSpec.valid(secret)) {
            console.error(`❌ Error: ${secretSpec.invalid} Nothing was saved.`);
            process.exit(1);
        }
        saveConfig({ ...currentConfig, [key]: secret });
        console.log(`✅ Configuration updated: ${key} set successfully.`);
        return;
    }

    if (action === 'set') {
        if (!key || value === undefined) {
            console.error('❌ Error: Usage: `nirium config set <key> <value>` (e.g., `nirium config set payTo G...`). '
                + 'For secretKey or facilitatorApiKey, run `nirium config set <key>` with no value.');
            process.exit(1);
        }
        const updatedConfig = { ...currentConfig, [key]: value };
        saveConfig(updatedConfig);
        console.log(`✅ Configuration updated: ${key} set successfully.`);
        return;
    }

    if (action === 'delete' || action === 'remove') {
        if (!key) {
            console.error('❌ Error: Please specify a configuration key to delete.');
            process.exit(1);
        }
        delete currentConfig[key];
        saveConfig(currentConfig);
        console.log(`✅ Removed ${key} from configuration.`);
        return;
    }

    console.error(`❌ Unknown config action: ${action}. Use set, get, list, or delete.`);
    process.exit(1);
}

// ═══════════════════════════════════════════════════════════════
// pay — sign and settle an x402 payment from the terminal
// ═══════════════════════════════════════════════════════════════

// PAYMENT-RESPONSE in x402 v2 is a JSON object base64-encoded onto the header,
// not a bare hash. The real tx hash lives under `transaction`, not `txHash`/
// `transactionHash`/`hash` — those were guesses that never matched the actual
// shape of the header and silently printed the whole encoded blob as the
// "hash" — a base64 PAYMENT-RESPONSE that doesn't start with "{" was never
// decoded, so it fell straight through to being treated as the hash.
function parsePaymentResponse(raw) {
    const value = (raw || '').trim();
    if (!value) return { txHash: '', meta: null };
    let text = value;
    if (!text.startsWith('{')) {
        try {
            const decoded = Buffer.from(text, 'base64').toString('utf8').trim();
            if (decoded.startsWith('{')) text = decoded;
        } catch {}
    }
    if (text.startsWith('{')) {
        try {
            const meta = JSON.parse(text);
            const tx = meta.transaction || meta.txHash || meta.transactionHash || meta.hash || '';
            return { txHash: /^[0-9a-f]{64}$/i.test(tx) ? tx : '', meta };
        } catch {}
    }
    return { txHash: /^[0-9a-f]{64}$/i.test(value) ? value : '', meta: null };
}

async function executePayCommand(url, options) {
    const config = loadConfig(options.config);
    const network = options.network || process.env.NIRIUM_NETWORK || config.network || 'stellar:testnet';

    let maxAmountUsd;
    if (options.maxAmount !== undefined) {
        try {
            maxAmountUsd = parseMaxAmountUsd(options.maxAmount);
        } catch (err) {
            if (options.json) {
                console.log(JSON.stringify({ status: 'error', error: err.message }));
                process.exit(1);
            }
            console.error(`❌ Error: ${err.message}`);
            process.exit(1);
        }
    }

    let secretKey = process.env.NIRIUM_SECRET_KEY || config.secretKey;

    // `pay` no longer takes the secret as a flag (see #104): a --secret
    // argument sits in the shell history and in `ps`'s full command line
    // for anyone else on the box to read. Env var and config store are
    // both still fine — neither is visible that way. The remaining gap is
    // a one-off call with nothing configured yet, so prompt for it
    // instead of failing outright, same as any CLI handling a real secret.
    if (!secretKey && !options.json && process.stdin.isTTY) {
        try {
            secretKey = await promptHiddenSecret('Stellar secret key (S...): ');
        } catch {
            // falls through to the same missing-key error below
        }
    }

    if (!secretKey) {
        const errorMsg = 'Missing secret key for x402 payment authorization.\n'
            + 'Provide a secret key using:\n'
            + '  - `NIRIUM_SECRET_KEY` environment variable\n'
            + '  - the interactive prompt (run without --json, in a real terminal)\n'
            + 'There is no --secret flag: a key passed as a command-line argument '
            + 'would sit in your shell history and in `ps` output for anyone else '
            + 'on the machine to read.';
        if (options.json) {
            console.log(JSON.stringify({ status: 'error', error: errorMsg }));
            process.exit(1);
        }
        console.error(`❌ Error: ${errorMsg}`);
        process.exit(1);
    }

    let publicKey = '';
    try {
        const kp = Keypair.fromSecret(secretKey);
        publicKey = kp.publicKey();
    } catch (err) {
        const invalidMsg = `Invalid Stellar secret key format: ${err?.message || 'must start with S'}`;
        if (options.json) {
            console.log(JSON.stringify({ status: 'error', error: invalidMsg }));
            process.exit(1);
        }
        console.error(`❌ Error: ${invalidMsg}`);
        process.exit(1);
    }

    if (!options.json) {
        console.log(`⚡ Initiating x402 Payment Request`);
        console.log(`   Target URL: ${url}`);
        console.log(`   Network:    ${network}`);
        console.log(`   Payer Key:  ${publicKey}`);
        console.log(`   Secret:     ${maskSecret(secretKey)}\n`);
    }

    try {
        const agent = new NiriumAgent({ apiKey: 'nirium-cli-pay' });
        if (maxAmountUsd !== undefined) {
            // `initX402({ maxAmountPerPayment })` does not exist in any published
            // `nirium` version yet (it is unreleased SDK source as of this PR), so
            // --max-amount is enforced with the pre-sign policy hook instead, which
            // IS published (0.16.0+) and runs before anything is signed. Stellar
            // amounts are always int64 scaled by 1e7 regardless of asset, so the
            // USD figure maps directly to atomic units without an asset lookup.
            const capAtomic = BigInt(Math.round(maxAmountUsd * 1e7));
            agent.initX402({
                secretKey, network,
                policy: {
                    evaluate: async (ctx) => {
                        if (BigInt(ctx.authorization.amount) <= capAtomic) {
                            return { decision: 'ALLOW', contextHash: ctx.contextHash };
                        }
                        return {
                            decision: 'DENY',
                            reason: `payment of ${ctx.authorization.amount} atomic units exceeds --max-amount ($${maxAmountUsd})`,
                        };
                    },
                },
            });
        } else {
            agent.initX402({ secretKey, network });
        }

        const startTime = Date.now();
        const response = await agent.x402Fetch(url, {
            method: 'GET',
            headers: { 'User-Agent': 'Nirium-CLI-Pay/1.0' },
        });
        const durationMs = Date.now() - startTime;

        const responseHeaders = Object.fromEntries(response.headers.entries());
        const paymentResponseHeader = response.headers.get('payment-response')
            || response.headers.get('x-payment-response')
            || response.headers.get('payment-tx-hash')
            || '';

        const { txHash, meta: paymentMeta } = parsePaymentResponse(paymentResponseHeader);

        let responseBody;
        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
            responseBody = await response.json();
        } else {
            responseBody = await response.text();
        }

        if (options.json) {
            console.log(JSON.stringify({
                status: response.ok ? 'success' : 'failed',
                statusCode: response.status,
                durationMs,
                payer: publicKey,
                network,
                txHash: txHash || undefined,
                paymentMeta: paymentMeta || undefined,
                headers: responseHeaders,
                data: responseBody,
            }, null, 2));
            if (!response.ok) process.exit(1);
            return;
        }

        if (response.ok) {
            console.log(`✅ Payment Negotiated & Request Completed (${response.status} ${response.statusText})`);
        } else {
            console.log(`❌ Request Failed After Payment (${response.status} ${response.statusText})`);
        }
        console.log(`   Response Time: ${durationMs}ms`);
        if (txHash) {
            const explorerNetwork = paymentMeta?.network || network;
            console.log(`   Tx Reference:  ${txHash}`);
            console.log(`   Explorer:      https://stellar.expert/explorer/${explorerNetwork.includes('testnet') ? 'testnet' : 'public'}/tx/${txHash}`);
        }
        console.log(`\n--- Response Payload ---`);
        console.log(typeof responseBody === 'object' ? JSON.stringify(responseBody, null, 2) : responseBody);
        if (!response.ok) process.exit(1);
    } catch (err) {
        const errorDetail = err?.message || String(err);
        if (options.json) {
            console.log(JSON.stringify({ status: 'error', error: errorDetail, payer: publicKey, network }));
            process.exit(1);
        }
        console.error(`❌ Payment Failed: ${errorDetail}`);
        process.exit(1);
    }
}

// ═══════════════════════════════════════════════════════════════
// serve — local x402-protected demo server
// ═══════════════════════════════════════════════════════════════

async function executeServeCommand(options) {
    const config = loadConfig(options.config);
    const payTo = options.payTo || process.env.NIRIUM_PAY_TO || config.payTo;
    const price = options.price || '$0.02';
    const port = Number(options.port || process.env.PORT || 3000);
    const network = options.network || process.env.NIRIUM_NETWORK || config.network || 'stellar:testnet';
    const routePath = options.route || '/api/v1/data';
    if (options.apiKey !== undefined) {
        console.error('❌ Error: `nirium serve` no longer takes --api-key.\n'
            + 'A key passed as a command-line argument stays in your shell history and is visible in `ps` '
            + 'to other users on this machine, so it was NOT used. Treat the key you typed as exposed.\n'
            + 'Set FACILITATOR_API_KEY, or run `nirium serve` in a terminal to get a hidden prompt.');
        process.exit(1);
    }
    let facilitatorApiKey = process.env.FACILITATOR_API_KEY || config.facilitatorApiKey;
    if (!facilitatorApiKey) facilitatorApiKey = await readSecretInput('Facilitator API key: ', { timeoutMs: SERVE_STDIN_TIMEOUT_MS });

    if (!facilitatorApiKey) {
        console.error('❌ Error: Missing facilitator API key.');
        console.error('Get a free key at https://channels.openzeppelin.com/testnet/gen (testnet)');
        console.error('or https://channels.openzeppelin.com/gen (mainnet), then set FACILITATOR_API_KEY');
        console.error('or run `nirium serve` in a terminal to get a hidden prompt.');
        process.exit(1);
    }
    if (!payTo) {
        console.error('❌ Error: Missing `--pay-to` Stellar address (G...).');
        console.error('Please specify a recipient address using `--pay-to G...` or setting `payTo` in config.');
        process.exit(1);
    }

    const app = express();
    app.use(express.json());

    const middleware = x402Serve({
        payTo,
        network,
        facilitatorApiKey,
        routes: {
            [`GET ${routePath}`]: { price, description: 'Nirium CLI x402 Demo Endpoint' },
        },
    });
    app.use(middleware);

    app.get(routePath, (req, res) => {
        res.json({
            status: 'success',
            message: 'x402 Payment Verified! Access Granted.',
            endpoint: routePath,
            price,
            paidTo: payTo,
            timestamp: new Date().toISOString(),
            sampleData: { report: 'Example report', rows: [{ item: 'A', count: 3 }, { item: 'B', count: 5 }], network },
        });
    });

    return new Promise((resolve, reject) => {
        const server = app.listen(port, () => {
            console.log(`\n🚀 Nirium x402 Demo Server Listening on http://localhost:${port}`);
            console.log(`   Protected Route: http://localhost:${port}${routePath}`);
            console.log(`   Price:           ${price}`);
            console.log(`   Pay To:          ${payTo}`);
            console.log(`   Network:         ${network}\n`);
            console.log(`💡 Test this server using:`);
            console.log(`   NIRIUM_SECRET_KEY=S... nirium pay http://localhost:${port}${routePath}\n`);
            resolve({ app, server });
        });
        server.on('error', (err) => {
            console.error(`❌ Server startup failed: ${err.message}`);
            reject(err);
        });
    });
}

// ═══════════════════════════════════════════════════════════════
// doctor — x402/MPP preflight diagnostics
// ═══════════════════════════════════════════════════════════════

function loadEnvFile(filePath) {
    const env = {};
    const targetPath = filePath ? path.resolve(process.cwd(), filePath) : path.resolve(process.cwd(), '.env');
    if (fs.existsSync(targetPath)) {
        try {
            const content = fs.readFileSync(targetPath, 'utf8');
            for (const line of content.split('\n')) {
                const trimmed = line.trim();
                if (!trimmed || trimmed.startsWith('#')) continue;
                const eqIdx = trimmed.indexOf('=');
                if (eqIdx !== -1) {
                    const key = trimmed.slice(0, eqIdx).trim();
                    let val = trimmed.slice(eqIdx + 1).trim();
                    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
                        val = val.slice(1, -1);
                    }
                    env[key] = val;
                }
            }
        } catch {
            // Ignore file read errors
        }
    }
    return env;
}

function normalizeNetwork(inputNet) {
    const net = (inputNet || '').toLowerCase();
    if (net === 'pubnet' || net === 'mainnet' || net === 'stellar:pubnet' || net === 'stellar:mainnet') {
        return 'stellar:pubnet';
    }
    return 'stellar:testnet';
}

async function runDoctorDiagnostics(options) {
    const fileEnv = loadEnvFile(options.config);
    const getEnv = (key) => process.env[key] || fileEnv[key] || '';

    const rawNetwork = options.network || getEnv('STELLAR_NETWORK') || getEnv('NETWORK') || 'testnet';
    const canonicalNetwork = normalizeNetwork(rawNetwork);
    const isTestnet = canonicalNetwork === 'stellar:testnet';
    const checks = [];

    // Check 1: payTo address
    const payTo = getEnv('STELLAR_PAY_TO') || getEnv('PAY_TO') || getEnv('NIRIUM_X402_PAY_TO') || getEnv('STELLAR_PAYTO');
    if (!payTo) {
        checks.push({
            name: 'payTo', status: 'fail', message: 'payTo address is missing',
            fix: 'Set STELLAR_PAY_TO in .env to a valid Stellar public key starting with G...',
        });
    } else if (payTo.startsWith('S')) {
        checks.push({
            name: 'payTo', status: 'fail', message: 'payTo address is a secret key (S...), not a public key',
            fix: 'Replace STELLAR_PAY_TO with your public key (G...). Secret keys must never be exposed as payTo.',
            detail: `Value starts with '${payTo.slice(0, 4)}...'`,
        });
    } else if (!/^G[A-Z2-7]{55}$/.test(payTo)) {
        checks.push({
            name: 'payTo', status: 'fail', message: 'payTo address is invalid (must be a 56-character Stellar G... address)',
            fix: 'Ensure STELLAR_PAY_TO is a valid 56-char Stellar public key.',
            detail: `Length: ${payTo.length}`,
        });
    } else {
        checks.push({
            name: 'payTo', status: 'pass',
            message: `payTo address is a valid Stellar public key (${payTo.slice(0, 4)}...${payTo.slice(-4)})`,
            detail: payTo,
        });
    }

    // Check 2: Facilitator API key & reachability
    const facilitatorApiKey = getEnv('X402_FACILITATOR_API_KEY') || getEnv('STELLAR_FACILITATOR_API_KEY') || getEnv('FACILITATOR_API_KEY');
    const defaultFacilitatorUrl = isTestnet ? 'https://channels.openzeppelin.com/x402/testnet' : 'https://channels.openzeppelin.com/x402';
    const facilitatorUrl = getEnv('FACILITATOR_URL') || getEnv('X402_FACILITATOR_URL') || defaultFacilitatorUrl;
    const customFetch = options.fetchFn || globalThis.fetch;

    if (!facilitatorApiKey && !getEnv('FACILITATOR_URL')) {
        const genUrl = isTestnet ? 'https://channels.openzeppelin.com/testnet/gen' : 'https://channels.openzeppelin.com/gen';
        checks.push({
            name: 'facilitator', status: 'fail',
            message: 'facilitatorApiKey is missing — OpenZeppelin Channels facilitator rejects unauthenticated requests',
            fix: `Get a free ${rawNetwork} key at ${genUrl} and set X402_FACILITATOR_API_KEY in .env`,
        });
    } else {
        try {
            const headers = {};
            if (facilitatorApiKey) headers['Authorization'] = `Bearer ${facilitatorApiKey}`;
            const response = await customFetch(`${facilitatorUrl}/supported`, { headers, signal: AbortSignal.timeout(5000) });
            if (response.ok) {
                checks.push({
                    name: 'facilitator', status: 'pass',
                    message: `Facilitator reachable and API key authenticated on ${rawNetwork}`,
                    detail: facilitatorUrl,
                });
            } else if (response.status === 401 || response.status === 403) {
                const genUrl = isTestnet ? 'https://channels.openzeppelin.com/testnet/gen' : 'https://channels.openzeppelin.com/gen';
                checks.push({
                    name: 'facilitator', status: 'fail',
                    message: `Facilitator rejected API key (HTTP ${response.status})`,
                    fix: `Verify X402_FACILITATOR_API_KEY is valid for ${rawNetwork}. Keys are per-network: get one at ${genUrl}`,
                    detail: `Status ${response.status} from ${facilitatorUrl}`,
                });
            } else {
                checks.push({
                    name: 'facilitator', status: 'fail', message: `Facilitator returned HTTP ${response.status}`,
                    fix: `Check facilitator service status at ${facilitatorUrl}`,
                });
            }
        } catch (err) {
            checks.push({
                name: 'facilitator', status: 'fail', message: `Facilitator endpoint unreachable at ${facilitatorUrl}`,
                fix: 'Check network connectivity or custom FACILITATOR_URL setting.',
                detail: err?.message || String(err),
            });
        }
    }

    // Check 3: Network & RPC consistency
    const defaultRpcUrl = isTestnet ? 'https://soroban-testnet.stellar.org' : 'https://soroban-rpc.mainnet.stellar.gateway.fm';
    const rpcUrl = getEnv('STELLAR_RPC_URL') || getEnv('RPC_URL') || defaultRpcUrl;
    const expectedPassphrase = isTestnet ? 'Test SDF Network ; July 2015' : 'Public Global Stellar Network ; September 2015';
    try {
        const rpcRes = await customFetch(rpcUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getHealth' }),
            signal: AbortSignal.timeout(5000),
        });
        if (rpcRes.ok) {
            checks.push({
                name: 'network', status: 'pass', message: `Soroban RPC endpoint operational for ${canonicalNetwork}`,
                detail: `${rpcUrl} (Passphrase: "${expectedPassphrase}")`,
            });
        } else {
            checks.push({
                name: 'network', status: 'fail', message: `Soroban RPC endpoint returned HTTP ${rpcRes.status}`,
                fix: `Verify STELLAR_RPC_URL for network ${canonicalNetwork}`,
            });
        }
    } catch (err) {
        checks.push({
            name: 'network', status: 'fail', message: `Soroban RPC endpoint unreachable at ${rpcUrl}`,
            fix: `Check network connection or set a working STELLAR_RPC_URL for ${canonicalNetwork}`,
            detail: err?.message || String(err),
        });
    }

    // Check 4: Secret Key check (if configured)
    const secretKey = getEnv('STELLAR_SECRET_KEY') || getEnv('SECRET_KEY') || getEnv('NIRIUM_SECRET_KEY');
    if (secretKey) {
        if (!/^S[A-Z2-7]{55}$/.test(secretKey)) {
            checks.push({
                name: 'secretKey', status: 'fail', message: 'Secret key format is invalid (must be a 56-character Stellar S... key)',
                fix: 'Ensure STELLAR_SECRET_KEY is a valid Stellar secret key starting with S...',
            });
        } else {
            checks.push({ name: 'secretKey', status: 'pass', message: 'Secret key format is valid (S...)' });
        }
    }

    // Check 5: MPP Configuration (if configured)
    const mppMode = getEnv('MPP_MODE');
    const mppSecret = getEnv('MPP_SECRET_KEY');
    if (mppMode || mppSecret) {
        if (mppMode && mppMode !== 'pull' && mppMode !== 'push') {
            checks.push({
                name: 'mpp', status: 'fail', message: `Invalid MPP_MODE: "${mppMode}" (must be "pull" or "push")`,
                fix: 'Set MPP_MODE=pull or MPP_MODE=push in .env',
            });
        } else if (mppSecret && !/^S[A-Z2-7]{55}$/.test(mppSecret)) {
            checks.push({
                name: 'mpp', status: 'fail', message: 'Invalid MPP_SECRET_KEY format (must be a 56-character S... key)',
                fix: 'Check MPP_SECRET_KEY in .env',
            });
        } else {
            checks.push({ name: 'mpp', status: 'pass', message: `MPP protocol configuration valid (mode: ${mppMode || 'pull'})` });
        }
    }

    const ok = checks.every((c) => c.status === 'pass');
    return { ok, network: canonicalNetwork, checks, timestamp: new Date().toISOString() };
}

// ═══════════════════════════════════════════════════════════════
// doctor --seller — probe a remote x402 seller without paying
// ═══════════════════════════════════════════════════════════════
//
// The probe URL may be plain http (a local fixture). resource.url inside
// PAYMENT-REQUIRED may not: browsers and x402 clients follow that URL, and
// an http:// resource is a real production failure. Nothing here sends
// PAYMENT-SIGNATURE or X-PAYMENT.

const STELLAR_SELLER_NETWORKS = new Set(['stellar:testnet', 'stellar:pubnet']);

function headerTokens(value) {
    if (!value || typeof value !== 'string') return [];
    return value.split(',').map((part) => part.trim()).filter(Boolean);
}

function tokenListIncludes(value, expected) {
    const tokens = headerTokens(value).map((token) => token.toLowerCase());
    return tokens.includes('*') || tokens.includes(expected.toLowerCase());
}

function missingExposedHeaders(value) {
    const tokens = headerTokens(value).map((token) => token.toLowerCase());
    if (tokens.includes('*')) return [];
    const missing = [];
    if (!tokens.includes('payment-required')) missing.push('PAYMENT-REQUIRED');
    if (!tokens.includes('payment-response')) missing.push('PAYMENT-RESPONSE');
    return missing;
}

function isPaymentRequiredPayload(value) {
    return Boolean(value)
        && typeof value === 'object'
        && !Array.isArray(value)
        && (Array.isArray(value.accepts) || (value.resource && typeof value.resource === 'object'));
}

function decodePaymentRequiredHeader(headerValue) {
    if (typeof headerValue !== 'string') return null;
    const trimmed = headerValue.trim();
    if (!trimmed) return null;
    const candidates = [];
    if (trimmed.startsWith('{')) candidates.push(trimmed);
    candidates.push(Buffer.from(trimmed.replace(/\s+/g, ''), 'base64').toString('utf8'));
    for (const candidate of candidates) {
        try {
            const parsed = JSON.parse(candidate);
            if (isPaymentRequiredPayload(parsed)) return parsed;
        } catch {
            // try the next encoding
        }
    }
    return null;
}

function isPositiveAtomicAmount(amount) {
    return typeof amount === 'string' && /^[1-9]\d*$/.test(amount);
}

function isWellFormedSellerNetwork(network) {
    if (typeof network !== 'string') return false;
    if (network.startsWith('stellar:')) return STELLAR_SELLER_NETWORKS.has(network);
    return /^[a-z0-9]{3,32}:[A-Za-z0-9._-]{1,64}$/.test(network);
}

function isWellFormedSellerAsset(asset, network) {
    if (typeof asset !== 'string' || asset.length === 0 || asset.length > 200 || /\s/.test(asset)) return false;
    if (typeof network === 'string' && network.startsWith('stellar:')) return StrKey.isValidContract(asset);
    return true;
}

function payToProblem(payTo, network) {
    if (typeof payTo !== 'string' || payTo.length === 0) return 'missing';
    if (payTo.startsWith('S')) return 'secret';
    const stellar = typeof network === 'string' && network.startsWith('stellar:');
    if (stellar || payTo.startsWith('G')) {
        return StrKey.isValidEd25519PublicKey(payTo) ? null : 'invalid';
    }
    if (/\s/.test(payTo) || payTo.length < 8 || payTo.length > 200) return 'invalid';
    return null;
}

function resourceUrlProblem(resourceUrl) {
    if (typeof resourceUrl !== 'string' || resourceUrl.length === 0) return 'missing';
    if (/^http:\/\//i.test(resourceUrl)) return 'http';
    try {
        const parsed = new URL(resourceUrl);
        if (parsed.protocol !== 'https:') return 'not-https';
    } catch {
        return 'invalid';
    }
    return null;
}

function sellerCheck(name, status, message, fix, detail) {
    const check = { name, status, message };
    if (fix) check.fix = fix;
    if (detail) check.detail = detail;
    return check;
}

function sellerReport(seller, checks, network) {
    return {
        ok: checks.every((check) => check.status === 'pass'),
        seller,
        network: network || null,
        checks,
        timestamp: new Date().toISOString(),
    };
}

function unreachableSellerReport(seller, message) {
    const names = ['challenge', 'network', 'asset', 'amount', 'payTo', 'resource-url', 'cors-preflight', 'cors-expose', 'cors-allow'];
    return sellerReport(seller, names.map((name) => sellerCheck(
        name,
        'fail',
        message,
        name === 'challenge' ? 'Pass an absolute http(s) URL, for example https://example.com/premium' : undefined,
    )), null);
}

function probeErrorMessage(err) {
    if (!err) return 'unknown error';
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return 'request timed out after 10s';
    return err.message || String(err);
}

async function probeSeller(url, init) {
    try {
        const response = await fetch(url, {
            ...init,
            redirect: 'manual',
            signal: AbortSignal.timeout(10000),
        });
        try {
            await response.body?.cancel();
        } catch {
            // headers are already available
        }
        return { response };
    } catch (err) {
        return { error: err };
    }
}

function firstAdvertisedNetwork(payment) {
    const accepts = payment?.accepts;
    if (!Array.isArray(accepts)) return null;
    for (const entry of accepts) {
        if (entry && typeof entry.network === 'string' && entry.network) return entry.network;
    }
    return null;
}

function fieldFailures(payment, readProblem) {
    const accepts = payment?.accepts;
    if (!Array.isArray(accepts) || accepts.length === 0) {
        return { ok: false, message: 'PAYMENT-REQUIRED accepts[] is missing or empty' };
    }
    for (let i = 0; i < accepts.length; i++) {
        const entry = accepts[i];
        const problem = readProblem(entry && typeof entry === 'object' ? entry : {});
        if (problem) return { ok: false, index: i, ...problem };
    }
    return { ok: true };
}

async function runDoctorSeller(sellerUrl) {
    let parsed;
    try {
        parsed = new URL(sellerUrl);
    } catch {
        parsed = null;
    }
    if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) {
        return unreachableSellerReport(sellerUrl, 'seller URL is not an absolute http(s) URL');
    }

    // A reserved .invalid origin so the preflight cannot collide with a real
    // site, and so a seller that 500s on an unknown Origin fails closed.
    const origin = `https://nirium-doctor-${crypto.randomBytes(8).toString('hex')}.invalid`;
    const [challenge, preflight] = await Promise.all([
        probeSeller(sellerUrl, {
            method: 'GET',
            headers: {
                Accept: 'application/json',
                Origin: origin,
                'User-Agent': doctorUserAgent,
            },
        }),
        probeSeller(sellerUrl, {
            method: 'OPTIONS',
            headers: {
                Origin: origin,
                'Access-Control-Request-Method': 'GET',
                'Access-Control-Request-Headers': 'PAYMENT-SIGNATURE',
                'User-Agent': doctorUserAgent,
            },
        }),
    ]);

    const checks = [];
    let payment = null;
    if (challenge.error || !challenge.response) {
        checks.push(sellerCheck(
            'challenge',
            'fail',
            `seller unreachable: ${probeErrorMessage(challenge.error)}`,
            'Confirm the URL is reachable. doctor does not retry and does not pay.',
        ));
    } else if (challenge.response.status !== 402) {
        checks.push(sellerCheck(
            'challenge',
            'fail',
            `expected HTTP 402, got HTTP ${challenge.response.status}`,
            'The seller must answer an unpaid request with 402 and a PAYMENT-REQUIRED header.',
            `status ${challenge.response.status}`,
        ));
    } else {
        payment = decodePaymentRequiredHeader(challenge.response.headers.get('payment-required'));
        if (!payment) {
            checks.push(sellerCheck(
                'challenge',
                'fail',
                'HTTP 402 but PAYMENT-REQUIRED is missing or not decodable',
                'Serve the x402 v2 challenge as base64 JSON in the PAYMENT-REQUIRED header.',
            ));
        } else {
            checks.push(sellerCheck(
                'challenge',
                'pass',
                'HTTP 402 with a decodable PAYMENT-REQUIRED header',
                undefined,
                payment.x402Version != null ? `x402Version ${payment.x402Version}` : undefined,
            ));
        }
    }

    const networkResult = fieldFailures(payment, (entry) => {
        if (entry.network == null || entry.network === '') {
            return { message: 'network is missing', fix: 'Set accepts[].network, for example stellar:pubnet or stellar:testnet.' };
        }
        if (!isWellFormedSellerNetwork(entry.network)) {
            const stellarTypo = typeof entry.network === 'string' && entry.network.startsWith('stellar:');
            return {
                message: `network "${entry.network}" is not well formed`,
                fix: stellarTypo
                    ? 'Stellar sellers must advertise stellar:testnet or stellar:pubnet.'
                    : 'network must be a CAIP-2 identifier such as stellar:pubnet.',
                detail: String(entry.network),
            };
        }
        return null;
    });
    checks.push(networkResult.ok
        ? sellerCheck('network', 'pass', 'network is present and well formed', undefined, firstAdvertisedNetwork(payment))
        : sellerCheck('network', 'fail', networkResult.index != null ? `accepts[${networkResult.index}].${networkResult.message}` : networkResult.message, networkResult.fix, networkResult.detail));

    const assetResult = fieldFailures(payment, (entry) => {
        if (!isWellFormedSellerAsset(entry.asset, entry.network)) {
            const stellar = typeof entry.network === 'string' && entry.network.startsWith('stellar:');
            return {
                message: entry.asset == null || entry.asset === '' ? 'asset is missing' : 'asset is not well formed',
                fix: stellar
                    ? 'Stellar asset must be the SAC contract id (C...), not a symbol.'
                    : 'Set accepts[].asset to the token the seller settles.',
                detail: entry.asset == null ? undefined : String(entry.asset).slice(0, 80),
            };
        }
        return null;
    });
    checks.push(assetResult.ok
        ? sellerCheck('asset', 'pass', 'asset is present and well formed')
        : sellerCheck('asset', 'fail', assetResult.index != null ? `accepts[${assetResult.index}].${assetResult.message}` : assetResult.message, assetResult.fix, assetResult.detail));

    const amountResult = fieldFailures(payment, (entry) => {
        if (!isPositiveAtomicAmount(entry.amount)) {
            return {
                message: entry.amount == null || entry.amount === '' ? 'amount is missing' : 'amount is not a positive integer string',
                fix: 'Set accepts[].amount to atomic units, for example "1000000". Do not send "$0.02" or "0".',
                detail: entry.amount == null ? undefined : String(entry.amount).slice(0, 80),
            };
        }
        return null;
    });
    checks.push(amountResult.ok
        ? sellerCheck('amount', 'pass', 'amount is a positive integer string')
        : sellerCheck('amount', 'fail', amountResult.index != null ? `accepts[${amountResult.index}].${amountResult.message}` : amountResult.message, amountResult.fix, amountResult.detail));

    const payToResult = fieldFailures(payment, (entry) => {
        const problem = payToProblem(entry.payTo, entry.network);
        if (!problem) return null;
        if (problem === 'secret') {
            return {
                message: 'payTo is a secret key (S...), not a public key',
                fix: 'accepts[].payTo must be the public key that receives funds (G... on Stellar). Never publish a secret.',
                detail: 'value starts with S',
            };
        }
        if (problem === 'missing') {
            return { message: 'payTo is missing', fix: 'Set accepts[].payTo to the account that receives the payment.' };
        }
        return {
            message: 'payTo is not well formed',
            fix: 'On Stellar, payTo must be a valid 56-character G... public key.',
            detail: typeof entry.payTo === 'string' ? `length ${entry.payTo.length}` : undefined,
        };
    });
    checks.push(payToResult.ok
        ? sellerCheck('payTo', 'pass', 'payTo is present and well formed')
        : sellerCheck('payTo', 'fail', payToResult.index != null ? `accepts[${payToResult.index}].${payToResult.message}` : payToResult.message, payToResult.fix, payToResult.detail));

    const urlProblem = payment ? resourceUrlProblem(payment.resource?.url) : 'missing';
    if (!payment) {
        checks.push(sellerCheck(
            'resource-url',
            'fail',
            'resource.url was not checked because PAYMENT-REQUIRED did not decode',
            'Fix the 402 challenge first. resource.url must be an https:// URL.',
        ));
    } else if (urlProblem === 'http') {
        checks.push(sellerCheck(
            'resource-url',
            'fail',
            'resource.url uses http://',
            'Serve resource.url as https://. Browsers and x402 clients will not treat an http resource as the paid URL.',
            String(payment.resource?.url).slice(0, 120),
        ));
    } else if (urlProblem) {
        checks.push(sellerCheck(
            'resource-url',
            'fail',
            'resource.url is missing or not https://',
            'Set resource.url to an absolute https:// URL.',
            payment.resource?.url == null ? undefined : String(payment.resource.url).slice(0, 120),
        ));
    } else {
        checks.push(sellerCheck('resource-url', 'pass', 'resource.url is https://', undefined, payment.resource.url));
    }

    const preflightResponse = preflight.response;
    let allowCheck;
    if (preflight.error || !preflightResponse) {
        checks.push(sellerCheck(
            'cors-preflight',
            'fail',
            `CORS preflight failed: ${probeErrorMessage(preflight.error)}`,
            'The seller must answer OPTIONS for an unknown Origin without crashing.',
        ));
        allowCheck = sellerCheck(
            'cors-allow',
            'fail',
            'PAYMENT-SIGNATURE was not allowed because the preflight did not complete',
            'Answer OPTIONS with Access-Control-Allow-Headers including PAYMENT-SIGNATURE.',
        );
    } else if (preflightResponse.status >= 500) {
        checks.push(sellerCheck(
            'cors-preflight',
            'fail',
            `CORS preflight returned HTTP ${preflightResponse.status} for an unknown origin`,
            'An unknown Origin must not 500. Handle OPTIONS before route auth.',
            origin,
        ));
        allowCheck = sellerCheck(
            'cors-allow',
            'fail',
            'PAYMENT-SIGNATURE was not allowed because the preflight failed',
            'Answer OPTIONS with 2xx and Access-Control-Allow-Headers: PAYMENT-SIGNATURE.',
        );
    } else if (preflightResponse.status < 200 || preflightResponse.status >= 300) {
        checks.push(sellerCheck(
            'cors-preflight',
            'fail',
            `CORS preflight returned HTTP ${preflightResponse.status}`,
            'Answer OPTIONS with 204 or another 2xx, including Access-Control-Allow-Origin.',
            origin,
        ));
        allowCheck = sellerCheck(
            'cors-allow',
            'fail',
            'PAYMENT-SIGNATURE was not allowed because the preflight was not successful',
            'Include PAYMENT-SIGNATURE in Access-Control-Allow-Headers on the OPTIONS response.',
        );
    } else {
        const allowOrigin = preflightResponse.headers.get('access-control-allow-origin') || '';
        const originAllowed = allowOrigin === '*' || allowOrigin === origin;
        checks.push(originAllowed
            ? sellerCheck('cors-preflight', 'pass', `CORS preflight returned HTTP ${preflightResponse.status} for a random origin`, undefined, origin)
            : sellerCheck(
                'cors-preflight',
                'fail',
                'CORS preflight did not allow the random origin',
                'Send Access-Control-Allow-Origin: * or echo the request Origin. An unknown origin must not be dropped.',
                allowOrigin ? `got ${allowOrigin}` : 'Access-Control-Allow-Origin missing',
            ));
        const allowed = tokenListIncludes(preflightResponse.headers.get('access-control-allow-headers'), 'PAYMENT-SIGNATURE');
        allowCheck = allowed
            ? sellerCheck('cors-allow', 'pass', 'PAYMENT-SIGNATURE is allowed on the preflight')
            : sellerCheck(
                'cors-allow',
                'fail',
                'PAYMENT-SIGNATURE is not listed in Access-Control-Allow-Headers',
                'Add PAYMENT-SIGNATURE to Access-Control-Allow-Headers. Browsers drop the payment header otherwise.',
                preflightResponse.headers.get('access-control-allow-headers') || 'header missing',
            );
    }

    // Browsers only honor Access-Control-Expose-Headers on the actual response.
    // A preflight that lists the headers does not make the 402 readable.
    const exposeMissing = missingExposedHeaders(challenge.response?.headers.get('access-control-expose-headers'));
    if (challenge.response && exposeMissing.length === 0) {
        checks.push(sellerCheck(
            'cors-expose',
            'pass',
            'PAYMENT-REQUIRED and PAYMENT-RESPONSE are exposed on the 402 response',
        ));
    } else {
        const missing = exposeMissing.length ? exposeMissing : ['PAYMENT-REQUIRED', 'PAYMENT-RESPONSE'];
        checks.push(sellerCheck(
            'cors-expose',
            'fail',
            `browser clients cannot read ${missing.join(' and ')}`,
            'Set Access-Control-Expose-Headers: PAYMENT-REQUIRED, PAYMENT-RESPONSE on the 402 response. The preflight does not count.',
        ));
    }
    checks.push(allowCheck);

    return sellerReport(sellerUrl, checks, payment ? firstAdvertisedNetwork(payment) : null);
}

function formatDoctorOutput(report) {
    const lines = [];
    lines.push(report.seller
        ? `🩺 Nirium Doctor — remote x402 seller`
        : `🩺 Nirium Doctor — x402 Diagnostic Report`);
    if (report.seller) lines.push(`Seller:         ${report.seller}`);
    lines.push(`Target Network: ${report.network || 'n/a'}`);
    lines.push(`Timestamp:      ${report.timestamp}`);
    lines.push(`--------------------------------------------------`);
    for (const check of report.checks) {
        const symbol = check.status === 'pass' ? '✔' : '❌';
        lines.push(`${symbol} [${check.name.toUpperCase()}] ${check.message}`);
        if (check.detail && check.status === 'pass') lines.push(`   Detail: ${check.detail}`);
        if (check.fix) lines.push(`   💡 Fix: ${check.fix}`);
    }
    lines.push(`--------------------------------------------------`);
    lines.push(report.ok ? `✅ All checks passed!` : `❌ Diagnostic failed. See fix suggestions above.`);
    return lines.map((l) => printable(l)).join('\n'); // with --seller, some of this text comes from the seller
}

// ═══════════════════════════════════════════════════════════════
// verify — independently check an audit CID's hash + agent signature
// ═══════════════════════════════════════════════════════════════

// Anyone can write a receipt, or answer as a seller, so what they say is printed through here: control characters, line breaks and
// marks that are invisible or change the direction of the text are shown as \uXXXX. That way a value stays
// on its own line and cannot be mistaken for a line of this program.
const NOT_PRINTABLE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
function printable(value, max = Infinity) {
    const text = String(show(value)).replace(NOT_PRINTABLE, (c) => c.split('').map((u) => `\\u${u.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
    return text.length > max ? `${text.slice(0, max)}... (cut)` : text;
}

// JSON.parse keeps the last of two equal keys and turns a number it cannot hold into Infinity (hashed as
// null), so a file can show a reader something other than what was signed. I-JSON (RFC 7493) forbids both.
function parseStrictJson(text) {
    const value = JSON.parse(text);
    const open = []; // one Set of keys per open object, null per open array
    let expectKey = false;
    for (const [t] of text.matchAll(/"[^"\\]*(?:\\.[^"\\]*)*"?|-?\d[\d.eE+-]*|[{}[\],:]/g)) {
        if (t === '{') { open.push(new Set()); expectKey = true; }
        else if (t === '[') { open.push(null); expectKey = false; }
        else if (t === '}' || t === ']') { open.pop(); expectKey = false; }
        else if (t === ',') expectKey = !!open.at(-1);
        else if (t === ':') expectKey = false;
        else if (t[0] === '"') {
            if (!expectKey) continue;
            const key = JSON.parse(t);
            if (open.at(-1).has(key)) throw new Error(`the key ${JSON.stringify(key)} appears twice in the same object`);
            open.at(-1).add(key);
        } else if (!Number.isFinite(Number(t))) throw new Error(`the number ${t.slice(0, 40)} is too big to be read`);
    }
    return value;
}

function decodeStellarPublicKey(gAddress) {
    if (!/^G[A-Z2-7]{55}$/.test(gAddress)) {
        throw new Error(`Invalid Stellar public key format: ${gAddress}`);
    }
    return Buffer.from(StrKey.decodeEd25519PublicKey(gAddress));
}

const HEX64 = /^[0-9a-f]{64}$/;
const SEP53_PREFIX = 'Stellar Signed Message:\n';

// Accepts `<hex>` or `sha-256:<hex>`, any case. Returns lowercase hex or throws.
function normalizeHashInput(value) {
    const hex = String(value).trim().replace(/^sha-?256:/i, '').toLowerCase();
    if (!HEX64.test(hex)) throw new Error(`Invalid sha-256 hash: ${value}`);
    return hex;
}

// The node accepts the signature as hex or base64. Returns a 64-byte buffer or null.
function decodeSignature(signature) {
    if (typeof signature !== 'string') return null;
    const s = signature.trim();
    const buf = /^[0-9a-fA-F]{128}$/.test(s) ? Buffer.from(s, 'hex') : Buffer.from(s, 'base64');
    return buf.length === 64 ? buf : null;
}

// Mirrors the node: raw ed25519 over the utf8 statement first, then SEP-53
// (Freighter signMessage): ed25519 over sha256("Stellar Signed Message:\n" + statement).
// Returns 'ed25519', 'sep53' or null.
function verifyEd25519Signature(pubKeyGAddress, statement, signature) {
    try {
        const rawPubKey = decodeStellarPublicKey(pubKeyGAddress);
        const spkiHeader = Buffer.from('302a300506032b6570032100', 'hex');
        const keyObject = crypto.createPublicKey({
            key: Buffer.concat([spkiHeader, rawPubKey]),
            format: 'der',
            type: 'spki',
        });
        const signatureBuf = decodeSignature(signature);
        if (!signatureBuf) return null;
        if (crypto.verify(null, Buffer.from(statement, 'utf8'), keyObject, signatureBuf)) return 'ed25519';
        const sep53Digest = crypto.createHash('sha256').update(Buffer.from(SEP53_PREFIX + statement, 'utf8')).digest();
        if (crypto.verify(null, sep53Digest, keyObject, signatureBuf)) return 'sep53';
        return null;
    } catch {
        return null;
    }
}

// Post-quantum signature (`pq`): ML-DSA-65 (NIST FIPS 204) over the same
// statement as `agent`. Same rules as the node (services/pqAttestation.ts) and
// the SDK (verifyPq): base64 key of 1,952 bytes, signature of 3,309 bytes.
const PQ_PUBLIC_KEY_BYTES = 1952;
const PQ_SIGNATURE_BYTES = 3309;
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
function verifyMlDsa65(pq, statement) {
    try {
        if (!pq || typeof pq !== 'object' || pq.alg !== 'ml-dsa-65') return false;
        if (typeof pq.key !== 'string' || !BASE64_RE.test(pq.key)) return false;
        if (typeof pq.signature !== 'string' || !BASE64_RE.test(pq.signature)) return false;
        const pk = Buffer.from(pq.key, 'base64');
        const sig = Buffer.from(pq.signature, 'base64');
        if (pk.length !== PQ_PUBLIC_KEY_BYTES || sig.length !== PQ_SIGNATURE_BYTES) return false;
        return ml_dsa65.verify(sig, Buffer.from(statement, 'utf8'), pk);
    } catch {
        return false;
    }
}

// The pq key only says something about the signer if the signer's own account
// registered it (manage_data `nirium-pq-v1` = sha-256 of the raw key) before the
// receipt was anchored, while ed25519 was still safe. The ledger gives the date.
// Only the account's FIRST registration counts: anyone holding the ed25519 key can
// add one, so once ed25519 breaks an attacker could register a key of their own and
// anchor after it. Failed transactions, other accounts' operations and deletions
// (empty value) are skipped; overwriting or removing the entry later changes nothing.
const PQ_REGISTRATION_KEY = 'nirium-pq-v1';
const HORIZON_BY_NETWORK = { 'stellar:pubnet': 'https://horizon.stellar.org', 'stellar:testnet': 'https://horizon-testnet.stellar.org' };
async function checkPqRegistration(doc, fetchFn, { horizonUrl, timeoutMs = 8000, maxPages = 25 } = {}) {
    const account = doc.agent && doc.agent.key;
    const known = isStr(doc.network) && Object.hasOwn(HORIZON_BY_NETWORK, doc.network) ? HORIZON_BY_NETWORK[doc.network] : '';
    const base = (horizonUrl || known).replace(/\/+$/, '');
    if (!base) return { status: 'unknown', error: `No Horizon for network "${show(doc.network)}" - pass --horizon <url>` };
    const want = crypto.createHash('sha256').update(Buffer.from(doc.pq.key, 'base64')).digest('base64');
    let url = `${base}/accounts/${account}/operations?order=asc&limit=200`;
    try {
        for (let page = 0; url && page < maxPages; page += 1) {
            const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
            if (res.status === 404) return { status: 'not-found', horizon: base };
            if (!res.ok) return { status: 'unknown', horizon: base, error: `Horizon answered ${res.status}` };
            const body = await res.json();
            const records = body?._embedded?.records;
            // Without the list nothing was read, which is not the same as "not registered".
            if (!Array.isArray(records)) return { status: 'unknown', horizon: base, error: 'Horizon answered without a list of operations' };
            const first = records.find((op) => op.type === 'manage_data' && op.name === PQ_REGISTRATION_KEY
                && typeof op.value === 'string' && op.value !== ''
                && op.transaction_successful !== false && op.source_account === account);
            if (first) {
                if (first.value !== want) {
                    return { status: 'not-first', horizon: base, txHash: first.transaction_hash, registeredAt: first.created_at };
                }
                const before = typeof doc.anchoredAt === 'string' && Date.parse(first.created_at) < Date.parse(doc.anchoredAt);
                return { status: before ? 'before-anchor' : 'after-anchor', horizon: base, txHash: first.transaction_hash, registeredAt: first.created_at };
            }
            if (records.length < 200) return { status: 'not-found', horizon: base };
            url = body && body._links && body._links.next && body._links.next.href;
        }
        return { status: 'unknown', horizon: base, error: `account history longer than ${maxPages * 200} operations, not fully read` };
    } catch (err) {
        return { status: 'unknown', horizon: base, error: err?.message || String(err) };
    }
}

// Receipt extensions v1 (docs/receipt-extensions-v1.md): the checks of checkReceiptExtensions() in
// packages/sdk/src/receipt-extensions.ts, inlined like everything else in this file.
// test/receipt-extensions.test.js runs the same vectors as the SDK.
const RECEIPT_EXTENSIONS = 'nirium-receipt-extensions-v1';
const LONE_SURROGATE = /\p{Cs}/u;
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;
const HOST = /^(?=.{1,253}$)[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const isStr = (v) => typeof v === 'string' && v.length > 0;
const isHex64 = (v) => isStr(v) && HEX64.test(v);
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
// Any JSON value as text: `${v}` throws on an object like {"toString": 1}.
const show = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
const onlyKeys = (o, allowed) => Object.keys(o).every((k) => allowed.includes(k));
const sha256 = (v) => crypto.createHash('sha256').update(v).digest('hex');
function canonicalJson(value) {
    if (value === null)
        return 'null';
    switch (typeof value) {
        case 'string':
            if (LONE_SURROGATE.test(value))
                throw new Error('canonicalJson: string has a lone surrogate');
            return JSON.stringify(value);
        case 'boolean':
            return JSON.stringify(value);
        case 'number':
            if (!Number.isFinite(value))
                throw new Error('canonicalJson: numbers must be finite');
            return JSON.stringify(value);
        case 'object': {
            // Array.from, not map: map skips holes and would write `[,1]`.
            if (Array.isArray(value))
                return `[${Array.from(value, (v) => canonicalJson(v)).join(',')}]`;
            const proto = Object.getPrototypeOf(value);
            if (proto !== null && Object.getPrototypeOf(proto) !== null)
                throw new Error('canonicalJson: only plain objects and arrays');
            const obj = value;
            const keys = Object.keys(obj).sort();
            return `{${keys.map((k) => {
                if (obj[k] === undefined)
                    throw new Error(`canonicalJson: "${k}" is undefined`);
                return `${canonicalJson(k)}:${canonicalJson(obj[k])}`;
            }).join(',')}}`;
        }
        default:
            throw new Error(`canonicalJson: ${typeof value} is not JSON`);
    }
}
const ATTEMPT_FIELDS = ['amount', 'asset', 'from', 'network', 'nonce', 'resource', 'to'];
function x402AttemptId(fields) {
    const picked = {};
    for (const k of ATTEMPT_FIELDS) {
        if (!isStr(fields?.[k]))
            throw new TypeError(`attempt: ${k} must be a non-empty string`);
        picked[k] = fields[k];
    }
    return sha256(canonicalJson(picked));
}
const X402_DECISION_CODES = Object.freeze({
    ASSET_NOT_ALLOWED: ['DENY'],
    PAYTO_NOT_ALLOWED: ['DENY'],
    PAYTO_MISMATCH: ['DENY'],
    FEE_PAYER_NOT_ALLOWED: ['DENY'],
    AMOUNT_OVER_LIMIT: ['DENY'],
    NEEDS_APPROVAL: ['WAIT'],
    OTHER: ['DENY', 'WAIT'],
});
function x402DecisionCodeProblem(outcome, code, evidence) {
    if (code === undefined)
        return evidence === undefined ? null : 'decision.evidence without decision.code';
    const outcomes = isStr(code) && Object.hasOwn(X402_DECISION_CODES, code) ? X402_DECISION_CODES[code] : undefined;
    if (!outcomes)
        return `unknown decision.code ${JSON.stringify(code)}`;
    if (!outcomes.includes(outcome))
        return `decision.code ${code} does not go with outcome ${show(outcome)}`;
    if (code !== 'PAYTO_MISMATCH')
        return evidence === undefined ? null : `decision.evidence only goes with PAYTO_MISMATCH, not ${code}`;
    if (!isPlain(evidence))
        return 'PAYTO_MISMATCH needs decision.evidence';
    if (!onlyKeys(evidence, ['check', 'fetchedAt', 'host', 'source']))
        return 'decision.evidence has unknown fields';
    if (evidence.check !== 'x402payto1')
        return `decision.evidence.check must be x402payto1, got ${JSON.stringify(evidence.check)}`;
    if (!isStr(evidence.fetchedAt) || !ISO_UTC.test(evidence.fetchedAt) || Number.isNaN(Date.parse(evidence.fetchedAt)))
        return 'decision.evidence.fetchedAt must be an ISO-8601 UTC time';
    if (!isStr(evidence.host) || !HOST.test(evidence.host))
        return 'decision.evidence.host must be a lowercase host name';
    if (evidence.source !== 'dns' && evidence.source !== 'site')
        return 'decision.evidence.source must be dns or site';
    return null;
}
function sellerReceiptPayload(receipt) {
    if (!isPlain(receipt))
        throw new Error('seller receipt is not an object');
    if (receipt.format === 'eip712') {
        if (!isPlain(receipt.payload))
            throw new Error('eip712 receipt has no payload object');
        return receipt.payload;
    }
    if (receipt.format !== 'jws')
        throw new Error(`seller receipt format must be jws or eip712, got ${JSON.stringify(receipt.format)}`);
    const parts = typeof receipt.signature === 'string' ? receipt.signature.split('.') : [];
    if (parts.length !== 3 || !/^[A-Za-z0-9_-]+$/.test(parts[1]))
        throw new Error('jws receipt signature is not a compact JWS');
    if (receipt.payload !== undefined)
        throw new Error('jws receipt must not carry a separate payload');
    let payload;
    try {
        payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(parts[1], 'base64url')));
    }
    catch (e) {
        throw new Error(`jws payload unreadable (${e.message})`);
    }
    if (!isPlain(payload))
        throw new Error('jws payload is not an object');
    return payload;
}
function sellerReceiptConflicts(payload, p) {
    const out = [];
    if (payload.version !== 1)
        out.push(`payload.version ${JSON.stringify(payload.version)} is not 1`);
    if (payload.network !== p.network)
        out.push(`payload.network ${payload.network} != payment.network ${p.network}`);
    if (payload.payer !== p.from)
        out.push(`payload.payer ${payload.payer} != payment.from ${p.from}`);
    if (payload.resourceUrl !== p.resource)
        out.push(`payload.resourceUrl ${payload.resourceUrl} != payment.resource ${p.resource}`);
    if (isStr(payload.transaction) && payload.transaction.toLowerCase() !== p.tx)
        out.push(`payload.transaction ${payload.transaction} != payment.tx ${p.tx}`);
    return out;
}
function bodyBytes(b) {
    if (typeof b === 'string' || b instanceof Uint8Array)
        return b;
    if (Object.prototype.toString.call(b) === '[object ArrayBuffer]')
        return new Uint8Array(b);
    throw new TypeError('responseBody must be a string, a Uint8Array or an ArrayBuffer');
}
function checkReceiptExtensions(record, { sellerReceipt, responseBody } = {}) {
    const checks = [];
    if (!isPlain(record) || record.ext !== RECEIPT_EXTENSIONS)
        return { present: false, ok: true, checks };
    const add = (name, ok, detail = '') => checks.push({ name, ok, detail });
    const attempt = (o) => { try {
        return x402AttemptId(o);
    }
    catch (e) {
        return `(${e.message})`;
    } };
    let canonical = false;
    let why = 'keys are not in canonical order';
    try {
        canonical = canonicalJson(record) === JSON.stringify(record);
    }
    catch (e) {
        why = e.message;
    }
    add('record is in canonical form (RFC 8785)', canonical, canonical ? '' : why);
    const { payment, intent, decision, seller, response } = record;
    const isPayment = isPlain(payment) && intent === undefined && decision === undefined;
    const isDecision = isPlain(intent) && isPlain(decision) && payment === undefined;
    add('record is one payment or one decision', isPayment || isDecision);
    if (isDecision) {
        add('intent.attempt == attempt(intent)', intent.attempt === attempt(intent), `record=${show(intent.attempt)} computed=${attempt(intent)}`);
        const problem = x402DecisionCodeProblem(decision.outcome, decision.code, decision.evidence);
        add('decision.code is known and matches the outcome', problem === null, problem ?? '');
    }
    if (isPayment) {
        add('payment.attempt == attempt(payment)', payment.attempt === attempt(payment), `record=${show(payment.attempt)} computed=${attempt(payment)}`);
        add('payment.tx is a transaction hash', isHex64(payment.tx));
    }
    if (seller !== undefined) {
        const shape = isPayment && isPlain(seller) && onlyKeys(seller, ['format', 'sha256'])
            && (seller.format === 'jws' || seller.format === 'eip712') && isHex64(seller.sha256);
        add('seller is { format: jws|eip712, sha256: 64 hex }, on a payment', shape);
        if (shape && sellerReceipt === undefined) {
            add('seller receipt digest (NOT checked: the receipt was not provided)', true, 'present, not checked');
        }
        else if (shape) {
            let digest;
            try {
                digest = sha256(canonicalJson(sellerReceipt));
            }
            catch (e) {
                digest = `(${e.message})`;
            }
            add('sha256(canonical(seller receipt)) == seller.sha256', digest === seller.sha256, `computed=${digest}`);
            add('seller receipt format == seller.format', sellerReceipt?.format === seller.format);
            let conflicts;
            try {
                conflicts = sellerReceiptConflicts(sellerReceiptPayload(sellerReceipt), payment);
            }
            catch (e) {
                conflicts = [e.message];
            }
            add('seller receipt payload matches this payment (seller signature NOT checked)', conflicts.length === 0, conflicts.join('; '));
        }
    }
    if (response !== undefined) {
        const shape = isPayment && isPlain(response) && onlyKeys(response, ['sha256']) && isHex64(response.sha256);
        add('response is { sha256: 64 hex }, on a payment', shape);
        if (shape && responseBody === undefined)
            add('response body hash (NOT checked: the body was not provided)', true, 'present, not checked');
        else if (shape)
            add('sha256(response body) == response.sha256', sha256(bodyBytes(responseBody)) === response.sha256);
    }
    return { present: true, ok: checks.every((c) => c.ok), checks };
}

// requireSignature defaults to true since 4.0.0 (same as the Action's
// require-signature, nirium#569): an unsigned receipt only proves its bytes
// match its hash, not which key declared it. --allow-unsigned turns it off.
function verifyAuditDocument(doc, cid, { expectedHash, requireSignature = true, sellerReceipt, responseBody } = {}) {
    const fail = (error) => ({ ok: false, verified: false, cid, hashMatch: false, hashStatus: 'mismatch', expectedHash: '', computedHash: '', signatureStatus: 'absent', error });
    if (!doc || typeof doc !== 'object') return fail('Invalid audit document format');
    const anchoredHash = typeof doc.content_sha256 === 'string' ? doc.content_sha256.toLowerCase() : '';
    if (!HEX64.test(anchoredHash)) return fail('Audit document has no valid content_sha256');

    // record mode: recompute from the embedded record (unchanged behavior).
    // hash-only mode: the node stores the submitted hash as content_sha256 and
    // has nothing to recompute it from, so compare against --hash/--evidence
    // when given, otherwise report the hash as unchecked (not as a mismatch).
    // Hash-only means the `record` field is missing, same rule as the
    // verify-audit-cid Action. A present but falsy record (null, "", 0) is a
    // changed document, not a hash-only one: before, `record: null` with the
    // original hash and signature kept passed here as a hash-only anchor while
    // the Action rejected it (holistis vector 10).
    const mode = doc.record === undefined ? 'hash-only' : 'record';
    let computedHash = '';
    let hashStatus;
    if (mode === 'record') {
        computedHash = crypto.createHash('sha256').update(JSON.stringify(doc.record)).digest('hex');
        hashStatus = computedHash === anchoredHash ? 'match' : 'mismatch';
        if (hashStatus === 'match' && expectedHash && expectedHash !== anchoredHash) hashStatus = 'mismatch';
    } else if (expectedHash) {
        computedHash = expectedHash;
        hashStatus = expectedHash === anchoredHash ? 'match' : 'mismatch';
    } else {
        hashStatus = 'unchecked';
    }

    let signatureStatus = 'absent';
    let signatureScheme, signerKey, statement, declaredStatement, agentId;
    if (doc.agent && doc.agent.key && doc.agent.signature) {
        signerKey = doc.agent.key;
        agentId = doc.agent.id;
        // Never trust the document's own statement field. In record mode the
        // statement is built from the recomputed record hash; in hash-only mode
        // from content_sha256 (a swapped content_sha256 breaks the signature).
        statement = `nirium-audit-v1:${mode === 'record' ? computedHash : anchoredHash}`;
        declaredStatement = doc.agent.statement;
        signatureScheme = verifyEd25519Signature(signerKey, statement, doc.agent.signature) || undefined;
        signatureStatus = signatureScheme ? 'valid' : 'invalid';
    }

    // `pq` is only meaningful next to a valid `agent`: its key is looked up on
    // the agent's account. A `pq` that is present and does not check out fails
    // the whole receipt, same as an invalid agent signature.
    let pqStatus = 'absent';
    if (doc.pq !== undefined) {
        pqStatus = signatureStatus === 'valid' && verifyMlDsa65(doc.pq, statement) ? 'valid' : 'invalid';
    }

    // A pass requires at least one check to have actually run and succeeded.
    // "No check failed" alone is true when both were skipped (hash unchecked,
    // signature absent), which is not the same as the evidence being verified.
    const extensions = checkReceiptExtensions(doc.record, { sellerReceipt, responseBody });
    const anyFailed = hashStatus === 'mismatch' || signatureStatus === 'invalid' || pqStatus === 'invalid' || !extensions.ok;
    const anyPassed = hashStatus === 'match' || signatureStatus === 'valid';
    // Unsigned: with --allow-unsigned a record passes on its hash alone, which
    // also means a record changed, re-hashed and stripped of its signature
    // passes. By default it does not.
    const signatureMissing = !!requireSignature && signatureStatus === 'absent';
    const unbound = sellerReceipt !== undefined && doc.record?.seller === undefined ? '--seller-receipt was given, but this record binds no seller receipt.'
        : sellerReceipt !== undefined && !extensions.present ? '--seller-receipt needs a record with receipt extensions v1.'
        : responseBody !== undefined && (!extensions.present || doc.record?.response === undefined) ? '--response-body was given, but this record binds no response.'
        : '';
    const ok = !anyFailed && anyPassed && !signatureMissing;
    return {
        ok, verified: ok, cid, mode, hashMatch: hashStatus === 'match', hashStatus, expectedHash: anchoredHash, computedHash, providedHash: expectedHash || '', signatureStatus, signatureScheme, signerKey, statement, declaredStatement, agentId, pqStatus, extensions,
        // Asked to check a file the record does not bind: saying "passed" would mislead.
        ...(!anyFailed && unbound ? { ok: false, verified: false, error: unbound } : {}),
        ...(signatureMissing && !anyFailed && anyPassed ? { error: 'Not signed: the content matches its hash (integrity only), but no agent signature says which key declared it. Pass --allow-unsigned to accept unsigned receipts.' } : {}),
    };
}

// `gateways` may be a single URL string (back-compat for direct callers)
// or an array tried in order. On a 404, the SAME gateway is retried up to
// `retries` times with a flat backoff before moving to the next gateway -
// a 404 can mean "not propagated to this gateway yet", which a moment's
// wait often resolves, unlike a real 4xx/5xx or network failure, which
// moves on immediately since retrying the same gateway won't help.
// `sleepFn` exists only so tests don't have to sit through real backoff.
async function fetchAndVerifyCid(cid, gateways = 'https://gateway.pinata.cloud', fetchFn = globalThis.fetch, opts = {}) {
    const list = Array.isArray(gateways) ? gateways : [gateways];
    const retries = Number.isInteger(opts.retries) && opts.retries >= 0 ? opts.retries : 2;
    const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 8000;
    const sleep = opts.sleepFn || ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    const BACKOFF_MS = 300;

    // The gateway is not trusted to serve the bytes of the CID it was asked
    // for: the CID is recomputed from the served bytes (cidV0OfSmallFile, the
    // same check as `nirium cid`). Audit Trail returns CIDv0 (Qm...) only.
    if (!/^Qm[1-9A-HJ-NP-Za-km-z]{44}$/.test(String(cid))) {
        return {
            ok: false, verified: false, cid, hashMatch: false, expectedHash: '', computedHash: '', signatureStatus: 'absent',
            availability: 'invalid_cid',
            error: 'Only CIDv0 (Qm...) CIDs, as the Audit Trail node returns them, can be checked against the served bytes',
            attempts: [],
        };
    }

    const attempts = [];
    for (const gatewayUrl of list) {
        const url = `${gatewayUrl.replace(/\/$/, '')}/ipfs/${cid}`;
        for (let attempt = 0; attempt <= retries; attempt += 1) {
            if (attempt > 0) await sleep(BACKOFF_MS);
            try {
                const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
                if (res.status === 404) {
                    attempts.push({ gateway: gatewayUrl, attempt, status: 404 });
                    continue; // worth retrying THIS gateway: may just not be propagated yet
                }
                if (!res.ok) {
                    attempts.push({ gateway: gatewayUrl, attempt, status: res.status });
                    break; // a real error from this gateway - try the next one, not more retries here
                }
                const bytes = Buffer.from(await res.arrayBuffer());
                let served;
                try {
                    served = cidV0OfSmallFile(bytes);
                } catch (err) {
                    served = `unreadable (${err?.message || err})`;
                }
                if (served !== cid) {
                    // Wrong bytes will not become right on a retry: next gateway.
                    attempts.push({ gateway: gatewayUrl, attempt, status: 200, cidMismatch: true, error: `served bytes do not match the CID (they hash to ${served})` });
                    break;
                }
                // These are the bytes of the CID: from here on, a problem is in the file, not in the gateway.
                const source = { cidMatch: true, gateway: gatewayUrl, attempts: [...attempts, { gateway: gatewayUrl, attempt, status: 200 }] };
                let doc, result;
                try {
                    doc = parseStrictJson(bytes.toString('utf8'));
                    result = { ...verifyAuditDocument(doc, cid, opts), ...source };
                } catch (err) {
                    return {
                        ok: false, verified: false, cid, hashMatch: false, expectedHash: '', computedHash: '', signatureStatus: 'absent',
                        availability: 'unreadable', error: `The file is not a receipt that can be read: ${err?.message || err}`, ...source,
                    };
                }
                if (result.pqStatus === 'valid') {
                    result.pqRegistration = await checkPqRegistration(doc, fetchFn, { horizonUrl: opts.horizonUrl, timeoutMs });
                }
                // --require-pq: pass only with a valid pq whose key is the account's first and was registered before the anchor.
                if (opts.requirePq && result.ok && !(result.pqStatus === 'valid' && result.pqRegistration?.status === 'before-anchor')) {
                    result.ok = false;
                    result.verified = false;
                    result.error = result.pqStatus === 'absent'
                        ? 'No post-quantum signature (pq) in this receipt, and --require-pq was given.'
                        : 'The post-quantum key is not the first one the signer\'s account registered, before this receipt (see PQ KEY), and --require-pq was given.';
                }
                return result;
            } catch (err) {
                attempts.push({ gateway: gatewayUrl, attempt, error: err?.message || String(err) });
                break; // network-level failure (unreachable, timeout) - try the next gateway
            }
        }
    }

    // Every gateway exhausted without a usable (200) response. All-404
    // means the content plausibly just isn't propagated anywhere yet -
    // a different situation from a gateway being unreachable or erroring,
    // which this reports distinctly so a caller doesn't read "not found
    // anywhere" as "the hash doesn't match" (it was never fetched at all).
    const allNotFound = attempts.length > 0 && attempts.every((a) => a.status === 404);
    const cidMismatch = attempts.some((a) => a.cidMismatch);
    return {
        ok: false, verified: false, cid, cidMatch: false, hashMatch: false, expectedHash: '', computedHash: '', signatureStatus: 'absent',
        availability: allNotFound ? 'not_yet_available' : cidMismatch ? 'cid_mismatch' : 'gateway_error',
        error: allNotFound
            ? `CID not found on ${list.length} gateway(s) after ${retries} retr${retries === 1 ? 'y' : 'ies'} each - it may not be propagated yet, not necessarily wrong`
            : cidMismatch
                ? `No gateway served bytes that match the CID - a gateway served different content; see attempts`
                : `Could not fetch the CID from any of ${list.length} gateway(s) - see attempts for each failure`,
        attempts,
    };
}

// Long enough for every line below; a longer one is text from the receipt pushing the rest off the screen.
const MAX_LINE = 500;
function formatVerifyOutput(result) {
    const lines = [];
    lines.push(`🔍 Nirium Audit Verifier`);
    if (result.cid) lines.push(`CID:            ${result.cid}`);
    lines.push(`--------------------------------------------------`);

    // The document was never fetched at all (every gateway failed), so
    // there is no hash or signature to report on - printing those sections
    // would show a false "MISMATCH" for a CID that was simply never
    // retrieved. `availability` tells apart "not found anywhere yet"
    // (may just not be propagated) from an actual gateway/network error.
    if (result.hashStatus === undefined && result.error) {
        lines.push(result.availability === 'not_yet_available'
            ? `ℹ NOT YET AVAILABLE: ${result.error}`
            : result.availability === 'cid_mismatch' || result.availability === 'invalid_cid'
                ? `❌ CID:              ${result.error}`
                : result.availability === 'unreadable'
                    ? `❌ CONTENT:          ${result.error}`
                : `❌ GATEWAY ERROR:     ${result.error}`);
        if (Array.isArray(result.attempts) && result.attempts.length > 0) {
            lines.push(`--------------------------------------------------`);
            lines.push('Attempts:');
            for (const a of result.attempts) {
                lines.push(`   ${a.gateway} (try ${a.attempt + 1}): ${a.error ? a.error : `HTTP ${a.status}`}`);
            }
        }
        lines.push(`--------------------------------------------------`);
        lines.push(result.availability === 'not_yet_available'
            ? `❌ NOT YET AVAILABLE (not a hash mismatch - try again shortly, or add --gateway for another source)`
            : result.availability === 'cid_mismatch'
                ? `❌ VERIFICATION FAILED (a gateway served content that is not this CID)`
                : result.availability === 'invalid_cid'
                    ? `❌ VERIFICATION FAILED (not a CIDv0)`
                    : result.availability === 'unreadable'
                        ? `❌ VERIFICATION FAILED (these are the bytes of this CID, but not a readable receipt)`
                    : `❌ VERIFICATION FAILED (could not reach the content, not a hash mismatch)`);
        return lines.map((l) => printable(l, MAX_LINE)).join('\n');
    }

    if (result.cidMatch) lines.push(`✔ CID:         MATCH (recomputed from the bytes served by ${result.gateway})`);
    if (result.hashStatus === 'unchecked') {
        lines.push(`ℹ HASH:        NOT CHECKED (hash-only anchor: ${result.expectedHash.slice(0, 16)}...)`);
        lines.push(`   Pass --hash <hex> or --evidence <file> to compare it with your original evidence.`);
    } else if (result.hashMatch) {
        lines.push(`✔ HASH:        MATCH (${result.expectedHash.slice(0, 16)}...)${result.mode === 'hash-only' ? ' [hash-only]' : ''}`);
    } else {
        // Name each hash once: the anchored one, the one recomputed from the
        // record (only when it differs, i.e. the record itself was changed),
        // and the one passed with --hash/--evidence. Before, a record that was
        // intact but did not match --hash printed the anchored hash twice.
        const parts = [`Anchored: ${result.expectedHash}`];
        if (result.mode === 'record' && result.computedHash && result.computedHash !== result.expectedHash) {
            parts.push(`Recomputed from record: ${result.computedHash}`);
        }
        if (result.providedHash) parts.push(`Yours (--hash/--evidence): ${result.providedHash}`);
        lines.push(`❌ HASH:        MISMATCH (${parts.join(', ')})`);
    }
    if (result.signatureStatus === 'valid') {
        lines.push(`✔ SIGNATURE:   VALID${result.signatureScheme === 'sep53' ? ' (SEP-53)' : ''} (Signed by ${result.signerKey})`);
        if (result.statement) lines.push(`   Statement:  ${result.statement}`);
        // The label is outside the signed statement, and the node keeps it to 64 characters.
        if (result.agentId) lines.push(`   Agent ID:   ${printable(result.agentId, 64)} (a label, not signed)`);
    } else if (result.signatureStatus === 'invalid') {
        lines.push(`❌ SIGNATURE:   INVALID (Signature check failed for key ${show(result.signerKey)})`);
    } else {
        lines.push(`ℹ SIGNATURE:   ABSENT (No agent attestation embedded)`);
    }
    if (result.pqStatus === 'valid') {
        lines.push(`✔ PQ SIGNATURE: VALID (ML-DSA-65, NIST FIPS 204, same statement)`);
        const reg = result.pqRegistration;
        if (reg?.status === 'before-anchor') {
            lines.push(`✔ PQ KEY:      REGISTERED by ${result.signerKey} on ${reg.registeredAt}, before the anchor (tx ${reg.txHash})`);
        } else if (reg?.status === 'after-anchor') {
            lines.push(`⚠ PQ KEY:      registered on ${reg.registeredAt}, AFTER this receipt (tx ${reg.txHash}): the pq signature does not protect this receipt`);
        } else if (reg?.status === 'not-first') {
            lines.push(`⚠ PQ KEY:      NOT THE ACCOUNT'S KEY: ${result.signerKey} registered a different post-quantum key first, on ${reg.registeredAt} (tx ${reg.txHash}). Only the first one counts, so the pq signature does not protect this receipt`);
        } else if (reg?.status === 'not-found') {
            lines.push(`⚠ PQ KEY:      NOT REGISTERED on ${result.signerKey}: the pq signature is not tied to the signer`);
        } else if (reg) {
            lines.push(`ℹ PQ KEY:      NOT CHECKED (${reg.error || 'Horizon unavailable'})`);
        }
    } else if (result.pqStatus === 'invalid') {
        lines.push(`❌ PQ SIGNATURE: INVALID (ML-DSA-65 check failed, or no valid agent signature next to it)`);
    }
    if (result.extensions?.present) {
        lines.push(result.extensions.ok ? `✔ EXTENSIONS:  VALID (receipt extensions v1)` : `❌ EXTENSIONS:  INVALID (receipt extensions v1)`);
        for (const c of result.extensions.checks) {
            if (!c.ok) lines.push(`   ❌ ${c.name}${c.detail ? `: ${c.detail}` : ''}`);
            else if (c.name.includes('NOT checked')) lines.push(`   ℹ ${c.name}`);
        }
    }
    lines.push(`--------------------------------------------------`);
    if (result.error) {
        lines.push(`❌ ERROR:       ${result.error}`);
    } else if (result.ok) {
        const only = result.signatureStatus !== 'valid' ? ' (integrity only: no signature says which key declared it)'
            : result.hashStatus === 'unchecked' ? ' (a signed hash: nothing else in the file was checked)' : '';
        lines.push(`✅ VERIFICATION PASSED${only}`);
    } else if (result.hashStatus === 'unchecked' && result.signatureStatus === 'absent') {
        lines.push(`❌ NOTHING VERIFIED (pass --hash, --evidence, or anchor with an agent signature)`);
    } else {
        lines.push(`❌ VERIFICATION FAILED`);
    }
    return lines.map((l) => printable(l, MAX_LINE)).join('\n');
}

// ═══════════════════════════════════════════════════════════════
// cid — CIDv0 of a small file, computed locally
// ═══════════════════════════════════════════════════════════════
//
// A receipt is one IPFS block: a dag-pb node wrapping a UnixFS File whose data
// is the whole document (files up to 256 KiB fit in one block). Its CIDv0 is
// base58btc(0x12 0x20 || sha256(node)), the same result `ipfs add` gives with its
// defaults (CIDv0, 256 KiB chunks). Checked on 21 Nov 2026 against three real
// mainnet receipts. No IPFS library needed.

const UNIXFS_BLOCK_BYTES = 262144;
const BASE58_ALPHABET = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';

function protobufVarint(n) {
    const out = [];
    while (n >= 0x80) { out.push((n & 0x7f) | 0x80); n = Math.floor(n / 128); }
    out.push(n);
    return Buffer.from(out);
}

function protobufBytesField(tag, buf) {
    return Buffer.concat([Buffer.from([tag]), protobufVarint(buf.length), buf]);
}

function base58btc(buf) {
    let n = BigInt('0x' + buf.toString('hex'));
    let out = '';
    while (n > 0n) { out = BASE58_ALPHABET[Number(n % 58n)] + out; n /= 58n; }
    for (const b of buf) { if (b !== 0) break; out = '1' + out; }
    return out;
}

function cidV0OfSmallFile(bytes) {
    if (bytes.length === 0) throw new Error('The file is empty.');
    if (bytes.length > UNIXFS_BLOCK_BYTES) {
        throw new Error(`The file is ${bytes.length} bytes; this check covers single-block files up to ${UNIXFS_BLOCK_BYTES} bytes (every Audit Trail receipt fits).`);
    }
    const unixfs = Buffer.concat([Buffer.from([0x08, 0x02]), protobufBytesField(0x12, bytes), Buffer.from([0x18]), protobufVarint(bytes.length)]);
    const node = protobufBytesField(0x0a, unixfs);
    const digest = crypto.createHash('sha256').update(node).digest();
    return base58btc(Buffer.concat([Buffer.from([0x12, 0x20]), digest]));
}

function executeCidCommand(file, options) {
    let cid;
    try {
        cid = cidV0OfSmallFile(fs.readFileSync(file));
    } catch (err) {
        const error = err?.code === 'ENOENT' ? `File not found: ${file}` : (err?.message || String(err));
        if (options.json) console.log(JSON.stringify({ ok: false, error }));
        else console.error(`❌ ${error}`);
        process.exit(1);
    }
    const expected = options.expect ? String(options.expect).trim() : undefined;
    const matches = expected === undefined ? undefined : cid === expected;
    if (options.json) {
        console.log(JSON.stringify({ ok: matches !== false, cid, ...(expected ? { expected, matches } : {}) }, null, 2));
    } else {
        console.log(`CID: ${cid}`);
        if (expected) console.log(matches ? `✔ MATCH: this file is the document behind ${expected}` : `❌ MISMATCH: expected ${expected}`);
    }
    if (matches === false) process.exit(1);
}

// Writes the anchored document to `file`, byte for byte. Uses the `document` the
// node returns; older nodes don't return it, so fall back to the gateway, which
// serves the same bytes. Only writes when the bytes give back the anchored CID.
async function saveReceiptCopy(data, file) {
    const fromDocument = data.document && typeof data.document === 'object';
    let bytes;
    try {
        if (fromDocument) {
            bytes = Buffer.from(JSON.stringify(data.document), 'utf8');
        } else {
            const url = data.gatewayUrl || `https://nirium.myfilebase.com/ipfs/${data.cid}`;
            const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
            if (!res.ok) throw new Error(`gateway answered HTTP ${res.status}`);
            bytes = Buffer.from(await res.arrayBuffer());
        }
        const cid = cidV0OfSmallFile(bytes);
        if (cid !== data.cid) return { path: file, saved: false, cid, error: `the copy gives ${cid}, not ${data.cid}; not saved` };
        fs.writeFileSync(file, bytes);
        return { path: file, saved: true, cid, source: fromDocument ? 'response' : 'gateway' };
    } catch (err) {
        return { path: file, saved: false, error: err?.message || String(err) };
    }
}

// ═══════════════════════════════════════════════════════════════
// anchor — anchor a hash or small record to IPFS via the Audit Trail node
// ═══════════════════════════════════════════════════════════════

const ANCHOR_MAX_RECORD_BYTES = 8 * 1024;

// `nirium anchor` deliberately has no `--network` flag: the agent box
// decides its own network (STELLAR_NETWORK) and the server already
// rejects a `network` field in the body. A client-side flag here would
// only ever be ignored, which is worse than not having it.
async function executeAnchorCommand(options) {
    const fail = (error, hint) => {
        if (options.json) {
            console.log(JSON.stringify({ ok: false, error, ...(hint ? { hint } : {}) }));
        } else {
            console.error(`❌ Error: ${error}${hint ? `\n   ${hint}` : ''}`);
        }
        process.exit(1);
    };

    const given = ['file', 'hash', 'record'].filter((k) => options[k] !== undefined);
    if (given.length === 0) {
        fail('Provide exactly one of --file, --hash, or --record.');
        return;
    }
    if (given.length > 1) {
        fail(`--${given[0]} and --${given[1]} were both given - use exactly one.`);
        return;
    }

    const body = {};
    if (options.file !== undefined) {
        let fileBuf;
        try {
            fileBuf = fs.readFileSync(options.file);
        } catch (err) {
            fail(`Could not read --file '${options.file}': ${err?.message || String(err)}`);
            return;
        }
        body.hash = crypto.createHash('sha256').update(fileBuf).digest('hex');
    } else if (options.hash !== undefined) {
        try {
            body.hash = normalizeHashInput(options.hash);
        } catch (err) {
            fail(err.message);
            return;
        }
    } else {
        let record;
        try {
            record = JSON.parse(options.record);
        } catch (err) {
            fail(`--record is not valid JSON: ${err?.message || String(err)}`);
            return;
        }
        if (typeof record !== 'object' || record === null || Array.isArray(record)) {
            fail('--record must be a JSON object, e.g. \'{"order":"A-12"}\'');
            return;
        }
        // Mirrors the server's own 8KB limit (MAX_RECORD_BYTES in
        // auditRoutes.ts) so an oversized record fails locally, before any
        // network call, instead of round-tripping for a 413.
        const raw = JSON.stringify(record);
        if (Buffer.byteLength(raw, 'utf8') > ANCHOR_MAX_RECORD_BYTES) {
            fail(`--record exceeds ${ANCHOR_MAX_RECORD_BYTES / 1024}KB - anchor a sha-256 hash instead (--hash or --file).`);
            return;
        }
        body.record = record;
    }

    if (options.tx !== undefined) body.txHash = options.tx;
    if (options.tag !== undefined) body.tag = options.tag;

    const agentAttestation = await maybeBuildAgentAttestation(options, body, fail);
    if (agentAttestation === 'failed') return; // fail() already called and exited
    if (agentAttestation) body.agent = agentAttestation;

    const pqAttestation = maybeBuildPqAttestation(options, body, agentAttestation, fail);
    if (pqAttestation === 'failed') return; // fail() already called and exited
    if (pqAttestation) body.pq = pqAttestation;

    let response;
    try {
        response = await fetch(`${options.url}/api/audit/log`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(20_000),
        });
    } catch (err) {
        const msg = (err?.name === 'TimeoutError' || err?.name === 'AbortError')
            ? `Timed out waiting for ${options.url}/api/audit/log`
            : `Agent unreachable at ${options.url}: ${err?.message || String(err)}`;
        fail(msg);
        return;
    }

    let data = null;
    try {
        data = await response.json();
    } catch { /* empty or non-JSON body */ }

    if (!response.ok) {
        fail(data?.error || `Agent returned HTTP ${response.status}`, data?.sign ? `Sign this statement instead: ${data.sign}` : undefined);
        return;
    }

    // Same rule as the SDK's anchorAuditRecord({ pqSigner }): a node that does not
    // confirm the pq block (one that predates pq) anchored the receipt without it.
    if (body.pq && data?.pqAttested !== true) {
        fail(`The node anchored ${data?.cid || 'the receipt'} but did not confirm the post-quantum signature (no pqAttested), `
            + 'so that receipt carries no pq block. The node may predate post-quantum support.');
        return;
    }

    const saved = options.save ? await saveReceiptCopy(data, options.save) : undefined;
    if (saved && !saved.saved) process.exitCode = 1;

    if (options.json) {
        console.log(JSON.stringify({ ok: true, ...data, ...(saved ? { saved } : {}) }, null, 2));
        return;
    }

    console.log('✅ Anchored to IPFS');
    console.log(`   CID:            ${data.cid}`);
    console.log(`   Content sha256: ${data.content_sha256}`);
    if (data.gatewayUrl) console.log(`   Gateway URL:    ${data.gatewayUrl}`);
    if (data.attestedBy) console.log(`   Attested by:    ${data.attestedBy}`);
    if (data.pqAttested) console.log(`   Post-quantum:   ML-DSA-65 signature stored (key id ${pqKeyIdHex(Buffer.from(body.pq.key, 'base64'))})`);
    console.log(`   Anchored at:    ${data.anchoredAt}`);
    if (saved?.saved) {
        console.log(`   Saved copy:     ${saved.path} (gives back ${saved.cid})`);
    } else if (saved) {
        console.log(`   ⚠ Not saved:    ${saved.error}`);
    }
    console.log(`\n   Verify independently: nirium verify ${data.cid}`);
    if (saved?.saved) console.log(`   Check your copy any time: nirium cid ${saved.path} --expect ${data.cid}`);
}

// Returns the `agent` object for the request body, `undefined` when
// `--sign` was not passed, or the string 'failed' when fail() already
// ran (caller must return without doing anything else).
//
// Signs locally and never sends the secret key anywhere - only the
// resulting signature and the derived public key leave this process.
// The statement signed, `nirium-audit-v1:<content_sha256>`, must match
// exactly what the server itself computes as contentSha before it
// verifies: the hash as-is for `--hash`/`--file` (already normalized to
// lowercase hex at this point), or sha-256 of the record's JSON text for
// `--record` - never the file's own content, which the server never sees.
async function maybeBuildAgentAttestation(options, body, fail) {
    if (!options.sign) return undefined;

    let secretKey;
    if (options.keyEnv !== undefined) {
        secretKey = process.env[options.keyEnv];
        if (!secretKey) {
            fail(`--key-env ${options.keyEnv} is not set (or is empty) in the environment.`);
            return 'failed';
        }
    } else {
        secretKey = loadConfig().secretKey;
        if (!secretKey) {
            fail('--sign needs a key: run `nirium config set secretKey`, or pass --key-env <VAR> '
                + 'with the secret key in that environment variable.');
            return 'failed';
        }
    }

    let keypair;
    try {
        keypair = Keypair.fromSecret(secretKey);
    } catch (err) {
        fail(`--sign: invalid Stellar secret key - ${err?.message || String(err)}`);
        return 'failed';
    }

    const contentSha = body.hash
        ? body.hash
        : crypto.createHash('sha256').update(JSON.stringify(body.record)).digest('hex');
    const statement = `nirium-audit-v1:${contentSha}`;
    const signature = Buffer.from(keypair.sign(Buffer.from(statement, 'utf8'))).toString('base64');

    return { key: keypair.publicKey(), signature };
}

// ═══════════════════════════════════════════════════════════════
// pq — post-quantum (ML-DSA-65) key: keygen, id, register, and the
// `anchor --pq` signature. Same statement as --sign, same registration
// rule as `verify` (manage_data nirium-pq-v1 = sha-256 of the raw key,
// only the account's first registration counts).
// ═══════════════════════════════════════════════════════════════

const PQ_SEED_RE = /^[0-9a-fA-F]{64}$/;

function pqKeysFromSeed(seedHex) {
    const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(Buffer.from(seedHex, 'hex')));
    return { publicKey, secretKey };
}

function pqKeyIdHex(publicKey) {
    return crypto.createHash('sha256').update(Buffer.from(publicKey)).digest('hex');
}

function jsonAwareFail(options) {
    return (error, hint) => {
        if (options.json) {
            console.log(JSON.stringify({ ok: false, error, ...(hint ? { hint } : {}) }));
        } else {
            console.error(`❌ Error: ${error}${hint ? `\n   ${hint}` : ''}`);
        }
        process.exit(1);
    };
}

// The seed (64 hex chars) from --pq-seed-env or the config store, or 'failed'
// after fail(). The seed is a secret: it is never printed and never sent.
function resolvePqSeed(options, fail) {
    let seed;
    let from;
    if (options.pqSeedEnv !== undefined) {
        from = `--pq-seed-env ${options.pqSeedEnv}`;
        seed = process.env[options.pqSeedEnv];
        if (!seed) {
            fail(`${from} is not set (or is empty) in the environment.`);
            return 'failed';
        }
    } else {
        from = 'the config store (pqSeed)';
        seed = loadConfig().pqSeed;
        if (!seed) {
            fail('No post-quantum key: run `nirium pq keygen` once, or pass --pq-seed-env <VAR> with a 64-hex-char ML-DSA-65 seed.');
            return 'failed';
        }
    }
    seed = String(seed).trim();
    if (!PQ_SEED_RE.test(seed)) {
        fail(`The post-quantum seed in ${from} is not 64 hex characters.`);
        return 'failed';
    }
    return seed.toLowerCase();
}

// The `pq` block for the request body, undefined without --pq/--pq-seed-env,
// or 'failed' after fail(). Signs the same statement as --sign, locally.
function maybeBuildPqAttestation(options, body, agentAttestation, fail) {
    if (!options.pq && options.pqSeedEnv === undefined) return undefined;
    if (!agentAttestation) {
        fail('--pq needs --sign: the node takes a post-quantum signature only next to an ed25519 one, '
            + 'from the account that registered the key.');
        return 'failed';
    }
    const seed = resolvePqSeed(options, fail);
    if (seed === 'failed') return 'failed';
    const keys = pqKeysFromSeed(seed);
    const contentSha = body.hash
        ? body.hash
        : crypto.createHash('sha256').update(JSON.stringify(body.record)).digest('hex');
    const msg = Buffer.from(`nirium-audit-v1:${contentSha}`, 'utf8');
    const signature = ml_dsa65.sign(msg, keys.secretKey);
    if (!ml_dsa65.verify(signature, msg, keys.publicKey)) {
        fail('--pq: the post-quantum signature did not verify locally. Nothing was sent.');
        return 'failed';
    }
    return {
        alg: 'ml-dsa-65',
        key: Buffer.from(keys.publicKey).toString('base64'),
        signature: Buffer.from(signature).toString('base64'),
    };
}

async function executePqKeygenCommand(options) {
    const fail = jsonAwareFail(options);
    const config = loadConfig();
    if (config.pqSeed && !options.force) {
        fail('A post-quantum key already exists in ~/.niriumrc.json (pqSeed). Only the first key your account registers counts, so keep it. '
            + 'Pass --force only if that key was never registered.');
        return;
    }
    const seed = crypto.randomBytes(32).toString('hex');
    const keyId = pqKeyIdHex(pqKeysFromSeed(seed).publicKey);
    saveConfig({ ...config, pqSeed: seed });
    if (options.json) {
        console.log(JSON.stringify({ ok: true, alg: 'ml-dsa-65', keyId, stored: CONFIG_FILE }, null, 2));
        return;
    }
    console.log('✅ Post-quantum key created (ML-DSA-65, NIST FIPS 204)');
    console.log(`   Key id:   ${keyId}  (sha-256 of the public key)`);
    console.log(`   Stored:   ${CONFIG_FILE} (pqSeed, file mode 600). The 32-byte seed rebuilds the key: back up that file.`);
    console.log('\n   Next: register it on your Stellar account, once: nirium pq register');
}

async function executePqIdCommand(options) {
    const fail = jsonAwareFail(options);
    const seed = resolvePqSeed(options, fail);
    if (seed === 'failed') return;
    const keyId = pqKeyIdHex(pqKeysFromSeed(seed).publicKey);
    if (options.json) {
        console.log(JSON.stringify({ ok: true, alg: 'ml-dsa-65', keyId }, null, 2));
        return;
    }
    console.log(`ml-dsa-65 key id: ${keyId}`);
}

// The account's first successful nirium-pq-v1 registration, read from Horizon.
// { status: 'found', value, txHash, registeredAt } | { status: 'none' }
// | { status: 'no-account' } | { status: 'unknown', error }
async function findFirstPqRegistration(base, account, fetchFn, { timeoutMs = 8000, maxPages = 25 } = {}) {
    let url = `${base}/accounts/${account}/operations?order=asc&limit=200`;
    try {
        for (let page = 0; url && page < maxPages; page += 1) {
            const res = await fetchFn(url, { signal: AbortSignal.timeout(timeoutMs) });
            if (res.status === 404) return { status: 'no-account' };
            if (!res.ok) return { status: 'unknown', error: `Horizon answered ${res.status}` };
            const body = await res.json();
            const records = body?._embedded?.records;
            // Without the list nothing was read, which is not the same as "not registered".
            if (!Array.isArray(records)) return { status: 'unknown', error: 'Horizon answered without a list of operations' };
            const first = records.find((op) => op.type === 'manage_data' && op.name === PQ_REGISTRATION_KEY
                && typeof op.value === 'string' && op.value !== ''
                && op.transaction_successful !== false && op.source_account === account);
            if (first) return { status: 'found', value: first.value, txHash: first.transaction_hash, registeredAt: first.created_at };
            if (records.length < 200) return { status: 'none' };
            url = body && body._links && body._links.next && body._links.next.href;
        }
        return { status: 'unknown', error: `account history longer than ${maxPages * 200} operations, not fully read` };
    } catch (err) {
        return { status: 'unknown', error: err?.message || String(err) };
    }
}

async function executePqRegisterCommand(options) {
    const fail = jsonAwareFail(options);
    const network = options.network;
    const passphrase = network === 'stellar:pubnet' ? Networks.PUBLIC : Networks.TESTNET;
    if (network === 'stellar:pubnet' && !options.yesMainnet) {
        fail('Registering on stellar:pubnet is a real transaction and locks one base reserve of your own XLM until the entry is removed. '
            + 'Pass --yes-mainnet to confirm. Nothing was sent.');
        return;
    }
    const fee = Number(options.fee);
    if (!Number.isInteger(fee) || fee < 100) {
        fail(`--fee must be a whole number of stroops, 100 or more (got "${options.fee}").`);
        return;
    }

    let secretKey;
    if (options.keyEnv !== undefined) {
        secretKey = process.env[options.keyEnv];
        if (!secretKey) {
            fail(`--key-env ${options.keyEnv} is not set (or is empty) in the environment.`);
            return;
        }
    } else {
        secretKey = loadConfig().secretKey;
        if (!secretKey) {
            fail('pq register needs the account\'s key: run `nirium config set secretKey`, or pass --key-env <VAR>.');
            return;
        }
    }
    let keypair;
    try {
        keypair = Keypair.fromSecret(secretKey);
    } catch (err) {
        fail(`invalid Stellar secret key - ${err?.message || String(err)}`);
        return;
    }

    const seed = resolvePqSeed(options, fail);
    if (seed === 'failed') return;
    const keyId = pqKeyIdHex(pqKeysFromSeed(seed).publicKey);
    const wanted = Buffer.from(keyId, 'hex').toString('base64');
    const account = keypair.publicKey();
    const base = (options.horizon || HORIZON_BY_NETWORK[network]).replace(/\/+$/, '');

    const first = await findFirstPqRegistration(base, account, globalThis.fetch);
    if (first.status === 'unknown') {
        fail(`Could not read ${account}'s history on ${base}: ${first.error}. Nothing was sent.`);
        return;
    }
    if (first.status === 'no-account') {
        fail(`Account ${account} does not exist on ${network}. Fund it first. Nothing was sent.`);
        return;
    }
    if (first.status === 'found') {
        if (first.value !== wanted) {
            fail(`${account} already registered a different post-quantum key first (tx ${first.txHash}, ${first.registeredAt}). `
                + 'Only the first key counts, so registering this one would not protect your receipts. Nothing was sent.');
            return;
        }
        const result = { ok: true, alreadyRegistered: true, account, network, keyId, txHash: first.txHash, registeredAt: first.registeredAt };
        if (options.json) {
            console.log(JSON.stringify(result, null, 2));
            return;
        }
        console.log('✅ Already registered: this is the account\'s first post-quantum key');
        console.log(`   Account:        ${account}`);
        console.log(`   Key id:         ${keyId}`);
        console.log(`   Registered at:  ${first.registeredAt} (tx ${first.txHash})`);
        return;
    }

    let submitted;
    let registeredAt;
    try {
        const server = new Horizon.Server(base, { allowHttp: base.startsWith('http://') });
        const source = await server.loadAccount(account);
        const tx = new TransactionBuilder(source, { fee: String(fee), networkPassphrase: passphrase })
            .addOperation(Operation.manageData({ name: PQ_REGISTRATION_KEY, value: Buffer.from(keyId, 'hex') }))
            .setTimeout(120)
            .build();
        tx.sign(keypair);
        submitted = await server.submitTransaction(tx);
        const txRes = await globalThis.fetch(`${base}/transactions/${submitted.hash}`, { signal: AbortSignal.timeout(8000) });
        if (txRes.ok) registeredAt = (await txRes.json()).created_at;
    } catch (err) {
        const codes = err?.response?.data?.extras?.result_codes;
        fail(`The registration transaction failed: ${codes ? JSON.stringify(codes) : (err?.message || String(err))}`);
        return;
    }

    const result = { ok: true, alreadyRegistered: false, account, network, keyId, txHash: submitted.hash, ledger: submitted.ledger, registeredAt: registeredAt || null };
    if (options.json) {
        console.log(JSON.stringify(result, null, 2));
        return;
    }
    console.log('✅ Post-quantum key registered on your account');
    console.log(`   Account:        ${account} (${network})`);
    console.log(`   Key id:         ${keyId}`);
    console.log(`   Transaction:    ${submitted.hash}${submitted.ledger ? ` (ledger ${submitted.ledger})` : ''}`);
    if (registeredAt) console.log(`   Registered at:  ${registeredAt}`);
    console.log('\n   Receipts you anchor from now on with `nirium anchor --sign --pq` carry a pq signature that');
    console.log('   `nirium verify --require-pq` accepts. Keep the seed: a key registered later does not count.');
}

// ═══════════════════════════════════════════════════════════════
// report — summaries and exports from the Reporting node
// ═══════════════════════════════════════════════════════════════

function buildQueryString(params) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    }
    const str = qs.toString();
    return str ? `?${str}` : '';
}

async function fetchReportJson(url, fail) {
    let response;
    try {
        response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    } catch (err) {
        const msg = (err?.name === 'TimeoutError' || err?.name === 'AbortError')
            ? `Timed out waiting for ${url}`
            : `Agent unreachable: ${err?.message || String(err)}`;
        fail(msg);
        return null;
    }
    let data = null;
    try {
        data = await response.json();
    } catch { /* empty or non-JSON body */ }
    if (!response.ok) {
        fail(data?.error || `Agent returned HTTP ${response.status}`);
        return null;
    }
    return data;
}

// The most rows the server puts in one export. It does not say when it left some out.
const REPORT_EXPORT_CAP = 1000;

// Amounts are added as integers of 7 decimals, like the ledger, not as floats.
function amountToUnits(amount) {
    const match = /^(\d+)(?:\.(\d{1,7}))?$/.exec(String(amount));
    if (!match) throw new Error(`the node sent an amount that cannot be read: ${JSON.stringify(amount)}`);
    return BigInt(match[1] + (match[2] || '').padEnd(7, '0'));
}

function unitsToAmount(units) {
    const digits = String(units).padStart(8, '0');
    return `${digits.slice(0, -7)}.${digits.slice(-7)}`.replace(/0{1,5}$/, '');
}

// Row count and total amount per group: { x402: { count, units } }
function addUpRows(rows, groupKey, amountKey) {
    const groups = {};
    for (const row of rows) {
        const group = (groups[row[groupKey]] ??= { count: 0, units: 0n });
        group.count += 1;
        group.units += amountToUnits(row[amountKey]);
    }
    return groups;
}

// Compares a summary with the JSON exports ({ payments, payroll, anchors }) for the same period.
function compareSummaryWithExports(summary, exports) {
    const differences = [];
    const notCompared = [];
    const compare = (what, inSummary, inExports) => {
        if (inSummary !== inExports) differences.push({ what, summary: inSummary, exports: inExports });
    };
    const compareAmount = (what, inSummary, units) => compare(what, unitsToAmount(amountToUnits(inSummary)), unitsToAmount(units));
    const comparableRows = (type) => {
        const { rows } = exports[type];
        if (rows.length < REPORT_EXPORT_CAP) return rows;
        notCompared.push({ type, reason: `the export has ${rows.length} rows, the most the server sends, so it may be cut off. Try a shorter --from/--to.` });
        return null;
    };

    const payments = comparableRows('payments');
    if (payments) {
        const { count, totalUsdc, byGateway } = summary.payments;
        const groups = addUpRows(payments, 'gateway', 'amount_usdc');
        compare('payments', count, payments.length);
        for (const gateway of new Set([...Object.keys(byGateway), ...Object.keys(groups)])) {
            compare(`payments (${gateway})`, byGateway[gateway]?.count ?? 0, groups[gateway]?.count ?? 0);
            // A float in the summary, such as 21.390000000000022.
            compareAmount(`USDC paid (${gateway})`, Number(byGateway[gateway]?.totalUsdc ?? 0).toFixed(7), groups[gateway]?.units ?? 0n);
        }
        // The summary rounds this total to cents, so up to half a cent is not a difference.
        const units = Object.values(groups).reduce((sum, group) => sum + group.units, 0n);
        const gap = amountToUnits(totalUsdc) - units;
        if (gap > 50_000n || gap < -50_000n) compareAmount('USDC paid', totalUsdc, units);
    }

    const payroll = comparableRows('payroll');
    if (payroll) {
        const { settledRuns, recipientsPaid, totalsByAsset } = summary.payroll;
        const groups = addUpRows(payroll, 'asset', 'total_amount');
        compare('payroll runs', settledRuns, payroll.length);
        compare('payroll recipients', recipientsPaid, payroll.reduce((sum, row) => sum + row.recipient_count, 0));
        for (const asset of new Set([...Object.keys(totalsByAsset), ...Object.keys(groups)])) {
            compareAmount(`payroll ${asset}`, totalsByAsset[asset] ?? 0, groups[asset]?.units ?? 0n);
        }
    }

    const anchors = comparableRows('anchors');
    if (anchors) compare('anchors', summary.anchors.count, anchors.length);

    return { ok: differences.length === 0 && notCompared.length === 0, differences, notCompared };
}

async function checkReportSummary(summary, options, fail) {
    // The period the node resolved, so that both sides end at the same instant without --to.
    const { from, to } = summary.period;
    const exports = {};
    await Promise.all([...REPORT_EXPORT_TYPES].map(async (type) => {
        const qs = buildQueryString({ type, format: 'json', from, to, limit: REPORT_EXPORT_CAP, network: options.network });
        exports[type] = await fetchReportJson(`${options.url}/api/reporting/export${qs}`, (error) => fail(`export ${type}: ${error}`));
    }));
    try {
        return compareSummaryWithExports(summary, exports);
    } catch (err) {
        fail(`--check could not read the node's answer: ${err.message}`);
    }
}

async function executeReportSummaryCommand(options) {
    const fail = (error) => {
        if (options.json) {
            console.log(JSON.stringify({ ok: false, error }));
        } else {
            console.error(`❌ Error: ${error}`);
        }
        process.exit(1);
    };

    const qs = buildQueryString({ from: options.from, to: options.to, network: options.network });
    const data = await fetchReportJson(`${options.url}/api/reporting/summary${qs}`, fail);
    if (!data) return; // fail() already exited

    const check = options.check ? await checkReportSummary(data, options, fail) : undefined;
    if (check && !check.ok) process.exitCode = 1;

    if (options.json) {
        console.log(JSON.stringify({ ...data, check }, null, 2));
        return;
    }

    console.log('📊 Nirium Reporting Summary');
    console.log(`   Network:  ${data.network}`);
    console.log(`   Period:   ${data.period?.from || '(default window)'} -> ${data.period?.to || 'now'}`);
    console.log(`   Payroll:  ${data.payroll?.settledRuns ?? 0} settled run(s), ${data.payroll?.recipientsPaid ?? 0} recipient(s) paid`);
    for (const [asset, amount] of Object.entries(data.payroll?.totalsByAsset || {})) {
        console.log(`             ${asset}: ${amount}`);
    }
    console.log(`   Payments: ${data.payments?.count ?? 0} receipt(s), ${data.payments?.totalUsdc ?? '0'} USDC total`);
    // Nodes since 8 Nov 2026 send lastAnchoredAt instead of latestCid (the latest
    // anchor is usually someone else's evidence). Older nodes still send latestCid.
    const lastAnchor = data.anchors?.lastAnchoredAt
        ? `last: ${String(data.anchors.lastAnchoredAt).slice(0, 10)}`
        : `latest: ${data.anchors?.latestCid || 'none'}`;
    console.log(`   Anchors:  ${data.anchors?.count ?? 0} (${lastAnchor})`);
    if (Array.isArray(data.warnings) && data.warnings.length > 0) {
        console.log('   ⚠ Warnings:');
        for (const w of data.warnings) console.log(`      - ${w}`);
    }
    if (check) {
        const verdict = check.ok ? '✅ the exports add up to this summary'
            : check.differences.length > 0 ? '❌ the exports do not add up to this summary'
                : '⚠ not everything could be compared';
        console.log(`   Check:    ${verdict}`);
        for (const d of check.differences) console.log(`             ${d.what}: ${d.summary} in the summary, ${d.exports} in the export`);
        for (const n of check.notCompared) console.log(`             ${n.type}: not compared, ${n.reason}`);
    }
    console.log(`\n   ${data.disclaimer || ''}`);
}

const REPORT_EXPORT_TYPES = new Set(['payroll', 'payments', 'anchors']);

async function executeReportExportCommand(type, options) {
    const fail = (error) => {
        if (options.json) {
            console.log(JSON.stringify({ ok: false, error }));
        } else {
            console.error(`❌ Error: ${error}`);
        }
        process.exit(1);
    };

    if (!REPORT_EXPORT_TYPES.has(type)) {
        fail('`type` must be one of: payroll | payments | anchors');
        return;
    }
    if (options.csv && options.json) {
        fail('--csv and --json are mutually exclusive - --csv writes a file, --json prints the response.');
        return;
    }
    if (options.limit !== undefined) {
        const n = Number(options.limit);
        if (!Number.isInteger(n) || n <= 0) {
            fail(`Invalid --limit '${options.limit}': must be a positive integer.`);
            return;
        }
    }

    const format = options.csv ? 'csv' : 'json';
    const qs = buildQueryString({
        type, format, from: options.from, to: options.to, limit: options.limit, network: options.network,
    });
    const url = `${options.url}/api/reporting/export${qs}`;

    if (format === 'csv') {
        let response;
        try {
            response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
        } catch (err) {
            fail(`Agent unreachable: ${err?.message || String(err)}`);
            return;
        }
        if (!response.ok) {
            let data = null;
            try { data = await response.json(); } catch { /* non-JSON error body */ }
            fail(data?.error || `Agent returned HTTP ${response.status}`);
            return;
        }
        const text = await response.text();
        try {
            fs.writeFileSync(options.csv, text);
        } catch (err) {
            fail(`Could not write --csv '${options.csv}': ${err?.message || String(err)}`);
            return;
        }
        console.log(`✅ Wrote ${options.csv}`);
        return;
    }

    const data = await fetchReportJson(url, fail);
    if (!data) return; // fail() already exited

    if (options.json) {
        console.log(JSON.stringify(data, null, 2));
        return;
    }

    // `export anchors` prints one line per anchor: when and on which network,
    // tab-separated. No CID: the public Reporting export stopped returning them
    // on 8 Nov 2026 (an anchor's CID belongs to whoever made it), and this never
    // prints one even if an older node still sends it. Row count and the
    // disclaimer go to stderr so stdout stays clean for piping.
    for (const row of data.rows || []) {
        console.log(type === 'anchors' ? `${row.anchored_at || ''}\t${row.network || ''}` : JSON.stringify(row));
    }
    console.error(`# ${data.rowCount ?? (data.rows || []).length} row(s). ${data.disclaimer || ''}`);
}

program.parse();
