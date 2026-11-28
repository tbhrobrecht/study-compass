import { createServer } from 'node:http';
import { connect, type Socket } from 'node:net';

// HTTPS CONNECT relay for an isolated browser test context. TLS remains end to end.
// Closing its tunnels simulates actual network loss, including service-worker traffic,
// without changing the user's network or relying on WebKit's broken offline emulation.
export async function blockableProxy(hostname: string) {
  let blocked = false;
  const sockets = new Set<Socket>();
  const remember = (socket: Socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  };
  const server = createServer((_req, res) => { res.writeHead(502).end(); });
  server.on('connection', remember);
  server.on('connect', (req, client, head) => {
    const target = new URL(`https://${req.url}`);
    if (blocked || target.hostname !== hostname || target.port && target.port !== '443') {
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return;
    }
    const upstream = connect(443, target.hostname);
    remember(upstream);
    upstream.on('connect', () => {
      if (blocked) { upstream.destroy(); client.destroy(); return; }
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n');
      if (head.length) upstream.write(head);
      client.pipe(upstream); upstream.pipe(client);
    });
    upstream.on('error', () => client.destroy());
    client.on('error', () => upstream.destroy());
    client.on('close', () => upstream.destroy());
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Test proxy did not start.');
  const block = () => { blocked = true; for (const socket of sockets) socket.destroy(); };
  return {
    url: `http://127.0.0.1:${address.port}`,
    block,
    async close() {
      block();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    },
  };
}
