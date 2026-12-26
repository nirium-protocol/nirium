// SPDX-License-Identifier: Apache-2.0
// Starts the pinned nirium-mcp over stdio, the way an MCP client does, and calls its tools.

import { createRequire } from 'node:module';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { getDefaultEnvironment, StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const require = createRequire(import.meta.url);

export interface ToolAnswer {
    isError: boolean;
    /** The tool's JSON answer, or its text when it is not JSON. */
    data: any;
}

export interface NiriumMcp {
    tools(): Promise<string[]>;
    call(name: string, args: Record<string, unknown>): Promise<ToolAnswer>;
    close(): Promise<void>;
}

/** `env` is everything nirium-mcp gets besides PATH and the like: the key and the limits. */
export async function startNiriumMcp(env: Record<string, string>): Promise<NiriumMcp> {
    const transport = new StdioClientTransport({
        command: process.execPath,
        args: [require.resolve('nirium-mcp/dist/index.js')],
        env: { ...getDefaultEnvironment(), ...env },
        stderr: 'ignore',
    });
    const client = new Client({ name: 'nirium-spending-cap-check', version: '0.1.0' });
    await client.connect(transport);
    return {
        async tools() {
            return (await client.listTools()).tools.map((t) => t.name);
        },
        async call(name, args) {
            const res = await client.callTool({ name, arguments: args }) as { isError?: boolean; content: { type: string; text?: string }[] };
            const text = res.content.find((c) => c.type === 'text')?.text ?? '';
            let data: unknown = text;
            try { data = JSON.parse(text); } catch { /* plain text */ }
            return { isError: !!res.isError, data };
        },
        close: () => client.close(),
    };
}
