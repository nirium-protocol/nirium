import { ResilientSignalClient } from 'nirium';

const url = process.env.WS_URL || 'ws://localhost:3002/ws/signals';
const token = process.env.WS_TOKEN;
const refreshUrl = process.env.WS_TOKEN_REFRESH_URL;

const log = (text: string) => console.log(`${new Date().toISOString()}  ${text}`);

const client = new ResilientSignalClient({
  url,
  token,
  initialBackoffMs: 1000,
  maxBackoffMs: 30000,
  maxReconnectAttempts: 10,
  // Called before every connection, so an expired token can be replaced.
  onTokenRefresh: refreshUrl
    ? async () => ((await (await fetch(refreshUrl)).json()) as { token: string }).token
    : undefined,
});

client.onStatus(({ status, attempt, delayMs }) => {
  if (status !== 'reconnecting') log(status);
  else if (attempt) log(`reconnecting: attempt ${attempt}, in ${delayMs} ms`);
});
client.onSignal((signal) => log(`${signal.id}  ${signal.signal_type}  ${signal.pair}  ${JSON.stringify(signal.data)}`));
client.onError((error) => log(`error: ${error.message}`));

client.connect();

process.on('SIGINT', () => {
  client.close();
  process.exit(0);
});
