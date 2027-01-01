import express, { type Express } from 'express'
import { x402Serve } from 'nirium'

export type X402Network = 'stellar:testnet' | 'stellar:pubnet'

export interface AppConfig {
  /** Your Stellar address (G...). It needs a USDC trustline to receive payments. */
  payTo: string
  facilitatorApiKey: string
  /** Only for a facilitator other than the default (the tests use a local one). */
  facilitatorUrl?: string
  network?: X402Network
  price?: string
}

export function createApp({ payTo, facilitatorApiKey, facilitatorUrl, network = 'stellar:testnet', price = '$0.02' }: AppConfig): Express {
  const app = express()

  app.use('/paid', x402Serve({
    payTo,
    routes: { 'GET /report': price },
    network,
    facilitatorApiKey,
    ...(facilitatorUrl ? { facilitatorUrl } : {}),
  }))

  // Runs only for a request that paid.
  app.get('/paid/report', (_req, res) => {
    res.json({ report: 'Example report', rows: [{ item: 'A', count: 3 }, { item: 'B', count: 5 }] })
  })

  return app
}
