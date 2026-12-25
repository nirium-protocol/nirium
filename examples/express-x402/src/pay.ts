// Pays the running server once, on testnet, with the key in STELLAR_SECRET_KEY.
import 'dotenv/config'

import { Agent } from 'nirium'

const secretKey = process.env.STELLAR_SECRET_KEY
if (!secretKey) throw new Error('Set STELLAR_SECRET_KEY to a testnet key that holds test USDC. See .env.example.')

const url = `http://localhost:${process.env.PORT || 3402}/paid/report`
const agent = new Agent({ apiKey: '' }) // not needed to pay
agent.initX402({ secretKey, network: 'stellar:testnet', maxAmountPerPayment: '$0.05' })

const res = await agent.x402Fetch(url)
console.log(res.status, await res.json())
const receipt = res.headers.get('payment-response')
if (receipt) console.log('transaction:', JSON.parse(Buffer.from(receipt, 'base64').toString()).transaction)
