import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';

import { ResilientSignalClient } from 'nirium';
import { WebSocketServer } from 'ws';

const message = (id) => JSON.stringify({ type: 'signal', id, signal_type: 'example', pair: 'XLM-USDC', data: {} });

test('comes back after the server drops it, and reports a repeated message once', { timeout: 10_000 }, async (t) => {
  const wss = new WebSocketServer({ port: 0 });
  await once(wss, 'listening');
  let connections = 0;
  wss.on('connection', (socket) => {
    if (++connections === 1) return socket.send(message('one'), () => socket.terminate());
    socket.send(message('one')); // already seen
    socket.send(message('two'));
  });

  const client = new ResilientSignalClient({
    url: `ws://localhost:${wss.address().port}/ws/signals`,
    initialBackoffMs: 10,
    maxReconnectAttempts: 3,
  });
  t.after(() => {
    client.close();
    for (const socket of wss.clients) socket.terminate();
    wss.close();
  });

  const seen = [];
  await new Promise((resolve) => {
    client.onSignal((signal) => {
      seen.push(signal.id);
      if (signal.id === 'two') resolve();
    });
    client.onError(() => {});
    client.connect();
  });

  assert.deepEqual(seen, ['one', 'two']);
  assert.equal(connections, 2);
});
