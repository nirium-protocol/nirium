import 'dotenv/config'

import { createApp } from './app.ts'

const { PAY_TO, X402_FACILITATOR_API_KEY, X402_NETWORK, X402_PRICE, PORT } = process.env
if (!PAY_TO || !X402_FACILITATOR_API_KEY) {
  throw new Error('Set PAY_TO and X402_FACILITATOR_API_KEY. See .env.example.')
}
const network = X402_NETWORK || 'stellar:testnet'
if (network !== 'stellar:testnet' && network !== 'stellar:pubnet') {
  throw new Error('X402_NETWORK must be stellar:testnet or stellar:pubnet.')
}

const port = Number(PORT || 3402)
createApp({ payTo: PAY_TO, facilitatorApiKey: X402_FACILITATOR_API_KEY, network, price: X402_PRICE || '$0.02' })
  .listen(port, () => console.log(`Paid route on ${network}: http://localhost:${port}/paid/report`))
