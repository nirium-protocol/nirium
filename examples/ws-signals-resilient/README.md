# A WebSocket client that reconnects on its own

`ResilientSignalClient`, from the [`nirium`](https://www.npmjs.com/package/nirium) package, against a small local server that drops it on purpose.

> Nirium's hosted signal feed closed on 1 Dec 2026. Use this client with a server of your own.

## Run it

```bash
npm install
npm run server    # terminal 1: sends a message every 2 seconds, drops the client after 5
npm start         # terminal 2
```

```
19:57:58.082Z  demo-4  example  XLM-USDC  {"note":"example message, not market data"}
19:58:00.082Z  demo-5  example  XLM-USDC  {"note":"example message, not market data"}
19:58:00.083Z  reconnecting: attempt 1, in 1109 ms
19:58:01.201Z  connected
19:58:03.207Z  demo-6  example  XLM-USDC  {"note":"example message, not market data"}
```

Needs `nirium` 0.25.4 or later. In earlier versions the process ended instead of reconnecting when nothing else was running.

## What the client does

- Reconnects with a growing wait, plus a random part, up to `maxReconnectAttempts`.
- Pings the server, and reconnects if the answers stop.
- Calls `onTokenRefresh` before every connection, the first one too, so you can replace an expired token. The token goes in the address, as `?token=`.
- Skips a message it already saw, by `id`, for one minute.

A server message is JSON with `type: "signal"`, `id`, `signal_type`, `pair` and `data`. [`server.ts`](server.ts) is a complete one.

| Variable | Default | |
| --- | --- | --- |
| `WS_URL` | `ws://localhost:3002/ws/signals` | Your server |
| `WS_TOKEN` | | A fixed token, if your server asks for one |
| `WS_TOKEN_REFRESH_URL` | | An address that answers `{ "token": "..." }`. Used instead of `WS_TOKEN` |

## Test it

```bash
npm run typecheck
npm test
```
