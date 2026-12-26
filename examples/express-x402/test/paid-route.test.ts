// Runs x402Serve() against a local facilitator. No keys and no internet needed.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, test } from 'node:test'

import { createApp } from '../src/app.ts'

const PAY_TO = 'GAPHWZW7F4QJLXJF2MGZPICXOKFUTKMLCIO6S73Z76BHXZ2Y2FEHLZKK'
const PAYER = 'GD4YY3TMX3Z57XIQQGIOLJTR7KDXVBEJYAIIF3RQSKL3XIHDVTBASGO4'
const url = (server: { address(): unknown }) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`

let accepted = true
let settled = 0
const facilitator = createServer((req, res) => {
  req.resume()
  const reply = (body: unknown) => res.setHeader('content-type', 'application/json').end(JSON.stringify(body))
  if (req.url === '/supported') {
    const kinds = [{ x402Version: 2, scheme: 'exact', network: 'stellar:testnet', extra: { areFeesSponsored: true } }]
    return reply({ kinds, extensions: [], signers: {} })
  }
  if (req.url === '/verify') {
    return reply(accepted ? { isValid: true, payer: PAYER } : { isValid: false, invalidReason: 'invalid_payload' })
  }
  settled++
  return reply({ success: true, transaction: 'a'.repeat(64), network: 'stellar:testnet', payer: PAYER })
})
let server: ReturnType<ReturnType<typeof createApp>['listen']>

before(async () => {
  await new Promise<void>((resolve) => facilitator.listen(0, '127.0.0.1', () => resolve()))
  const app = createApp({ payTo: PAY_TO, facilitatorApiKey: 'unused', facilitatorUrl: url(facilitator) })
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()) })
})
after(() => { server.close(); facilitator.close() })

const get = (headers = {}) => fetch(`${url(server)}/paid/report`, { headers })
const terms = async () => JSON.parse(Buffer.from((await get()).headers.get('payment-required')!, 'base64').toString())
const signed = async () => {
  const { accepts, resource } = await terms()
  const payment = { x402Version: 2, resource, accepted: accepts[0], payload: { transaction: 'AAAA' } }
  return { 'payment-signature': Buffer.from(JSON.stringify(payment)).toString('base64') }
}

test('without a payment: 402 with the price, and no data', async () => {
  const res = await get()
  assert.equal(res.status, 402)
  assert.ok(!(await res.text()).includes('Example report'))
  const [price] = (await terms()).accepts
  assert.deepEqual([price.amount, price.payTo, price.network], ['200000', PAY_TO, 'stellar:testnet'])
})

test('with a payment: 200, the data, and one settlement', async () => {
  settled = 0
  const res = await get(await signed())
  assert.equal(res.status, 200)
  assert.equal((await res.json()).report, 'Example report')
  assert.equal(settled, 1)
})

test('a payment the facilitator rejects is not settled', async () => {
  settled = 0
  accepted = false
  const res = await get(await signed())
  accepted = true
  assert.equal(res.status, 402)
  assert.equal(settled, 0)
})
