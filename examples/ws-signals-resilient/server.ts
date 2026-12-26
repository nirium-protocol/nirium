// A small feed to try the client with. It sends an example message every 2 seconds
// and drops the connection after 5 of them, so you can watch the client come back.
import { WebSocketServer } from 'ws';

const port = Number(process.env.PORT || 3002);
let id = 0;

new WebSocketServer({ port, path: '/ws/signals' }).on('connection', (socket) => {
  console.log('client connected');
  let sent = 0;
  const timer = setInterval(() => {
    socket.send(JSON.stringify({
      type: 'signal',
      id: `demo-${++id}`,
      signal_type: 'example',
      pair: 'XLM-USDC',
      data: { note: 'example message, not market data' },
    }));
    if (++sent === 5) {
      console.log('dropping the client on purpose');
      socket.terminate();
    }
  }, 2000);
  socket.on('close', () => clearInterval(timer));
});

console.log(`ws://localhost:${port}/ws/signals`);
