/**
 * `nirium report summary --check` (#528): the exports for a period must add up
 * to the summary of that period. Runs on answers recorded from the testnet node
 * on 26 Dec 2026 (test/fixtures/report), served by a local server.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

const cli = fileURLToPath(new URL('../bin/nirium.js', import.meta.url));
const recorded = (name) => JSON.parse(fs.readFileSync(new URL(`./fixtures/report/${name}.json`, import.meta.url), 'utf8'));

// 21 Oct 12:00 to 24 Oct 12:00 UTC: crosses midnight three times, with rows of the three types.
const PERIOD = 'testnet-2026-10-21';

/** Serves `answers` as a Reporting node and runs `report summary --check` against it. */
async function check(answers, ...args) {
    const requests = [];
    const server = http.createServer((req, res) => {
        const { pathname, searchParams } = new URL(req.url, 'http://localhost');
        requests.push(Object.fromEntries(searchParams));
        const answer = answers[pathname === '/api/reporting/summary' ? 'summary' : searchParams.get('type')];
        res.writeHead(answer.error ? 503 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(answer));
    }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        const child = spawn(process.execPath, [cli, 'report', 'summary', '--check', '--url', `http://127.0.0.1:${server.address().port}`, ...args]);
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', (d) => { stdout += d; });
        child.stderr.on('data', (d) => { stderr += d; });
        const [code] = await once(child, 'close');
        return { code, stdout, stderr, requests };
    } finally {
        server.close();
    }
}

async function checkJson(answers) {
    const { code, stdout } = await check(answers, '--json');
    return { code, ...JSON.parse(stdout).check };
}

describe('report summary --check', { concurrency: 4 }, () => {
    it('a recorded period that crosses midnight UTC adds up', async () => {
        const answers = recorded(PERIOD);
        const r = await check(answers, '--network', 'testnet');
        assert.equal(r.code, 0, r.stdout + r.stderr);
        assert.match(r.stdout, /Check: +✅ the exports add up to this summary/);

        // Each export is asked for the summary's own period and network, and for every row it can give.
        const { from, to } = answers.summary.period;
        const exports = r.requests.filter((q) => q.type);
        assert.deepEqual(exports.map((q) => q.type).sort(), ['anchors', 'payments', 'payroll']);
        for (const q of exports) assert.deepEqual(q, { type: q.type, format: 'json', from, to, limit: '1000', network: 'testnet' });
    });

    it('--json adds `check` to the summary', async () => {
        const answers = recorded(PERIOD);
        const r = await check(answers, '--json');
        assert.equal(r.code, 0, r.stdout + r.stderr);
        assert.deepEqual(JSON.parse(r.stdout), { ...answers.summary, check: { ok: true, differences: [], notCompared: [] } });
    });

    it('an empty period adds up', async () => {
        assert.deepEqual(await checkJson(recorded('testnet-empty')), { code: 0, ok: true, differences: [], notCompared: [] });
    });

    it('an export that stops at midnight UTC is caught, with the exact difference', async () => {
        const answers = recorded(PERIOD);
        answers.payments.rows = answers.payments.rows.filter((row) => row.created_at < '2026-10-24');
        const r = await check(answers);
        assert.equal(r.code, 1);
        assert.match(r.stdout, /❌ the exports do not add up to this summary/);
        assert.match(r.stdout, /payments: 10 in the summary, 7 in the export/);
        assert.match(r.stdout, /USDC paid: 0\.41 in the summary, 0\.26 in the export/);
    });

    it('a wrong amount is caught even when the counts and the rounded total agree', async () => {
        const answers = recorded(PERIOD);
        answers.payments.rows[0].amount_usdc = '0.0500001';
        const r = await checkJson(answers);
        assert.equal(r.code, 1);
        assert.deepEqual(r.differences, [{ what: 'USDC paid (x402)', summary: '0.37', exports: '0.3700001' }]);
    });

    it('a payment moved to another gateway is caught', async () => {
        const answers = recorded(PERIOD);
        answers.payments.rows.find((row) => row.gateway === 'mpp').gateway = 'other';
        const r = await checkJson(answers);
        assert.deepEqual(r.differences, [
            { what: 'payments (mpp)', summary: 2, exports: 1 },
            { what: 'USDC paid (mpp)', summary: '0.04', exports: '0.02' },
            { what: 'payments (other)', summary: 0, exports: 1 },
            { what: 'USDC paid (other)', summary: '0.00', exports: '0.02' },
        ]);
    });

    it('payroll runs, recipients and totals, and anchors, are compared', async () => {
        const answers = recorded(PERIOD);
        answers.payroll.rows.pop();
        answers.anchors.rows.pop();
        const r = await checkJson(answers);
        assert.equal(r.code, 1);
        assert.deepEqual(r.differences, [
            { what: 'payroll runs', summary: 2, exports: 1 },
            { what: 'payroll recipients', summary: 4, exports: 2 },
            { what: 'payroll USDC', summary: '2.00', exports: '1.00' },
            { what: 'anchors', summary: 7, exports: 6 },
        ]);
    });

    it('an export of 1000 rows is reported as not comparable, not as a difference', async () => {
        const answers = recorded(PERIOD);
        answers.anchors.rows = Array(1000).fill(answers.anchors.rows[0]);
        answers.summary.anchors.count = 1204;
        const r = await check(answers);
        assert.equal(r.code, 1);
        assert.match(r.stdout, /⚠ not everything could be compared/);
        assert.match(r.stdout, /anchors: not compared, the export has 1000 rows, the most the server sends, so it may be cut off/);
        assert.doesNotMatch(r.stdout, /1204 in the summary/);
    });

    it('a failed export is an error, never a match', async () => {
        const r = await check({ ...recorded(PERIOD), payroll: { error: 'export source unavailable: timeout' } });
        assert.equal(r.code, 1);
        assert.match(r.stderr, /export payroll: export source unavailable/);
        assert.doesNotMatch(r.stdout, /✅/);
    });
});
