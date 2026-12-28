# Examples

Each folder has its own README with setup, commands and what it does and doesn't prove. They run on Stellar testnet unless the README says otherwise. Use a throwaway test key, never a mainnet key, while you try things.

New here? Start with [build-private-receipt](./build-private-receipt) for receipts, or [express-x402](./express-x402) for charging.

- [Receipts for money](#receipts-for-money)
- [Receipts for deliveries, documents and events](#receipts-for-deliveries-documents-and-events)
- [Receipts for AI and data](#receipts-for-ai-and-data)
- [Pay x402 APIs](#pay-x402-apis)
- [Charge for your API](#charge-for-your-api)
- [Connect other systems](#connect-other-systems)

## Receipts for money

| Example | Language | What it shows |
|---|---|---|
| [build-invoice-receipts](./build-invoice-receipts) | TypeScript | A signed receipt for every invoice issued, so an edited PDF no longer matches |
| [build-partial-payments](./build-partial-payments) | TypeScript | One invoice paid in parts: how much arrived and how much is pending. Also run on mainnet |
| [build-refund-receipt](./build-refund-receipt) | TypeScript | A refund that names the payment it returns, and why |
| [build-correction-receipt](./build-correction-receipt) | TypeScript | Fix a wrong receipt without rewriting the original |
| [build-charge-receipts](./build-charge-receipts) | TypeScript | One receipt per charge for a seller that settles in batches |
| [build-smart-settlement](./build-smart-settlement) | TypeScript | Check a signed delivery first, then pay over x402 within a daily budget |

## Receipts for deliveries, documents and events

| Example | Language | What it shows |
|---|---|---|
| [build-everyday-receipts](./build-everyday-receipts) | TypeScript | Eleven cases between two parties that don't share a database: quotes, bookings, tickets |
| [build-private-receipt](./build-private-receipt) | TypeScript | Keep the document and publish only its hash |
| [build-audit-hub](./build-audit-hub) | TypeScript | A signed receipt for every file in a folder, and a check that shows which files changed |
| [build-accepted-terms](./build-accepted-terms) | TypeScript | Which version of the terms a customer agreed to before paying |
| [build-proof-of-delivery](./build-proof-of-delivery) | TypeScript | The photo and details stay private, only the hash is public |
| [build-logistics-checkpoints](./build-logistics-checkpoints) | TypeScript | Each party signs its own handoff, so a missing or reordered step shows up |
| [build-iot-readings](./build-iot-readings) | TypeScript | Sensors sign their readings, and one receipt covers the batch |
| [build-tamper-evident-announcements](./build-tamper-evident-announcements) | TypeScript | A page of announcements where any later edit shows |

## Receipts for AI and data

| Example | Language | What it shows |
|---|---|---|
| [build-agent-logbook](./build-agent-logbook) | TypeScript | One signed receipt per task an agent finishes |
| [build-model-provenance](./build-model-provenance) | JavaScript | How a model or dataset was made, kept private, with a public receipt |
| [build-reproducible-notebook](./build-reproducible-notebook) | Python | Inputs, code and outputs of a run in one record |

## Pay x402 APIs

| Example | Language | What it shows |
|---|---|---|
| [langchain-x402-agent](./langchain-x402-agent) | Python | A LangChain agent that pays for an API |
| [openai-agents-x402](./openai-agents-x402) | Python | A tool for the OpenAI Agents SDK, with a cap per payment |
| [google-adk-x402](./google-adk-x402) | Python | A tool for Google's Agent Development Kit, with a cap per payment |
| [crewai-x402](./crewai-x402) | Python | A two-agent crew that finds a paid route and pays it |
| [vercel-ai-sdk-x402](./vercel-ai-sdk-x402) | TypeScript | A Vercel AI SDK tool, with a cap per payment |
| [mastra-x402](./mastra-x402) | TypeScript | A Mastra tool, with a cap per payment |
| [mcp-client-spending-cap](./mcp-client-spending-cap) | TypeScript | nirium-mcp in Claude Code, with a cap per payment |
| [x402-policy-daily-budget](./x402-policy-daily-budget) | TypeScript | A daily budget for each agent, checked before signing |
| [x402-policy-opa](./x402-policy-opa) | TypeScript, Rego | Your Open Policy Agent rules decide each payment before signing |
| [build-payto-proof](./build-payto-proof) | TypeScript | Refuse to pay when the address in the quote isn't the seller's |
| [ml-dsa-account-x402](./ml-dsa-account-x402) | TypeScript | Pay from an account whose only key is post-quantum (ML-DSA-65) |
| [go-x402](./go-x402) | Go | The x402 retry flow in Go; you plug in the transaction builder |
| [rust-x402](./rust-x402) | Rust | A small client that signs and pays, without our SDK |

## Charge for your API

| Example | Language | What it shows |
|---|---|---|
| [express-x402](./express-x402) | TypeScript | One paid route in Express |
| [build-pay-per-call](./build-pay-per-call) | TypeScript | An API that charges per call, and an agent that pays it until its daily budget says no |
| [nextjs-x402](./nextjs-x402) | TypeScript | One paid Route Handler in Next.js |
| [deploy-x402-vercel](./deploy-x402-vercel) | TypeScript | A template you deploy to Vercel with one click |
| [fastapi-x402-seller](./fastapi-x402-seller) | Python | One paid route in FastAPI |
| [build-content-licensing](./build-content-licensing) | TypeScript | Two creators, each paid straight to their own address |
| [build-oracle-x402](./build-oracle-x402) | TypeScript, Rust | An agent writes data to a Soroban contract and sells the latest value |
| [unity-game-x402-gate](./unity-game-x402-gate) | TypeScript, C# | A paid action inside a Unity game |
| [routedock-manifest](./routedock-manifest) | TypeScript | A signed RouteDock manifest, so agents can find a paid route |

## Connect other systems

| Example | Language | What it shows |
|---|---|---|
| [audit-forensic-bridge](./audit-forensic-bridge) | TypeScript | Turn incoming webhooks into receipts |
| [sdp-audit-bridge](./sdp-audit-bridge) | TypeScript | Turn a finished Stellar Disbursement Platform batch into a receipt |
| [build-autonomous-grants](./build-autonomous-grants) | TypeScript | An agent proposes a payment and two of three people sign it |
| [ws-signals-resilient](./ws-signals-resilient) | TypeScript | A WebSocket client that reconnects, for a server you run |

## About the receipts and payments in these folders

They were made by our team or by contributors to show that the code runs. They are tests, not usage, and we don't count them as users. Receipts made for a [Stellar Wave](../CONTRIBUTING.md#stellar-wave-issues-drips) issue carry a tag that starts with `wave11-`, and most of the others one that starts with `selftest-`.

Five folders are kept for reference only and don't run end to end: [payouts-batch-testnet](./payouts-batch-testnet), [treasury-vault-quickstart](./treasury-vault-quickstart), [treasury-vault-quickstart-python](./treasury-vault-quickstart-python), [treasury-vault-monitor](./treasury-vault-monitor) and [build-risk-signals](./build-risk-signals). Payouts and Treasury were tested only with the team's own funds and discontinued on 30 Nov 2026.
